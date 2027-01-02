"use client";

/**
 * Pickup details step (slice 2): the café entry `?mode=pickup`.
 *
 * The diner leaves a name and a phone so the order finds them (Q5), an
 * optional email that only decides whether a ready-email may ever be sent,
 * and — only when the owner lets them choose — how they will pay. The
 * estimate is the owner's own sentence: no clock, no slots.
 *
 * The gate is `pickupContactProblem` from the shared rules module, so this
 * form refuses exactly what the order API would refuse, with the same
 * sentence. Nothing here is stored: the contact rides the one POST.
 *
 * Payment copy follows the server gate: `setupOffered` false hides every
 * card choice and the "not set up yet" hint, leaving one counter sentence.
 * `cardReady` is `cardsAvailable` — the café's real account readiness when
 * setup is offered. The owner may prefer "pay online" before Stripe is
 * connected (that is the column's default), and the ticket then falls back
 * to the counter; the form must say so up front instead of promising a card.
 */

import { useId, useState, type ReactNode } from "react";

import {
  MAX_DINER_NAME_LENGTH,
  MAX_PICKUP_EMAIL_LENGTH,
  MAX_PICKUP_PHONE_LENGTH,
  normalizeDinerName,
  normalizePickupEmail,
  normalizePickupPhone,
  pickupContactProblem,
  type PickupContact,
} from "@/features/pickup/details";

export interface PickupDetailsProps {
  restaurantName: string;
  /** The owner's own estimate sentence, shown verbatim. */
  estimate: string;
  /** The owner's payment preference; `choice` asks the diner here. */
  payment: "online" | "counter" | "choice";
  /** False when the café is outside the launch gate; no card wording shows. */
  setupOffered: boolean;
  /** False when the café has no active card account (or cannot take AUD). */
  cardReady: boolean;
  /**
   * Prefill for the `Change` path: the details form opens again with what
   * the diner already entered, so fixing a typo never costs them the cart.
   */
  initialContact?: PickupContact | null;
  initialPayOnline?: boolean;
  onContinue: (contact: PickupContact, payOnline: boolean) => void;
}

const FIELD =
  "mt-1 w-full rounded-xl border border-line-300 bg-surface-base px-3 py-2 text-sm text-ink-900 placeholder:text-ink-400 focus:border-accent-700 focus:outline-none";

/** One labelled input, so the three fields read as the same control. */
function Field({
  id,
  label,
  optional = false,
  hint,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-ink-800">
        {label} {optional && <span className="font-normal text-ink-500">(optional)</span>}
      </label>
      {children}
      {hint && <p className="mt-1 text-xs leading-5 text-ink-500">{hint}</p>}
    </div>
  );
}

