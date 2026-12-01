import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { HOME_CASE_STUDY } from "../../src/content/home-case-study.ts";

const buildDir = resolve(import.meta.dirname, "../../.next/server/app");

test("the prerendered homepage and Markdown publish the same case-study evidence", () => {
  const html = readFileSync(resolve(buildDir, "index.html"), "utf8");
  const markdown = readFileSync(resolve(buildDir, "home.md.body"), "utf8");
  const llms = readFileSync(resolve(buildDir, "llms.txt.body"), "utf8");
  const results = html.match(/<section id="case-study"[\s\S]*?<\/section>/)?.[0];
  assert.ok(results, "case study is present as visible HTML in the initial response");

  for (const value of [HOME_CASE_STUDY.title, HOME_CASE_STUDY.result]) {
    assert.ok(results.includes(value));
    assert.ok(markdown.includes(value));
    assert.ok(llms.includes(value));
  }
  assert.match(llms, /\/#case-study\)/);
  assert.match(html, /<link rel="alternate" type="text\/markdown"[^>]*\/home\.md"/);

  function jsonLd(id: string) {
    const script = html.match(new RegExp(`<script id="${id}"[^>]*>(.*?)</script>`));
    assert.ok(script, `missing ${id}`);
    return JSON.parse(script[1]);
  }

  const study = jsonLd("home-case-study-jsonld");
  assert.equal(study["@type"], "CreativeWork");
  assert.deepEqual(study.author, { "@id": jsonLd("person-jsonld")["@id"] });
  assert.deepEqual(jsonLd("home-webpage-jsonld").hasPart, { "@id": study["@id"] });
  assert.ok(study.text.includes(HOME_CASE_STUDY.result));
  assert.deepEqual(
    study.citation.map(({ url }: { url: string }) => url),
    HOME_CASE_STUDY.sources.map(({ url }) => url),
  );
  for (const { url } of HOME_CASE_STUDY.sources) {
    assert.ok(results.includes(`href="${url}"`));
    assert.ok(markdown.includes(`](${url})`));
  }
});
