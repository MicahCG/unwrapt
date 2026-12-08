import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { choosePaymentMethod, pickOrderApiKey, type GoodyPaymentMethod } from "../_shared/goodyPayment.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";
import { goodyMailingCountry } from "../_shared/isoCountry.ts";
import { goodyRecipientName } from "../_shared/goodyRecipient.ts";
import { checkGoodyBalanceAndAlert, thresholdUsd } from "../_shared/goodyBalance.ts";
import { phase2Block } from "../_shared/phase2Wallet.ts";

// CORS stays inlined rather than imported from ../_shared/cors.ts. Country
// codes are normalized in ../_shared/isoCountry.ts, which `supabase functions
// deploy` bundles with this function.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS, PUT, DELETE",
  "Access-Control-Max-Age": "86400",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

type GoodyVariant = { id?: string; name?: string };
type GoodyProduct = {
  id?: string;
  name?: string;
  price?: number | null;
  variants_num_selectable?: number;
  variants?: GoodyVariant[];
};

const goodyEnvironment = () => (Deno.env.get("GOODY_API_ENV") === "production" ? "production" : "sandbox");

const goodyApiKey = () => {
  const environment = goodyEnvironment();
  return environment === "production"
    ? Deno.env.get("GOODY_PRODUCTION_COMMERCE_API_KEY")
    : Deno.env.get("GOODY_SANDBOX_COMMERCE_API_KEY");
};

const goodyBaseUrl = () =>
  goodyEnvironment() === "production" ? "https://api.ongoody.com" : "https://api.sandbox.ongoody.com";

// Goody's product-catalog endpoint only supports listing (no confirmed
// single-product-by-id endpoint). Search pages like gift-catalog / thea-chat —
// page 1 alone misses products Thea already recommended (live: Layla wine glasses).
const findGoodyProduct = async (apiKey: string, productId: string): Promise<GoodyProduct | null> => {
  // Direct lookup first: Thea now picks from Goody's whole catalog, so a gift can sit far past the first
  // few list pages. A 404 means Goody no longer sells it; any other failure falls back to paging.
  try {
    const direct = await fetch(`${goodyBaseUrl()}/v1/products/${encodeURIComponent(productId)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    });
    if (direct.ok) {
      const body = await direct.json() as { data?: GoodyProduct } & GoodyProduct;
      const found = body.data ?? body;
      if (found?.id) return found;
    } else if (direct.status === 404) {
      return null;
    }
  } catch (error) {
    console.error("goody-order direct product lookup failed, falling back to listing", error);
  }
  for (const page of Array.from({ length: 40 }, (_, i) => i + 1)) {
    const response = await fetch(`${goodyBaseUrl()}/v1/products?page=${page}&per_page=100`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Goody product lookup failed with ${response.status}`);
    const payload = await response.json() as { data?: GoodyProduct[] };
    const batch = payload.data || [];
    const match = batch.find((product) => product.id === productId);
    if (match) return match;
    if (batch.length < 100) break;
  }
  return null;
};

/** Goody wants USPS-style state codes. Forms often store full names like "Texas". */
const US_STATE_TO_CODE: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA",
  colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS",
  kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA",
  michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT",
  nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND",
  ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI",
  "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT",
  vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV",
  wisconsin: "WI", wyoming: "WY", "district of columbia": "DC",
};

