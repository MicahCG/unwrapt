import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.0";

import { phase2Block } from "../_shared/phase2Wallet.ts";
import { notify } from "../_shared/notify.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const getGoodyProductImage = async (productId: string): Promise<string | undefined> => {
  const environment = Deno.env.get("GOODY_API_ENV") === "production" ? "production" : "sandbox";
  const apiKey = environment === "production"
    ? Deno.env.get("GOODY_PRODUCTION_COMMERCE_API_KEY")
    : Deno.env.get("GOODY_SANDBOX_COMMERCE_API_KEY");
  if (!apiKey) return undefined;

  const baseUrl = environment === "production" ? "https://api.ongoody.com" : "https://api.sandbox.ongoody.com";
  try {
    const response = await fetch(`${baseUrl}/v1/products?page=1&per_page=100`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return undefined;
    const payload = await response.json() as {
      data?: Array<{ id?: string; images?: Array<{ image_large?: { url?: string | null } | null }> }>;
    };
    const product = (payload.data || []).find((p) => p.id === productId);
    return product?.images?.[0]?.image_large?.url || undefined;
  } catch (error) {
    console.error("Failed to fetch Goody product image", error);
    return undefined;
  }
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  // PHASE-2 (wallet/checkout) disabled for middleware launch, see https://github.com/MicahCG/unwrapt/pull/120.
  const blocked = phase2Block(corsHeaders, "Gift confirmation checkout is disabled for the middleware launch.");
  if (blocked) return blocked;

  try {
    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      {
        global: {
          headers: { Authorization: req.headers.get("Authorization")! },
        },
      }
    );

    // Get the authenticated user
    const {
      data: { user },
      error: userError,
    } = await supabaseClient.auth.getUser();

    if (userError || !user) {
      throw new Error("Unauthorized");
    }

    const { giftId } = await req.json();

    if (!giftId) {
      throw new Error("Gift ID is required");
    }

    // Get the gift and verify ownership
    const { data: gift, error: giftError } = await supabaseClient
      .from("scheduled_gifts")
      .select(`
        *,
        recipients!inner(
          name,
          street,
          city,
          state,
          zip_code,
          country
        ),
        profiles:user_id(email, full_name)
      `)
      .eq("id", giftId)
      .eq("user_id", user.id)
      .single();

    if (giftError || !gift) {
      throw new Error("Gift not found or access denied");
    }

    if (gift.fulfilled_at) {
      throw new Error("Gift already confirmed");
    }

    if (!gift.wallet_reserved) {
      throw new Error("Funds must be reserved before confirming");
    }

    // Check if address is complete
    const recipient = gift.recipients as any;
    const isAddressComplete = !!(
      recipient?.street &&
      recipient?.city &&
      recipient?.state &&
      recipient?.zip_code &&
      recipient?.country
    );

    // Update gift as confirmed
    const updateData: any = {
      status: 'confirmed',
    };

    // If address is complete, mark it as confirmed too
    if (isAddressComplete && !gift.address_confirmed_at) {
      updateData.address_confirmed_at = new Date().toISOString();
    }

    const { error: updateError } = await supabaseClient
      .from("scheduled_gifts")
      .update(updateData)
      .eq("id", giftId);

    if (updateError) {
      throw updateError;
    }

    // If both gift and address are confirmed, trigger fulfillment immediately
    const shouldFulfillNow = isAddressComplete && gift.wallet_reserved && gift.payment_status === 'unpaid';
    
    if (shouldFulfillNow) {
      console.log('🚀 Triggering immediate fulfillment after manual confirmation');
      
      try {
        // Step 1: Charge wallet (convert reservation to charge)
        const chargeResponse = await supabaseClient.functions.invoke("wallet-charge-reserved", {
          body: { scheduledGiftId: giftId },
          headers: {
            Authorization: req.headers.get("Authorization")!
          }
        });

        if (chargeResponse.error) {
          console.error('❌ Wallet charge failed:', chargeResponse.error);
          throw new Error(`Wallet charge failed: ${chargeResponse.error.message}`);
        }

        console.log('💳 Wallet charged successfully');

        // Step 2: Process gift fulfillment (create Shopify order)
        const fulfillmentResponse = await supabaseClient.functions.invoke("process-gift-fulfillment", {
          body: { scheduledGiftId: giftId },
          headers: {
            Authorization: req.headers.get("Authorization")!
          }
        });

        if (fulfillmentResponse.error) {
          console.error('❌ Fulfillment failed:', fulfillmentResponse.error);
          // Note: wallet charge reversal would need to be handled here
          throw new Error(`Fulfillment failed: ${fulfillmentResponse.error.message}`);
        }

        console.log('✅ Gift fulfilled successfully');
      } catch (fulfillmentError) {
        console.error('❌ Error during fulfillment:', fulfillmentError);
        // Don't fail the confirmation, but log the error
        // The automation lifecycle will retry fulfillment
      }
    }

    // Log the confirmation
    await supabaseClient
      .from("automation_logs")
      .insert({
        user_id: user.id,
        recipient_id: gift.recipient_id,
        scheduled_gift_id: giftId,
        stage: "gift_confirmation",
        action: "manual_confirmed",
        details: {
          address_complete: isAddressComplete,
        },
      });

    // Get product image for email - prefer the image stored at order time over a live
    // Goody catalog lookup, which only searches the first page of products and can miss.
    let productImage: string | undefined = gift.gift_image_url || undefined;
    if (!productImage && gift.gift_variant_id) {
      productImage = await getGoodyProductImage(gift.gift_variant_id);
    }

    // Send confirmation email
    const profile = gift.profiles as any;
    const emailType = isAddressComplete
      ? ("gift_confirmed_with_address" as const)
      : ("gift_confirmed_need_address" as const);

    if (profile?.email) {
      await notify(supabaseClient, {
        userId: user.id,
        email: profile.email,
        userName: profile.full_name,
        type: emailType,
        entityKey: giftId,
        prefs: {},
        data: {
          recipientName: recipient?.name,
          occasion: gift.occasion,
          giftDescription: gift.gift_type || gift.gift_description || "Curated selection",
          giftImage: productImage,
          deliveryDate: gift.delivery_date,
          confirmationLink: `${Deno.env.get("SUPABASE_URL")}/dashboard`,
          modifyLink: `${Deno.env.get("SUPABASE_URL")}/dashboard`,
        },
      });
    }

    return new Response(
      JSON.stringify({
        success: true,
        message: "Gift confirmed successfully",
        addressComplete: isAddressComplete,
      }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 200,
      }
    );
  } catch (error) {
    console.error("Error confirming gift:", error);
    const errorMessage = error instanceof Error ? error.message : "Failed to confirm gift";
    return new Response(
      JSON.stringify({
        error: errorMessage,
        success: false,
      }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 500,
      }
    );
  }
});
