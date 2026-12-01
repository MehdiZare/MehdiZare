import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

interface EmittedHeader {
  key: string;
  value: string;
}

interface HeaderRule {
  source: string;
  headers: EmittedHeader[];
}

const manifest = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../.next/routes-manifest.json"), "utf8"),
) as { headers: HeaderRule[] };

test("the cached homepage varies on Accept for HTML and Markdown", () => {
  const root = manifest.headers.find(({ source }) => source === "/");
  assert.ok(root, "the / header rule is emitted in the build");

  const headers = new Map(root.headers.map(({ key, value }) => [key.toLowerCase(), value]));
  const vary = (headers.get("vary") ?? "")
    .toLowerCase()
    .split(",")
    .map((token) => token.trim());
  assert.ok(vary.includes("accept"), "shared caches key HTML and Markdown separately");
  assert.match(headers.get("vercel-cdn-cache-control") ?? "", /s-maxage=/);
});