const goodyMailingState = (state: string | null | undefined): string => {
  const raw = typeof state === "string" ? state.trim() : "";
  if (!raw) return raw;
  if (/^[A-Za-z]{2}$/.test(raw)) return raw.toUpperCase();
  return US_STATE_TO_CODE[raw.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ")] || raw;
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders, status: 200 });
  if (req.method !== "POST") return json({ success: false, error: "Method not allowed" }, 405);
  // PHASE-2 (wallet/checkout) disabled for middleware launch, see https://github.com/MicahCG/unwrapt/pull/120.
  const blocked = phase2Block(corsHeaders, "Goody checkout is disabled for the middleware launch.");
  if (blocked) return blocked;

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return json({ success: false, error: "Server configuration unavailable" }, 503);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { scheduledGiftId, testMode = false } = await req.json();
    if (!scheduledGiftId) return json({ success: false, error: "Missing scheduledGiftId" }, 400);

    if (testMode) {
      return json({
        success: true,
        testMode: true,
        goodyOrderId: "test-order-" + Date.now(),
        message: "Test mode: skipped real Goody order creation",
      });
    }

    const apiKey = goodyApiKey();
    if (!apiKey) return json({ success: false, error: "Goody commerce API key not configured" }, 503);

    const { data: gift, error: giftError } = await admin
      .from("scheduled_gifts")
      .select("id, user_id, recipient_id, occasion, gift_variant_id, status, goody_order_id")
      .eq("id", scheduledGiftId)
      .single();
    if (giftError || !gift) return json({ success: false, error: "Gift not found" }, 404);

    // Idempotency: don't place a second order for a gift that already has one.
    if (gift.status === "ordered" || gift.status === "delivered" || gift.goody_order_id) {
      return json({ success: true, alreadyFulfilled: true, goodyOrderId: gift.goody_order_id });
    }

    if (!gift.gift_variant_id) {
      return json({ success: false, error: "Gift has no product selected" }, 400);
    }

    const { data: recipient, error: recipientError } = await admin
      .from("recipients")
      .select("name, email, street, apartment, city, state, zip_code, country")
      .eq("id", gift.recipient_id)
      .single();
    if (recipientError || !recipient) return json({ success: false, error: "Recipient not found" }, 404);
    if (!recipient.street || !recipient.city || !recipient.state || !recipient.zip_code) {
      return json({ success: false, error: "Recipient address is incomplete" }, 400);
    }

    const { data: profile } = await admin
      .from("profiles")
      .select("full_name, email")
      .eq("id", gift.user_id)
      .single();

    const product = await findGoodyProduct(apiKey, gift.gift_variant_id);
    if (!product || !product.id) {
      return json({ success: false, error: "Selected Goody product is no longer available" }, 400);
    }

    const cartItem: { product_id: string; quantity: number; variants?: string[] } = {
      product_id: product.id,
      quantity: 1,
    };
    if ((product.variants_num_selectable || 0) > 0) {
      const variantName = product.variants?.[0]?.name;
      if (!variantName) return json({ success: false, error: "Product requires a variant, none available" }, 400);
      cartItem.variants = [variantName];
    }

    const recipientName = goodyRecipientName(recipient.name);
    const fromName = profile?.full_name || (profile?.email ? profile.email.split("@")[0] : "A friend");

    // Blank country keeps the historical US default. A stored English name
    // such as "United States" has to be ISO 3166-1 alpha-2 before Goody sees it.
    const country = goodyMailingCountry(recipient.country);
    if (!country) {
      const rawCountry = typeof recipient.country === "string" ? recipient.country.trim().slice(0, 80) : "";
      console.error("goody-order rejected a recipient country that is not ISO 3166-1 alpha-2", rawCountry);
      return json({ success: false, error: "Recipient country must be a 2-letter ISO 3166-1 code" }, 400);
    }

    // Orders are paid from the workspace's own Balance/cards, which only a workspace Automation key can see.
    const orderKey = pickOrderApiKey(goodyEnvironment(), (name) => Deno.env.get(name), apiKey);
    console.log(`Goody order key source: ${orderKey.source}`);
    const orderApiKey = orderKey.key || apiKey;

    // Ask Goody which payment methods exist rather than guessing an id: the old hard-coded
    // "COMMERCE_STORED_VALUE" came back "Payment method not found".
    let methods: GoodyPaymentMethod[] = [];
    let lookupFailure = "";
    try {
      const listResponse = await fetch(`${goodyBaseUrl()}/v1/payment_methods`, {
        headers: { Authorization: `Bearer ${orderApiKey}` },
        signal: AbortSignal.timeout(8000),
      });
      if (listResponse.ok) {
        methods = ((await listResponse.json()) as { data?: GoodyPaymentMethod[] }).data || [];
      } else {
        const body = (await listResponse.text()).slice(0, 300);
        console.error("Goody payment_methods lookup failed", listResponse.status, body);
        let reason = "";
        try { reason = String((JSON.parse(body) as { error?: unknown }).error || "").slice(0, 160); } catch { /* not JSON */ }
        lookupFailure = `${listResponse.status}${reason ? ` ${reason}` : ""}`;
      }
    } catch (error) {
      console.error("Goody payment_methods lookup errored", error);
      lookupFailure = "could not reach Goody";
    }
    console.log("Goody payment methods:", JSON.stringify(methods.map((m) => ({ id: m.id, name: m.name, balance: m.balance }))));
    const payment = choosePaymentMethod(methods, Deno.env.get("GOODY_PAYMENT_METHOD_ID"));
    if (!payment.ok) {
      // A refused lookup is not the same as an account with no payment methods: say which it was.
      const error = lookupFailure && methods.length === 0
        ? `Goody would not list this account's payment methods (${lookupFailure}). Commerce Stored Value may not be set up on the account yet; contact Goody support.`
        : payment.error;
      return json({ success: false, error }, 400);
    }
    console.log(`Goody payment method chosen (${payment.reason}): ${payment.id}`);

    const orderBody = {
      from_name: fromName,
      send_method: "direct_send",
      recipients: [
        {
          ...recipientName,
          email: recipient.email || undefined,
          mailing_address: {
            ...recipientName,
            address_1: recipient.street,
            address_2: recipient.apartment || undefined,
            city: recipient.city,
            state: goodyMailingState(recipient.state),
            postal_code: recipient.zip_code,
            country,
          },
        },
      ],
      cart: { items: [cartItem] },
      payment_method_id: payment.id,
    };

    const orderResponse = await fetch(`${goodyBaseUrl()}/v1/order_batches`, {
      method: "POST",
      headers: { Authorization: `Bearer ${orderApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(orderBody),
      signal: AbortSignal.timeout(15000),
    });

    if (!orderResponse.ok) {
      const errorText = await orderResponse.text();
      console.error("Goody order_batches request failed", orderResponse.status, errorText);
      let reason = "";
      try { reason = String((JSON.parse(errorText) as { error?: unknown }).error || "").slice(0, 200); } catch { /* not JSON */ }
      return json({ success: false, error: `Goody order creation failed with ${orderResponse.status}${reason ? `: ${reason}` : ""}` }, 502);
    }

    const orderBatch = await orderResponse.json() as {
      id?: string;
      orders_preview?: Array<{ id?: string }>;
    };
    const goodyOrderId = orderBatch.orders_preview?.[0]?.id || orderBatch.id;
    if (!goodyOrderId) {
      console.error("Goody order_batches response missing order id", orderBatch);
      return json({ success: false, error: "Goody did not return an order id" }, 502);
    }

    const { error: updateError } = await admin
      .from("scheduled_gifts")
      .update({
        status: "ordered",
        goody_order_id: goodyOrderId,
        // The real product name, not an internal "Goody order: <id> | Product: <name>" string —
        // this field is shown to customers directly (dashboard gift details, order emails).
        ...(product.name ? { gift_description: product.name.slice(0, 500) } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", scheduledGiftId);
    if (updateError) console.error("Failed to record goody_order_id on scheduled_gifts", updateError);

    // The order just spent from the Balance: warn the admin(s) if it is now low (best effort, never fails the order).
    await checkGoodyBalanceAndAlert(admin, {
      apiKey: orderApiKey,
      baseUrl: goodyBaseUrl(),
      thresholdUsd: thresholdUsd(Deno.env.get("GOODY_LOW_BALANCE_THRESHOLD_USD")),
      extraEmails: Deno.env.get("GOODY_LOW_BALANCE_ALERT_EMAILS"),
      source: "after-order",
    });

    return json({ success: true, goodyOrderId, selectedProduct: { productId: product.id, productName: product.name } });
  } catch (error) {
    console.error("goody-order failed", error);
    return json({
      success: false,
      error: error instanceof Error ? error.message : "Failed to create Goody order",
    }, 500);
  }
});
