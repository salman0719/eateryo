import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(() => ({})),
  hasAnyPaymentHistory: vi.fn(),
}));

vi.mock("@/features/payments/accounts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/payments/accounts")>();
  return {
    ...actual,
    hasAnyPaymentHistory: mocks.hasAnyPaymentHistory,
  };
});

vi.mock("@/lib/db", () => ({
  getDb: mocks.getDb,
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    connection: vi.fn(async () => undefined),
  };
});

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: null, isPending: false }),
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, refresh: () => {} }),
}));

import LaunchPage from "@/app/launch/page";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";

const ENV_KEYS = [
  "STRIPE_PAYMENTS_ENABLED",
  "STRIPE_SECRET_KEY",
  "VERCEL_ENV",
  "FEATURE_FLAGS",
] as const;

const originalEnv: Record<string, string | undefined> = {};

function setClosedGate() {
  process.env.STRIPE_PAYMENTS_ENABLED = "false";
  process.env.STRIPE_SECRET_KEY = "sk_test_public_copy";
  process.env.VERCEL_ENV = "preview";
  process.env.FEATURE_FLAGS = JSON.stringify({ payments: { enabled: true } });
}

function setOpenGate() {
  process.env.STRIPE_PAYMENTS_ENABLED = "true";
  process.env.STRIPE_SECRET_KEY = "sk_test_public_copy";
  process.env.VERCEL_ENV = "preview";
  process.env.FEATURE_FLAGS = JSON.stringify({ payments: { enabled: true } });
}

beforeEach(() => {
  for (const key of ENV_KEYS) {
    originalEnv[key] = process.env[key];
    delete process.env[key];
  }
  mocks.getDb.mockReturnValue({});
  mocks.hasAnyPaymentHistory.mockReset();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

describe("launch and terms copy behind the public payments gate", () => {
  it("says no online card payments are offered when the deployment gate is closed", () => {
    setClosedGate();
    const launch = renderToStaticMarkup(createElement(LaunchPage));
    expect(launch).toContain("Eateryo charges cafés nothing");
    expect(launch).toContain("No online card payments are offered in this environment.");
    expect(launch).not.toContain("Stripe");

    const terms = renderToStaticMarkup(createElement(TermsPage));
    expect(terms).toContain("Eateryo charges cafés nothing");
    expect(terms).toContain("No online card payments are offered in this environment.");
    expect(terms).not.toContain("Stripe");
  });

  it("explains café-owned card payments separately when the gate is open", () => {
    setOpenGate();
    const launch = renderToStaticMarkup(createElement(LaunchPage));
    expect(launch).toContain("The free launch promotion is separate from card payments");
    expect(launch).toContain("own Stripe account");
    expect(launch).toContain("Eateryo never holds the money");
    expect(launch).not.toContain("No online card payments are offered");

    const terms = renderToStaticMarkup(createElement(TermsPage));
    expect(terms).toContain("Card payments are separate from the free launch promotion");
    expect(terms).toContain("own Stripe account");
    expect(terms).toContain("Eateryo never holds the money");
    expect(terms).not.toContain("No online card payments are offered");
  });
});

describe("privacy copy behind the public payments gate", () => {
  it("hides Stripe disclosures when the gate is closed and there is no history", async () => {
    setClosedGate();
    mocks.hasAnyPaymentHistory.mockResolvedValue(false);
    const html = renderToStaticMarkup(await PrivacyPage());
    expect(html).toContain("Table orders:");
    expect(html).not.toContain("Stripe");
    expect(html).not.toContain("Card payment connection");
    expect(html).not.toContain("Card numbers.");
    expect(html).not.toContain("payment state");
  });

  it("keeps Stripe disclosures when the gate is closed but history exists", async () => {
    setClosedGate();
    mocks.hasAnyPaymentHistory.mockResolvedValue(true);
    const html = renderToStaticMarkup(await PrivacyPage());
    expect(html).toContain("Stripe");
    expect(html).toContain("Card payment connection");
    expect(html).toContain("Card numbers.");
    expect(html).toContain("payment state");
  });

  it("keeps Stripe disclosures if the history check fails", async () => {
    setClosedGate();
    mocks.hasAnyPaymentHistory.mockRejectedValue(new Error("db down"));
    const html = renderToStaticMarkup(await PrivacyPage());
    expect(html).toContain("Stripe");
    expect(html).toContain("Card payment connection");
  });

  it("shows Stripe disclosures whenever the deployment can offer card payments", async () => {
    setOpenGate();
    mocks.hasAnyPaymentHistory.mockResolvedValue(false);
    const html = renderToStaticMarkup(await PrivacyPage());
    expect(html).toContain("Stripe");
    expect(html).toContain("Card payment connection");
    expect(mocks.hasAnyPaymentHistory).not.toHaveBeenCalled();
  });
});
