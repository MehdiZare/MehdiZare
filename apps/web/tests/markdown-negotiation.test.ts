import assert from "node:assert/strict";
import test from "node:test";
import { prefersMarkdown } from "../src/lib/markdown-negotiation.ts";

test("Markdown requires an explicit preference over HTML", () => {
  assert.equal(prefersMarkdown("text/markdown"), true);
  assert.equal(prefersMarkdown("text/html;q=0.3, TEXT/MARKDOWN; q=0.8"), true);
  assert.equal(prefersMarkdown("text/markdown, */*;q=0.8"), true);
  assert.equal(prefersMarkdown("text/markdown, text/html"), false);
  assert.equal(prefersMarkdown("text/markdown;q=0, */*"), false);
  assert.equal(prefersMarkdown("text/markdown;q=0.1, text/*;q=0.5"), false);
  assert.equal(prefersMarkdown("text/markdown;q=2"), false);
  assert.equal(prefersMarkdown("text/markdown-preview"), false);
  assert.equal(prefersMarkdown("text/*"), false);
  assert.equal(prefersMarkdown(null), false);
});
