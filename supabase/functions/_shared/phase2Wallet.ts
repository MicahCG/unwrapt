/**
 * PHASE-2 (wallet/checkout) disabled for middleware launch, see https://github.com/MicahCG/unwrapt/pull/120.
 * Original handlers stay in each function below the guard. No tables are dropped.
 */
export const WALLET_CHECKOUT_ENABLED = false;

export function phase2Block(
  corsHeaders: Record<string, string>,
  message = "Wallet and checkout are disabled for the middleware launch.",
): Response | null {
  if (WALLET_CHECKOUT_ENABLED) return null;
  return new Response(
    JSON.stringify({ success: false, error: "PHASE2_DISABLED", message }),
    {
      status: 410,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    },
  );
}
