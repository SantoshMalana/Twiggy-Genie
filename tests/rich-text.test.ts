import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { RichText } from "../app/_ui/rich-text";

const html = (text: string) => renderToStaticMarkup(createElement(RichText, { text }));

test("bold, paragraphs and both kinds of list are shown as formatting, not as stars and dashes", () => {
  expect(html("Try **Tadka Cafe 73**.\n\n- Kadai Paneer ₹272\n- Dal ₹180\n\n1. one\n2. two")).toBe(
    '<div class="rich"><p>Try <strong>Tadka Cafe 73</strong>.</p><ul><li>Kadai Paneer ₹272</li><li>Dal ₹180</li></ul><ol><li>one</li><li>two</li></ol></div>',
  );
});

test("anything that looks like HTML stays text", () => {
  expect(html("<img src=x onerror=alert(1)> **<b>hi</b>**")).toContain("&lt;img src=x onerror=alert(1)&gt;");
  expect(html("<script>")).not.toContain("<script>");
});
