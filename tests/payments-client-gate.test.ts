import { afterEach, describe, expect, it, vi } from "vitest";

import {
  checkPaymentsNow,
  fetchPaymentsAvailability,
  fetchPaymentsStatus,
  setPaymentsMode,
} from "@/features/payments/client";
import { PAYMENTS_FEATURE_DISABLED_MESSAGE } from "@/features/payments/availability";
import { SyncError } from "@/features/menus/sync";

const AVAILABILITY = {
  setupOffered: false,
  cardsAvailable: false,
  publicOffered: false,
  reason: "switch_off",
};

const ACCOUNT = {
  id: "pa_1",
  provider: "stripe",
  mode: "online",
  livemode: false,
  externalAccountId: "acct_1",
  status: "active",
  chargesEnabled: true,
  payoutsEnabled: true,
  detailsSubmitted: true,
  country: "AU",
  defaultCurrency: "AUD",
  requirementCodes: [],
  connectedAt: null,
  statusCheckedAt: null,
  currencyWarnings: [],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("payments client availability read", () => {
  it("reads the safe availability decision from the status endpoint", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => jsonResponse({ account: null, availability: AVAILABILITY }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchPaymentsAvailability("rest_1")).resolves.toEqual(AVAILABILITY);
    await expect(fetchPaymentsStatus("rest_1")).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("/api/restaurants/rest_1/payments", {
      credentials: "same-origin",
    });
  });

  it("reads the account when setup is offered and cards are available", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          account: ACCOUNT,
          availability: {
            setupOffered: true,
            cardsAvailable: true,
            publicOffered: true,
            reason: "ready",
          },
        })
      )
    );
    await expect(fetchPaymentsStatus("rest_1")).resolves.toMatchObject({
      id: "pa_1",
      mode: "online",
    });
  });

  it("keeps sibling routes that omit availability working", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ account: ACCOUNT })));
    await expect(checkPaymentsNow("rest_1")).resolves.toMatchObject({ id: "pa_1" });
  });

  it("passes the server refusal copy through when a closed gate blocks a change", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(
            { error: { code: "feature_disabled", message: PAYMENTS_FEATURE_DISABLED_MESSAGE } },
            403
          )
        )
    );
    await expect(setPaymentsMode("rest_1", "online")).rejects.toMatchObject({
      code: "forbidden",
      message: PAYMENTS_FEATURE_DISABLED_MESSAGE,
    });
    await expect(setPaymentsMode("rest_1", "online")).rejects.toBeInstanceOf(SyncError);
  });
});
