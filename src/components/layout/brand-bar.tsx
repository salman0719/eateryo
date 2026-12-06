import type { ReactNode } from "react";

import { BrandLockup } from "@/components/ui/brand";

/**
 * The brand surface on a phone.
 *
 * Below `sm` the app has no sidebar, so this row is the only place the name
 * appears — and, signed out, the only way into `/sign-in`: the sidebar never
 * shows without an account and the More sheet is signed-in only, so a visitor
 * would otherwise have no sign-in path at all. It carries nothing else: a
 * signed-out visitor has no destinations to browse.
 *
 * The right-hand side is otherwise empty, so `trailing` is where a screen can
 * put a small piece of state that has no room in the page itself — the editor's
 * save status, on a phone.
 *
 * The row takes no device decision of its own. The caller owns the width, so
 * the signed-out home can later mount the same lockup in a roomier desktop
 * composition instead of growing a second copy.
 *
 * While the session is unanswered the lockup stands alone: a read that has not
 * settled is never rendered as signed out (issues 003, 015, 016), and a Sign in
 * link that appears and then vanishes would be exactly that claim.
 *
 * Signed in, the row carries a compact identity chip — the email's initial
 * in the accent fill, like the content header's (`site-header.tsx`) — so a
 * phone, which has no sidebar, still shows the session on load. The chip is
 * phone-only: from `sm` up the sidebar already names the account.
 */
function accountInitial(email: string | null | undefined): string {
  const source = (email ?? "").trim();
  return source ? source.charAt(0).toUpperCase() : "?";
}

export function BrandBar({
  signedIn,
  sessionPending,
  email,
  className = "",
  trailing,
  onHome,
  onSignIn,
  onAccount,
}: {
  signedIn: boolean;
  sessionPending: boolean;
  /** The signed-in account, for the identity chip; absent when signed out. */
  email?: string | null;
  /** The empty right-hand side of the row: the editor's save status, on a phone. */
  trailing?: ReactNode;
  /** The caller's width rule — `sm:hidden` while the sidebar carries the brand. */
  className?: string;
  /** The lockup's destination; inside the shell it is client-side Capture. */
  onHome?: () => void;
  /**
   * Signed-out sign-in path. When the shell hands this over, the button asks
   * about the browser draft first instead of navigating straight away.
   */
  onSignIn?: () => void;
  /**
   * The chip's destination: the More sheet, where the account is named and
   * the session ends. Absent when the sheet has nothing to show, and the
   * chip stays an indicator then rather than a control that goes nowhere.
   */
  onAccount?: () => void;
}) {
  const showIdentity = !sessionPending && signedIn;
  const identityLabel = email?.trim() ? `Signed in as ${email.trim()}` : "Signed in";
  // Phone-only (see above) and an accent fill like the content header's chip.
  const chipClass =
    "h-7 w-7 items-center justify-center rounded-full bg-accent-700 text-xs font-bold text-on-accent sm:hidden";
  return (
    <div data-print-hide className={className}>
      {/* The same measure as the column's `main`, so the name lines up with the
          page whether or not the sidebar is beside it. */}
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 pt-4 sm:px-6">
        <BrandLockup onSelect={onHome ?? null} />
        <div className="flex shrink-0 items-center gap-2">
          {!sessionPending && !signedIn ? (
            <>
              {onSignIn ? (
                <button
                  type="button"
                  onClick={onSignIn}
                  className="rounded-lg border border-line-300 px-2.5 py-1 text-xs font-medium text-ink-600 transition-colors hover:bg-surface-50 hover:text-ink-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
                >
                  Sign in
                </button>
              ) : (
                <a
                  href="/sign-in"
                  className="rounded-lg border border-line-300 px-2.5 py-1 text-xs font-medium text-ink-600 transition-colors hover:bg-surface-50 hover:text-ink-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
                >
                  Sign in
                </a>
              )}
            </>
          ) : null}
          {showIdentity ? (
            onAccount ? (
              <button
                type="button"
                onClick={onAccount}
                title={email ?? undefined}
                aria-label={identityLabel}
                className={`flex ${chipClass} transition-colors hover:bg-accent-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700`}
              >
                {accountInitial(email)}
              </button>
            ) : (
              <span
                role="img"
                aria-label={identityLabel}
                title={email ?? undefined}
                className={`flex ${chipClass}`}
              >
                {accountInitial(email)}
              </span>
            )
          ) : null}
          {trailing}
        </div>
      </div>
    </div>
  );
}
