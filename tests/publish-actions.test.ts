import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PublishActions } from "@/components/menu-editor/publish-wizard";

const noop = () => {};

function render(props: { busy: boolean; canSubmit: boolean; onSkip?: () => void }): string {
  return renderToStaticMarkup(createElement(PublishActions, { ...props, onPublish: noop }));
}

/**
 * The publish form's escape hatch: a signed-in owner who has captured and
 * reviewed may walk away unpublished — the draft is already saved — and
 * publish later from the editor. The offer lives next to the submit, and
 * only there: no onwards screen, no skip.
 */
describe("PublishActions skip", () => {
  it("offers the skip next to the submit when an onwards screen exists", () => {
    const html = render({ busy: false, canSubmit: true, onSkip: noop });
    expect(html).toContain("Publish my menu");
    expect(html).toContain("Skip for now");
    expect(html).toContain("publish it later from the editor");
  });

  it("names only the submit when there is nowhere to skip to", () => {
    const html = render({ busy: false, canSubmit: true });
    expect(html).toContain("Publish my menu");
    expect(html).not.toContain("Skip for now");
    expect(html).not.toContain("publish it later");
  });

  it("holds both actions while a publish is in flight", () => {
    const html = render({ busy: true, canSubmit: false, onSkip: noop });
    expect(html).toContain("Publishing…");
    expect(html).toContain("disabled");
  });
});