export function PickupDetails({
  restaurantName,
  estimate,
  payment,
  setupOffered,
  cardReady,
  initialContact = null,
  initialPayOnline = true,
  onContinue,
}: PickupDetailsProps) {
  const [name, setName] = useState(initialContact?.name ?? "");
  const [phone, setPhone] = useState(initialContact?.phone ?? "");
  const [email, setEmail] = useState(initialContact?.email ?? "");
  const [payOnline, setPayOnline] = useState(initialPayOnline && cardReady);
  const [error, setError] = useState<string | null>(null);
  const nameId = useId();
  const phoneId = useId();
  const emailId = useId();

  const frame = "rounded-2xl border border-line-200 bg-surface-base";
  /** The diner asked for a card and the café can actually take one. */
  const payingByCard =
    setupOffered &&
    (payment === "choice" ? payOnline && cardReady : payment === "online" && cardReady);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const contact: PickupContact = {
      name: normalizeDinerName(name),
      phone: normalizePickupPhone(phone),
      email: normalizePickupEmail(email),
    };
    const problem = pickupContactProblem(contact);
    if (problem) {
      setError(problem.message);
      return;
    }
    setError(null);
    onContinue(contact, payingByCard);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className={`${frame} p-6`}>
        <p className="text-xs font-semibold tracking-wider text-accent-700 uppercase">Pickup</p>
        <h1 className="mt-1 text-2xl font-bold text-ink-900">Pickup from {restaurantName}</h1>
        <p className="mt-2 text-sm leading-6 text-ink-600">{estimate}</p>
        <p className="mt-1 text-xs leading-5 text-ink-500">
          This is the café’s own estimate — no booking slot and no countdown.
        </p>
      </div>

      <form onSubmit={submit} noValidate className={`${frame} p-6`}>
        <h2 className="text-base font-semibold text-ink-900">Your details</h2>
        <p className="mt-1 text-sm leading-6 text-ink-600">
          Add your name and phone so the order finds you — email is optional.
        </p>

        <div className="mt-4 flex flex-col gap-3">
          <Field id={nameId} label="Name">
            <input
              id={nameId}
              className={FIELD}
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="name"
              maxLength={MAX_DINER_NAME_LENGTH}
            />
          </Field>
          <Field id={phoneId} label="Phone">
            <input
              id={phoneId}
              type="tel"
              inputMode="tel"
              className={FIELD}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              autoComplete="tel"
              maxLength={MAX_PICKUP_PHONE_LENGTH}
            />
          </Field>
          <Field
            id={emailId}
            label="Email"
            optional
            hint="Leave it empty and no ready-email is sent — watch the counter instead."
          >
            <input
              id={emailId}
              type="email"
              inputMode="email"
              className={FIELD}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              maxLength={MAX_PICKUP_EMAIL_LENGTH}
            />
          </Field>
        </div>

        {!setupOffered ? (
          <p className="mt-5 rounded-xl bg-surface-50 px-3 py-2 text-xs leading-5 text-ink-600">
            Pay at pickup — cash or card at the counter. The kitchen starts as soon as you order.
          </p>
        ) : payment === "choice" ? (
          <fieldset className="mt-5">
            <legend className="text-sm font-medium text-ink-800">How would you like to pay?</legend>
            <label
              className={`mt-2 flex items-start gap-2 text-sm ${
                cardReady ? "text-ink-700" : "text-ink-400"
              }`}
            >
              <input
                type="radio"
                name="pickup-payment"
                className="mt-1 accent-accent-700"
                disabled={!cardReady}
                checked={payOnline && cardReady}
                onChange={() => setPayOnline(true)}
              />
              <span>
                <span className={`font-semibold ${cardReady ? "text-ink-900" : "text-ink-500"}`}>
                  Pay online now
                </span>{" "}
                — card before the kitchen starts.
              </span>
            </label>
            {!cardReady && (
              <p className="mt-1 ml-6 text-xs leading-5 text-ink-500">
                Online card payment isn’t set up yet — pay at the counter.
              </p>
            )}
            <label className="mt-2 flex items-start gap-2 text-sm text-ink-700">
              <input
                type="radio"
                name="pickup-payment"
                className="mt-1 accent-accent-700"
                checked={!payingByCard}
                onChange={() => setPayOnline(false)}
              />
              <span>
                <span className="font-semibold text-ink-900">Pay at pickup</span> — cash or card at
                the counter.
              </span>
            </label>
            {cardReady && (
              <p className="mt-2 text-xs leading-5 text-ink-500">
                If this order can’t be paid online, the café will take it at the counter.
              </p>
            )}
          </fieldset>
        ) : (
          <p className="mt-5 rounded-xl bg-surface-50 px-3 py-2 text-xs leading-5 text-ink-600">
            {payment === "online" && cardReady
              ? "Pay online — card when you place the order, and the kitchen starts once it goes through. If this order can’t be paid online, the café will take it at the counter."
              : payment === "online"
                ? "Pay at pickup — online card payment isn’t set up yet, so pay cash or by EFTPOS at the counter."
                : "Pay at pickup — cash or card at the counter. The kitchen starts as soon as you order."}
          </p>
        )}

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-xl bg-danger-50 px-3 py-2 text-xs text-danger-800"
          >
            {error}
          </p>
        )}

        <button
          type="submit"
          className="mt-5 w-full rounded-full bg-accent-700 px-4 py-2.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
        >
          See the menu
        </button>
      </form>
    </div>
  );
}
