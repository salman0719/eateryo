import { describe, expect, it } from "vitest";

import {
  decideSessionState,
  sessionAnswerPending,
  sessionLoaderCovers,
} from "@/features/session/state";

/**
 * 015: reloading a menu URL read as signed out because "the session has not
 * answered yet" and "the server said nobody" were the same value. These pin
 * the distinction and the access matrix it feeds.
 */
describe("session state", () => {
  it("treats a read in flight as unknown, not signed out", () => {
    // Better Auth's first observable state on every page load.
    expect(decideSessionState({ hasUser: false, pending: true, error: null })).toBe("unknown");
    // And again when a refetch reopens the question, even after a 401.
    expect(decideSessionState({ hasUser: false, pending: true, error: { status: 401 } })).toBe(
      "unknown"
    );
  });

  it("only calls an answered empty read a sign-out", () => {
    expect(decideSessionState({ hasUser: false, pending: false, error: null })).toBe("signed-out");
  });

  it("reads the client's 401 as that empty answer, not as a failure", () => {
    expect(decideSessionState({ hasUser: false, pending: false, error: { status: 401 } })).toBe(
      "signed-out"
    );
  });

  it("never turns a failed read into a sign-out", () => {
    expect(decideSessionState({ hasUser: false, pending: false, error: { status: 500 } })).toBe(
      "unknown"
    );
    expect(
      decideSessionState({ hasUser: false, pending: false, error: new TypeError("offline") })
    ).toBe("unknown");
  });

  it("believes a session it already has over any error or refetch", () => {
    expect(decideSessionState({ hasUser: true, pending: true, error: { status: 500 } })).toBe(
      "signed-in"
    );
  });
});

describe("session hint", () => {
  it("stops waiting for a browser that holds no session hint", () => {
    expect(sessionAnswerPending({ state: "unknown", hint: "none" })).toBe(false);
  });

  it("waits while a hint says a session may exist", () => {
    expect(sessionAnswerPending({ state: "unknown", hint: "hinted" })).toBe(true);
  });

  it("waits when the hint has not been read yet — the prerendered frame", () => {
    expect(sessionAnswerPending({ state: "unknown", hint: "unknown" })).toBe(true);
  });

  it("never holds once the read has answered", () => {
    expect(sessionAnswerPending({ state: "signed-in", hint: "hinted" })).toBe(false);
    expect(sessionAnswerPending({ state: "signed-out", hint: "hinted" })).toBe(false);
  });
});

describe("session loader", () => {
  /** A settled visitor: nothing is out, so nothing is covered. */
  const settled = {
    sessionPending: false,
    sessionCheckGaveUp: false,
    signedIn: false,
    workspacePending: false,
    workspaceFailed: false,
    libraryLoading: false,
  };

  it("covers the shell while the session read is still out", () => {
    expect(sessionLoaderCovers({ ...settled, sessionPending: true })).toBe(true);
  });

  it("keeps covering until the café and the library have answered too", () => {
    expect(sessionLoaderCovers({ ...settled, signedIn: true, workspacePending: true })).toBe(true);
    expect(sessionLoaderCovers({ ...settled, signedIn: true, libraryLoading: true })).toBe(true);
  });

  it("never covers a visitor, and lifts once the account is settled", () => {
    expect(sessionLoaderCovers(settled)).toBe(false);
    expect(sessionLoaderCovers({ ...settled, signedIn: true })).toBe(false);
  });

  it("hands a failed café read to the shell, which offers a retry", () => {
    // The café list stays `null` after a failure, so `pending` never goes
    // false on its own: waiting on it would spin forever.
    expect(
      sessionLoaderCovers({
        ...settled,
        signedIn: true,
        workspacePending: true,
        workspaceFailed: true,
      })
    ).toBe(false);
  });

  it("hands a session read that gave up to the shell's own card", () => {
    expect(
      sessionLoaderCovers({ ...settled, sessionPending: true, sessionCheckGaveUp: true })
    ).toBe(false);
  });
});
