/**
 * Who may call grant-vip.
 * The public anon key is a project JWT, so gateway verify_jwt does not stop it.
 * Only the service role (internal) or the signed-in App Review demo account may grant VIP.
 */
export type GrantActor =
  | { kind: "service" }
  | { kind: "user"; email: string | null }
  | { kind: "anonymous" };

export type GrantDecision =
  | { ok: true; email: string }
  | { ok: false; status: 400 | 401 | 403; error: string };

export function decideGrantVip(input: {
  actor: GrantActor;
  requestedEmail: string;
  reviewDemoEmail: string | null | undefined;
}): GrantDecision {
  const email = input.requestedEmail.trim().toLowerCase();
  if (!email || !email.includes("@")) {
    return { ok: false, status: 400, error: "email required" };
  }

  if (input.actor.kind === "service") {
    return { ok: true, email };
  }

  if (input.actor.kind === "user") {
    const userEmail = (input.actor.email || "").trim().toLowerCase();
    const demo = (input.reviewDemoEmail || "").trim().toLowerCase();
    if (demo && userEmail === demo && email === demo) {
      return { ok: true, email };
    }
    return { ok: false, status: 403, error: "Not allowed to grant VIP" };
  }

  return { ok: false, status: 401, error: "Unauthorized" };
}
