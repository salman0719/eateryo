import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CafeAddressField } from "@/components/tables/cafe-address-field";

const noop = () => {};

function render(props: Partial<Parameters<typeof CafeAddressField>[0]>): string {
  return renderToStaticMarkup(
    createElement(CafeAddressField, { value: "", onChange: noop, ...props })
  );
}

/**
 * The shared café address field: suffix, hint, and the suggestion / keep
 * chips. Availability is asked in an effect, so a static render shows the
 * local rules and the "checking" state.
 */
describe("CafeAddressField", () => {
  it("shows the root domain suffix and the suggestion chip", () => {
    const html = render({ value: "duck-fat", suggestion: "duck-fat-bistro" });
    expect(html).toContain(".eateryo.com");
    expect(html).toContain("Use suggestion: duck-fat-bistro");
    expect(html).toContain("Café address");
  });

  it("says when an address is already the live one and offers to keep it", () => {
    const html = render({ value: "sunny-side", current: "duck-fat-bistro" });
    expect(html).toContain("Keep current: duck-fat-bistro");
    expect(html).toContain("Checking availability");
  });

  it("names a reserved address and does not offer the suggestion twice", () => {
    const reserved = render({ value: "blog", suggestion: "blog" });
    expect(reserved).toContain("That address is reserved. Pick another.");
    expect(reserved).not.toContain("Use suggestion");

    const same = render({ value: "duck-fat-bistro", current: "duck-fat-bistro" });
    expect(same).toContain("This is already your café’s address.");
    expect(same).not.toContain("Keep current");
  });

  it("asks for a letter or number after a trailing hyphen", () => {
    const html = render({ value: "duck-fat-" });
    expect(html).toContain("End the address with a letter or number.");
  });
});
