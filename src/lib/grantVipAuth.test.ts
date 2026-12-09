import assert from "node:assert/strict";
import test from "node:test";
import { decideGrantVip } from "../../supabase/functions/_shared/grantVipAuth.ts";

const demo = "review@unwrapt.io";

test("anonymous callers cannot grant VIP", () => {
  const decision = decideGrantVip({
    actor: { kind: "anonymous" },
    requestedEmail: demo,
    reviewDemoEmail: demo,
  });
  assert.deepEqual(decision, { ok: false, status: 401, error: "Unauthorized" });
});

test("a signed-in user cannot grant VIP to themselves or anyone else", () => {
  assert.equal(
    decideGrantVip({
      actor: { kind: "user", email: "cydel@unwrapt.io" },
      requestedEmail: "cydel@unwrapt.io",
      reviewDemoEmail: demo,
    }).ok,
    false,
  );
  assert.equal(
    decideGrantVip({
      actor: { kind: "user", email: "cydel@unwrapt.io" },
      requestedEmail: demo,
      reviewDemoEmail: demo,
    }).status,
    403,
  );
});

test("the review demo account can grant VIP only to itself", () => {
  assert.deepEqual(
    decideGrantVip({
      actor: { kind: "user", email: "Review@Unwrapt.io" },
      requestedEmail: " review@unwrapt.io ",
      reviewDemoEmail: demo,
    }),
    { ok: true, email: demo },
  );
  assert.equal(
    decideGrantVip({
      actor: { kind: "user", email: demo },
      requestedEmail: "someone-else@unwrapt.io",
      reviewDemoEmail: demo,
    }).status,
    403,
  );
});

test("the demo account is refused when the server secret is unset", () => {
  assert.equal(
    decideGrantVip({
      actor: { kind: "user", email: demo },
      requestedEmail: demo,
      reviewDemoEmail: "",
    }).status,
    403,
  );
});

test("the service role can grant VIP to any address", () => {
  assert.deepEqual(
    decideGrantVip({
      actor: { kind: "service" },
      requestedEmail: "member@unwrapt.io",
      reviewDemoEmail: demo,
    }),
    { ok: true, email: "member@unwrapt.io" },
  );
});

test("a missing email is rejected before any grant", () => {
  assert.equal(
    decideGrantVip({
      actor: { kind: "service" },
      requestedEmail: "   ",
      reviewDemoEmail: demo,
    }).status,
    400,
  );
});
