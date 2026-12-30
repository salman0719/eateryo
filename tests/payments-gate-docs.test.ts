import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function read(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), "utf8");
}

describe("payments gate docs and env template", () => {
  it("documents every server-side gate layer in .env.example", () => {
    const env = read(".env.example");
    expect(env).toContain("STRIPE_PAYMENTS_ENABLED=true");
    expect(env).toContain("rk_test_your-restricted-test-key");
    expect(env).toContain("sk_test_");
    expect(env).toContain("rk_live_");
    expect(env).toContain("sk_live_");
    expect(env).toContain('{"payments":{"emails":["owner@cafe.test"]}}');
    expect(env).toContain('{"payments":{"enabled":true}}');
    expect(env).toContain('{"payments":{"disabled":true}}');
    expect(env).toContain("?ff=payments is ignored");
  });

  it("covers rollout, gate-off drill and emergency stop in the payments runbook", () => {
    const runbook = read("docs/payments-runbook.md");
    expect(runbook).toContain("## Launch gate and rollout");
    expect(runbook).toContain("## Gate-off drill");
    expect(runbook).toContain("## Emergency stop and rollback");
    expect(runbook).toContain("STRIPE_PAYMENTS_ENABLED");
    expect(runbook).toContain("FEATURE_FLAGS.payments");
    expect(runbook).toContain('"disabled":true');
    expect(runbook).toContain('"enabled":true');
    expect(runbook).toContain('"emails"');
    expect(runbook).toContain('"userIds"');
    expect(runbook).toContain("`?ff=payments` URL previews are ignored");
    expect(runbook).toContain("key_live_outside_production");
    expect(runbook).toContain("403 `feature_disabled`");
    expect(runbook).toContain("Pay at pickup — cash or card at the counter.");
    expect(runbook).toContain("Keep `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`");
    expect(runbook).toContain("Never remove `restaurant_payment_account`");
  });

  it("separates Eateryo's free launch from café card payments in the launch runbook", () => {
    const runbook = read("docs/launch-runbook.md");
    expect(runbook).not.toContain("with no payment step");
    expect(runbook).toContain("Eateryo charges cafés");
    expect(runbook).toContain("Café card payments are separate");
    expect(runbook).toContain("no online card payments are offered");
    expect(runbook).toContain("STRIPE_PAYMENTS_ENABLED");
    expect(runbook).toContain("FEATURE_FLAGS.payments");
    expect(runbook).toContain("docs/payments-runbook.md");
    expect(runbook).not.toContain("Nothing in this flow asks for a card.");
    expect(runbook).toContain("Nothing in this flow asks the café for a card to pay Eateryo.");
  });
});
