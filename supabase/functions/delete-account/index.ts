import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { importPKCS8, SignJWT } from "https://esm.sh/jose@5.9.6";

/**
 * Self-service account deletion (App Store guideline 5.1.1(v)). Deletes only the caller's own
 * data and auth user, identified from their JWT, never from the request body. Web (Stripe)
 * subscriptions are cancelled here; App Store subscriptions can only be cancelled by the user
 * in iOS Settings, which the app tells them before they confirm.
 */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// Rows owned by the user. Everything else (profile, conversations, fulfillment rows) cascades
// from the auth user or from scheduled_gifts.
const USER_TABLES = [
  "automation_logs",
  "wallet_transactions",
  "payments",
  "scheduled_gifts",
  "recipients",
  "user_metrics",
  "calendar_integrations",
];

/**
 * Revoke a Sign in with Apple token (guideline 5.1.1(v)).
 * Skips when APPLE_TEAM_ID, APPLE_KEY_ID, or APPLE_PRIVATE_KEY is unset.
 * APPLE_CLIENT_ID defaults to the bundle id io.unwrapt.app.
 * APPLE_PRIVATE_KEY is the .p8 contents; literal \n sequences are accepted.
 */
async function revokeAppleToken(authorizationCode: string | undefined): Promise<void> {
  const teamId = Deno.env.get("APPLE_TEAM_ID")?.trim();
  const keyId = Deno.env.get("APPLE_KEY_ID")?.trim();
  const clientId = Deno.env.get("APPLE_CLIENT_ID")?.trim() || "io.unwrapt.app";
  const rawKey = Deno.env.get("APPLE_PRIVATE_KEY");
  if (!teamId || !keyId || !rawKey || !authorizationCode) {
    console.warn("delete-account: Apple token revocation skipped (missing credentials or authorization code)");
    return;
  }
  const privateKey = rawKey.includes("\\n") ? rawKey.replace(/\\n/g, "\n") : rawKey;
  const key = await importPKCS8(privateKey, "ES256");
  const clientSecret = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: keyId })
    .setIssuer(teamId)
    .setIssuedAt()
    .setExpirationTime("5m")
    .setAudience("https://appleid.apple.com")
    .setSubject(clientId)
    .sign(key);

  const tokenBody = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: "authorization_code",
    code: authorizationCode,
  });
  const exchanged = await fetch("https://appleid.apple.com/auth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody,
  });
  const exchangedJson = await exchanged.json().catch(() => ({})) as { refresh_token?: string; access_token?: string; error?: string };
  if (!exchanged.ok) {
    console.error("delete-account: Apple token exchange failed", exchanged.status, exchangedJson.error);
    return;
  }
  const token = exchangedJson.refresh_token || exchangedJson.access_token;
  if (!token) {
    console.warn("delete-account: Apple exchange returned no token to revoke");
    return;
  }
  const revokeBody = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    token,
    token_type_hint: exchangedJson.refresh_token ? "refresh_token" : "access_token",
  });
  const revoked = await fetch("https://appleid.apple.com/auth/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: revokeBody,
  });
  if (!revoked.ok) {
    console.error("delete-account: Apple revoke failed", revoked.status);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const token = req.headers.get("Authorization")?.replace("Bearer ", "");
    if (!token) return json({ error: "Unauthorized" }, 401);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });
    const { data: { user } } = await admin.auth.getUser(token);
    if (!user) return json({ error: "Unauthorized" }, 401);

    const body = await req.json().catch(() => ({})) as { appleAuthorizationCode?: string };
    const appleUser = (user.identities || []).some((identity) => identity.provider === "apple")
      || user.app_metadata?.provider === "apple";
    if (appleUser) {
      try {
        await revokeAppleToken(body.appleAuthorizationCode);
      } catch (error) {
        console.error("delete-account: Apple revocation error", error);
      }
    }

    // Cancel any web subscription so a deleted account is never billed again.
    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (stripeKey && user.email) {
      try {
        const customers = await fetch(
          `https://api.stripe.com/v1/customers?email=${encodeURIComponent(user.email)}&limit=1`,
          { headers: { Authorization: `Bearer ${stripeKey}` } },
        ).then((r) => r.json());
        const customerId = customers.data?.[0]?.id;
        if (customerId) {
          const subs = await fetch(
            `https://api.stripe.com/v1/subscriptions?customer=${customerId}&status=active&limit=10`,
            { headers: { Authorization: `Bearer ${stripeKey}` } },
          ).then((r) => r.json());
          for (const sub of subs.data || []) {
            await fetch(`https://api.stripe.com/v1/subscriptions/${sub.id}`, {
              method: "DELETE",
              headers: { Authorization: `Bearer ${stripeKey}` },
            });
          }
        }
      } catch (error) {
        console.error("delete-account: Stripe cancellation failed", error);
        return json({ error: "Couldn't cancel your subscription. Nothing was deleted; please try again." }, 502);
      }
    }

    for (const table of USER_TABLES) {
      const { error } = await admin.from(table).delete().eq("user_id", user.id);
      if (error) console.error(`delete-account: ${table}`, error.message);
    }
    if (user.email) await admin.from("notification_queue").delete().eq("user_email", user.email);

    const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
    if (deleteError) throw deleteError;

    return json({ success: true });
  } catch (error) {
    console.error("delete-account failed", error);
    return json({ error: error instanceof Error ? error.message : "Account deletion failed" }, 500);
  }
});
