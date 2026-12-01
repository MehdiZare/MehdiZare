import test from "node:test";
import assert from "node:assert/strict";

// The CMS-off contract lives in sitemap-route.test.ts. This file covers the
// opposite branch: a reachable Strapi, so mapArticlePages / mapAuthorPages,
// empty-slug skips, STRAPI_MAX_PAGES, the narrowed article query, new-post
// membership + /blog lastmod, cache: "no-store" on collection reads, and
// SITEMAP_DEADLINE_MS < maxDuration actually execute.
//
// `serverEnv` freezes DISABLE_STRAPI_CMS at module scope, so this has to be its
// own file — node:test already runs each test file in its own process, which is
// why no --test-isolation flag is needed.
process.env.DISABLE_STRAPI_CMS = "false";
process.env.STRAPI_URL = "http://localhost:1337";
delete process.env.ENABLE_BINA_PRINT;
delete process.env.NEXT_PUBLIC_ENABLE_BINA_PRINT;

const SITE_URL = "https://www.mehdi-zare.com";

type Row = Record<string, unknown>;

interface Scenario {
  articles: Row[];
  authors: Row[];
  categories: Row[];
  tags: Row[];
  /** What Strapi claims the article catalog spans, to drive the pagination loop. */
  articlePageCount: number;
  /** Article pagination[page] that should fail (504), to pin partial results. */
  failArticlePage?: number;
  /** Per-page article rows when the walk must span more than one page. */
  articlesByPage?: Row[][];
  /** Delay applied to article page 1 (ms), to reproduce a slow CMS response. */
  articlePageDelayMs?: number;
  /** Answer 400 Invalid key to any content-model v2 field, like a CMS not yet deployed with it. */
  rejectContentModelV2?: boolean;
}

const CONTENT_MODEL_V2_KEYS = ["contentUpdatedAt", "noindex", "keyTakeaways", "featuredImageAlt"];

function requestsContentModelV2(url: URL): string | undefined {
  for (const [key, value] of url.searchParams) {
    const hit = CONTENT_MODEL_V2_KEYS.find(
      (field) => (key.startsWith("fields[") && value === field) || key.startsWith(`populate[${field}]`)
    );
    if (hit) return hit;
  }
  return undefined;
}

function emptyScenario(): Scenario {
  return { articles: [], authors: [], categories: [], tags: [], articlePageCount: 1 };
}

let scenario: Scenario = emptyScenario();
let requestedPaths: string[] = [];
let requestedUrls: URL[] = [];
let requestedCaches: Array<RequestCache | undefined> = [];
let stallCms = false;
const stalledRejects: Array<(reason?: unknown) => void> = [];

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

// Stub the single choke point every Strapi read funnels through
// (fetchAPI -> fetchStrapi -> fetch). This covers URL building and pagination
// param serialization too, which mocking `@/lib/strapi` would skip.
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (stallCms) {
    return new Promise<Response>((_resolve, reject) => {
      stalledRejects.push(reject);
    });
  }

  const url = new URL(String(input));
  requestedPaths.push(url.pathname);
  requestedUrls.push(url);
  requestedCaches.push(init?.cache);

  const page = Number(url.searchParams.get("pagination[page]") ?? "1");
  const collection = (rows: Row[], pageCount: number, pageRows?: Row[]) =>
    jsonResponse({
      data: pageRows ?? (page === 1 ? rows : []),
      meta: { pagination: { page, pageSize: 100, pageCount } },
    });

  switch (url.pathname) {
    case "/api/articles":
      if (scenario.failArticlePage != null && page === scenario.failArticlePage) {
        return new Response("gateway timeout", { status: 504, statusText: "Gateway Timeout" });
      }
      if (scenario.rejectContentModelV2) {
        const key = requestsContentModelV2(url);
        if (key) {
          return new Response(
            JSON.stringify({ error: { status: 400, name: "ValidationError", message: `Invalid key ${key}` } }),
            { status: 400, statusText: "Bad Request", headers: { "content-type": "application/json" } }
          );
        }
      }
      if (page === 1 && scenario.articlePageDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, scenario.articlePageDelayMs));
      }
      return collection(
        scenario.articles,
        scenario.articlePageCount,
        scenario.articlesByPage?.[page - 1]
      );
    case "/api/authors":
      return collection(scenario.authors, 1);
    case "/api/categories":
      return collection(scenario.categories, 1);
    case "/api/tags":
      return collection(scenario.tags, 1);
    default:
      // The sitemap no longer reads page single types (#100); anything reaching
      // here is unexpected, so keep the shape valid but contribute nothing.
      return jsonResponse({ data: { updatedAt: "2026-01-01T00:00:00.000Z" } });
  }
}) as typeof fetch;

const { default: sitemap, SITEMAP_DEADLINE_MS } = await import("../src/lib/sitemap.ts");
const { GET, maxDuration } = await import("../src/app/sitemap-main.xml/route.ts");
const { resolveArticleDates } = await import("../src/lib/article-dates.ts");
const { buildBlogPostingJsonLd } = await import("../src/lib/seo.ts");

async function runSitemap(next: Partial<Scenario> = {}) {
  scenario = { ...emptyScenario(), ...next };
  requestedPaths = [];
  requestedUrls = [];
  requestedCaches = [];
  const entries = await sitemap();
  return { entries, urls: entries.map((entry) => entry.url) };
}

/** Article detail pages only — not /blog, /blog/category/*, or /blog/tag/*. */
function articleUrls(urls: string[]): string[] {
  return urls.filter(
    (url) =>
      url.startsWith(`${SITE_URL}/blog/`) &&
      !url.startsWith(`${SITE_URL}/blog/category/`) &&
      !url.startsWith(`${SITE_URL}/blog/tag/`)
  );
}

test("only well-formed article slugs reach the sitemap", async () => {
  const { entries, urls } = await runSitemap({
    articles: [
      { slug: "", updatedAt: "2026-02-01T00:00:00.000Z" },
      { slug: "   ", updatedAt: "2026-02-01T00:00:00.000Z" },
      { slug: 123, updatedAt: "2026-02-01T00:00:00.000Z" },
      { slug: null, updatedAt: "2026-02-01T00:00:00.000Z" },
      {
        slug: "valid-post",
        updatedAt: "2026-02-02T00:00:00.000Z",
        featuredImage: { url: "/uploads/cover.png" },
      },
    ],
  });

  assert.deepEqual(
    articleUrls(urls),
    [`${SITE_URL}/blog/valid-post`],
    "empty, whitespace-only, numeric, and null slugs must all be skipped"
  );

  const post = entries.find((entry) => entry.url === `${SITE_URL}/blog/valid-post`);
  assert.ok(post, "the valid article must be present");
  assert.equal(
    post.lastModified instanceof Date ? post.lastModified.toISOString() : post.lastModified,
    "2026-02-02T00:00:00.000Z",
    "article lastModified comes from its own updatedAt"
  );
  assert.deepEqual(
    post.images,
    [`${SITE_URL}/cms-uploads/cover.png`],
    "a featuredImage must be carried through as an absolute proxied URL"
  );
});

test("a malformed featuredImage still emits the article loc", async () => {
  const { entries, urls } = await runSitemap({
    articles: [
      {
        slug: "valid-post",
        updatedAt: "2026-02-02T00:00:00.000Z",
        featuredImage: { url: 123 },
      },
    ],
  });

  assert.deepEqual(articleUrls(urls), [`${SITE_URL}/blog/valid-post`]);
  const post = entries.find((entry) => entry.url === `${SITE_URL}/blog/valid-post`);
  assert.equal(post?.images, undefined);
});

test("only well-formed author slugs reach the sitemap, and the fallback covers none", async () => {
  const { urls } = await runSitemap({
    authors: [{ slug: "" }, { slug: "  " }, { slug: 42 }],
  });

  assert.deepEqual(
    urls.filter((url) => url.startsWith(`${SITE_URL}/author/`)),
    [`${SITE_URL}/author/mehdi-zare`],
    "all-invalid authors must still leave the default author page in the sitemap"
  );
});

test("a well-formed CMS author replaces the fallback author page", async () => {
  const { urls } = await runSitemap({
    authors: [
      { slug: "" },
      { slug: "jane-doe", updatedAt: "2026-02-01T00:00:00.000Z" },
    ],
  });

  assert.deepEqual(
    urls.filter((url) => url.startsWith(`${SITE_URL}/author/`)),
    [`${SITE_URL}/author/jane-doe`],
    "mapAuthorPages must emit the CMS author instead of the taxonomy fallback"
  );
});

test("article pagination stops at STRAPI_MAX_PAGES", async () => {
  await runSitemap({ articlePageCount: 99 });

  const articlePages = requestedUrls
    .filter((url) => url.pathname === "/api/articles")
    .map((url) => url.searchParams.get("pagination[page]"));

  assert.ok(
    articlePages.length < 99,
    `pagination must not follow pageCount to the end; made ${articlePages.length} requests`
  );
  assert.deepEqual(
    articlePages,
    Array.from({ length: 20 }, (_, index) => String(index + 1)),
    "pins STRAPI_MAX_PAGES and pagination[page] serialization — update deliberately if the cap moves"
  );
});

test("a later article page failure keeps page-1 URLs instead of dropping the catalog", async () => {
  const { urls } = await runSitemap({
    articles: [{ slug: "page-one", updatedAt: "2026-02-02T00:00:00.000Z" }],
    articlePageCount: 3,
    failArticlePage: 2,
  });

  assert.deepEqual(
    articleUrls(urls),
    [`${SITE_URL}/blog/page-one`],
    "page 1 must survive a timeout on page 2 rather than serving a zero-article fallback"
  );
});

test("a 1.1 s page-1 response still fetches and lists page 2 before the deadline", async () => {
  const { urls } = await runSitemap({
    articlesByPage: [
      [{ slug: "page-one-post", publishedAt: "2026-08-02T00:00:00.000Z" }],
      [{ slug: "page-two-post", publishedAt: "2026-08-01T00:00:00.000Z" }],
    ],
    articlePageCount: 2,
    articlePageDelayMs: 1100,
  });

  assert.deepEqual(
    requestedUrls
      .filter((url) => url.pathname === "/api/articles")
      .map((url) => url.searchParams.get("pagination[page]")),
    ["1", "2"],
    "a slow page 1 must not end the walk while the 16 s deadline is still ahead"
  );
  assert.ok(urls.includes(`${SITE_URL}/blog/page-one-post`));
  assert.ok(
    urls.includes(`${SITE_URL}/blog/page-two-post`),
    "both pages' URLs must be present, not just the newest 100"
  );
});

test("CMS categories and tags replace the taxonomy fallback", async () => {
  const { urls } = await runSitemap({
    articles: [
      {
        slug: "tagged-post",
        publishedAt: "2026-02-01T00:00:00.000Z",
        category: { slug: "cms-cat" },
        tags: [{ slug: "cms-tag" }],
      },
    ],
    categories: [{ slug: "cms-cat", updatedAt: "2026-02-01T00:00:00.000Z" }, { slug: "  " }],
    tags: [{ slug: "cms-tag", updatedAt: "2026-02-01T00:00:00.000Z" }, { slug: null }],
  });

  assert.ok(urls.includes(`${SITE_URL}/blog/category/cms-cat`));
  assert.ok(urls.includes(`${SITE_URL}/blog/tag/cms-tag`));
  assert.ok(
    !urls.includes(`${SITE_URL}/blog/category/ai-engineering`),
    "a healthy CMS must not also emit the taxonomy.json fallback categories"
  );
  assert.ok(
    !urls.includes(`${SITE_URL}/blog/tag/llms`),
    "a healthy CMS must not also emit the taxonomy.json fallback tags"
  );
  assert.deepEqual(
    urls.filter((url) => url.startsWith(`${SITE_URL}/blog/category/`)),
    [`${SITE_URL}/blog/category/cms-cat`],
    "blank CMS category slugs are skipped rather than emitted as /blog/category/"
  );
  assert.deepEqual(
    urls.filter((url) => url.startsWith(`${SITE_URL}/blog/tag/`)),
    [`${SITE_URL}/blog/tag/cms-tag`],
    "blank CMS tag slugs are skipped rather than emitted as /blog/tag/null"
  );
});

test("an empty CMS still falls back to taxonomy categories and tags", async () => {
  const { urls } = await runSitemap();

  assert.ok(urls.includes(`${SITE_URL}/blog/category/ai-engineering`));
  assert.ok(urls.includes(`${SITE_URL}/blog/tag/llms`));
  assert.ok(urls.includes(`${SITE_URL}/author/mehdi-zare`));
  assert.deepEqual(articleUrls(urls), [], "no articles means no article entries");
});

test("the article query asks only for what the sitemap renders", async () => {
  await runSitemap({ articles: [{ slug: "valid-post", updatedAt: "2026-02-02T00:00:00.000Z" }] });

  const articleRequest = requestedUrls.find((url) => url.pathname === "/api/articles");
  assert.ok(articleRequest, "the sitemap must read /api/articles");

  const params = articleRequest.searchParams;
  assert.deepEqual(
    [
      params.get("fields[0]"),
      params.get("fields[1]"),
      params.get("fields[2]"),
      params.get("fields[3]"),
      params.get("fields[4]"),
      params.get("fields[5]"),
      params.get("fields[6]"),
    ],
    // contentUpdatedAt drives lastmod (CM-02); noindex drops the post (CM-11).
    ["slug", "updatedAt", "publishedAt", "publishedDate", "contentUpdatedAt", "noindex", null],
    "narrowing the query is what keeps the full article populate out of the sitemap read"
  );
  assert.equal(params.get("populate[category][fields][0]"), "slug");
  assert.equal(params.get("populate[tags][fields][0]"), "slug");
  assert.deepEqual(
    [params.get("sort[0]"), params.get("sort[1]")],
    ["publishedDate:desc", "publishedAt:desc"],
    "editorial date first, system publish time as the tiebreak (CM-02)"
  );
  assert.equal(params.get("populate[featuredImage][fields][0]"), "url");
  assert.equal(
    params.get("populate[author][populate][credentials][populate]"),
    null,
    "the sitemap must not pull author credentials or seo.metaImage"
  );
});

// Removed with the single-type fetches themselves (#100). This asserted that
// bina-print shared a Promise.all round with home/about/consulting so it could
// not add a serial STRAPI_TIMEOUT_MS hop. The sitemap no longer reads any page
// single type -- their copy is in the repo -- so there is no round to share.

test("the sitemap never reads page single types or site-setting", async () => {
  const { entries } = await runSitemap({
    articles: [{ slug: "valid-post", updatedAt: "2026-02-02T00:00:00.000Z" }],
  });

  const forbidden = requestedPaths.filter((path) =>
    [
      "/api/home-page",
      "/api/about-page",
      "/api/consulting-page",
      "/api/bina-print-page",
      "/api/site-setting",
      "/api/newsletter-page",
    ].includes(path)
  );
  assert.deepEqual(
    forbidden,
    [],
    "page copy is repo-owned (#100); reintroducing these fetches would resurrect stale lastmods"
  );

  const home = entries.find((entry) => entry.url === SITE_URL);
  assert.ok(home, "home must remain in the sitemap");
  assert.notEqual(
    home.lastModified instanceof Date ? home.lastModified.toISOString() : home.lastModified,
    "2026-01-01T00:00:00.000Z",
    "static lastmod must not come from the stub single-type updatedAt fixture"
  );
});

test("a newly published CMS article is included and /blog lastModified tracks it", async () => {
  const { entries, urls } = await runSitemap({
    articles: [
      {
        slug: "older-post",
        updatedAt: "2026-08-24T14:51:40.766Z",
        publishedAt: "2026-08-24T14:51:40.766Z",
      },
      {
        slug: "how-i-actually-use-grok-bot",
        updatedAt: "2026-08-27T18:20:00.000Z",
        publishedAt: "2026-08-27T18:30:00.000Z",
      },
    ],
  });

  assert.ok(
    urls.includes(`${SITE_URL}/blog/older-post`),
    "existing CMS posts must stay in the sitemap"
  );
  assert.ok(
    urls.includes(`${SITE_URL}/blog/how-i-actually-use-grok-bot`),
    "a newly published CMS slug must appear without being hardcoded in sitemap.ts"
  );

  const blog = entries.find((entry) => entry.url === `${SITE_URL}/blog`);
  assert.ok(blog, "/blog must remain in the sitemap");
  assert.equal(
    blog.lastModified instanceof Date ? blog.lastModified.toISOString() : blog.lastModified,
    "2026-08-27T18:30:00.000Z",
    "/blog lastModified must bump to the newest article publishedAt/updatedAt"
  );

  const grok = entries.find(
    (entry) => entry.url === `${SITE_URL}/blog/how-i-actually-use-grok-bot`
  );
  assert.equal(
    grok?.lastModified instanceof Date ? grok.lastModified.toISOString() : grok?.lastModified,
    "2026-08-27T18:30:00.000Z",
    "article lastmod is max(updatedAt, publishedAt) so it is not older than publish time"
  );
});

test("sitemap collection reads stay on the shared, tagged Strapi cache", async () => {
  await runSitemap({
    articles: [{ slug: "valid-post", updatedAt: "2026-02-02T00:00:00.000Z" }],
  });

  const collectionCaches = requestedUrls
    .map((url, index) => ({ path: url.pathname, cache: requestedCaches[index] }))
    .filter(({ path }) =>
      ["/api/articles", "/api/authors", "/api/categories", "/api/tags"].includes(path)
    )
    .map(({ cache }) => cache);

  assert.ok(collectionCaches.length > 0, "the sitemap must read CMS collections");
  assert.ok(
    collectionCaches.every((cache) => cache !== "no-store"),
    'A `no-store` read carries no cache entry, so it carries no `strapi` tag either -- and the tag is what lets the publish webhook invalidate this route. Verified on a build: sitemap-main.xml.meta lists `strapi` among its x-next-cache-tags.'
  );
});

test("the CMS deadline leaves room to serve the fallback", () => {
  assert.ok(
    SITEMAP_DEADLINE_MS < maxDuration * 1000,
    `the deadline (${SITEMAP_DEADLINE_MS}ms) must fire while the isolate is still ` +
      `alive to serve buildDegradedSitemap (maxDuration ${maxDuration}s)`
  );
});

test("a stalled CMS still serves the taxonomy fallback before maxDuration", async (t) => {
  stallCms = true;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => {
    stallCms = false;
    for (const reject of stalledRejects.splice(0)) {
      reject(new Error("stalled CMS test cleanup"));
    }
  });

  const pending = sitemap();
  t.mock.timers.tick(SITEMAP_DEADLINE_MS);
  const entries = await pending;
  const urls = entries.map((entry) => entry.url);

  assert.ok(urls.includes(`${SITE_URL}/blog/category/ai-engineering`));
  assert.ok(urls.includes(`${SITE_URL}/blog/tag/llms`));
  assert.ok(urls.includes(`${SITE_URL}/author/mehdi-zare`));
  assert.deepEqual(articleUrls(urls), [], "deadline fallback must not emit CMS article URLs");
});

test("in-flight CMS fetches can fail after the deadline without becoming unhandledRejections", async (t) => {
  stallCms = true;
  t.mock.timers.enable({ apis: ["setTimeout"] });

  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", onUnhandled);
  t.after(() => {
    process.off("unhandledRejection", onUnhandled);
    stallCms = false;
    stalledRejects.length = 0;
  });

  const pending = sitemap();
  t.mock.timers.tick(SITEMAP_DEADLINE_MS);
  const entries = await pending;
  assert.ok(entries.length > 0, "fallback must already have been served");

  for (const reject of stalledRejects.splice(0)) {
    reject(new Error("late CMS failure"));
  }
  await Promise.resolve();
  await Promise.resolve();

  assert.deepEqual(
    unhandled,
    [],
    "in-flight CMS work that fails after fallback is served must not surface as unhandledRejection"
  );
});

test("sitemap omits noindex and noncanonical CMS URLs without restoring filtered taxonomy", async () => {
  const { urls } = await runSitemap({
    articles: [
      { slug: "visible", seo: null },
      { slug: "hidden", seo: { metaRobots: " FOLLOW, NOINDEX " } },
      { slug: "none", seo: { metaRobots: "none" } },
      { slug: "duplicate", seo: { canonicalURL: "/blog/visible" } },
      { slug: "self", seo: { canonicalURL: `${SITE_URL}/blog/self` } },
    ],
    categories: [{ slug: "ai-engineering", seo: { metaRobots: "noindex" } }],
    tags: [{ slug: "llms", seo: { canonicalURL: "/blog/tag/primary" } }],
  });
  assert.deepEqual(articleUrls(urls), [`${SITE_URL}/blog/visible`, `${SITE_URL}/blog/self`]);
  assert.ok(!urls.some(url => url.includes("/blog/category/")));
  assert.ok(!urls.some(url => url.includes("/blog/tag/")));
  const query = requestedUrls.find(url => url.pathname === "/api/articles")!.searchParams;
  assert.equal(query.get("populate[seo][fields][0]"), "metaRobots");
  assert.equal(query.get("populate[seo][fields][1]"), "canonicalURL");
});

test("sitemap keeps URLs whose canonical differs only by a trailing slash", async () => {
  const { urls } = await runSitemap({
    articles: [
      { slug: "absolute-slash", seo: { canonicalURL: `${SITE_URL}/blog/absolute-slash/` } },
      { slug: "relative-slash", seo: { canonicalURL: "/blog/relative-slash/" } },
    ],
  });
  assert.deepEqual(
    articleUrls(urls),
    [`${SITE_URL}/blog/absolute-slash`, `${SITE_URL}/blog/relative-slash`]
  );
});

test("missing CMS dates never turn a sitemap refresh into a content update", async () => {
  process.env.BUILD_TIME = "2026-08-20T12:00:00.000Z";
  try {
    const fixture = {
      articles: [{ slug: "undated", updatedAt: "invalid", publishedAt: null }],
      authors: [{ slug: "undated", updatedAt: null }],
      categories: [{ slug: "undated" }],
      tags: [{ slug: "undated", updatedAt: "" }],
    };
    const { entries } = await runSitemap(fixture);
    for (const entry of entries.filter(entry => entry.url.endsWith("/undated"))) {
      assert.equal(entry.lastModified, undefined, `${entry.url} has no known modification date`);
    }
    const first = (await runSitemap()).entries;
    await new Promise(resolve => setTimeout(resolve, 5));
    const second = (await runSitemap()).entries;
    assert.deepEqual(first, second, "empty-CMS and taxonomy fallback dates must be stable");
  } finally {
    delete process.env.BUILD_TIME;
  }
});

function lastmodOf(entries: Array<{ url: string; lastModified?: string | Date }>, url: string) {
  const entry = entries.find((candidate) => candidate.url === url);
  assert.ok(entry, `${url} must be in the sitemap`);
  return entry.lastModified instanceof Date
    ? entry.lastModified.toISOString()
    : entry.lastModified;
}

test("empty categories and tags are left out of the sitemap (TS-02 / CM-09 / GEO-14)", async () => {
  const { urls } = await runSitemap({
    articles: [
      {
        slug: "post",
        publishedAt: "2026-08-01T10:00:00.000Z",
        category: { slug: "llms-in-production" },
        tags: [{ slug: "llms" }, { slug: "mcp" }],
      },
    ],
    categories: [
      { slug: "robowrite" },
      {
        slug: "ai-engineering",
        children: [{ slug: "llms-in-production" }, { slug: "empty-child" }],
      },
      { slug: "llms-in-production" },
      { slug: "empty-child" },
    ],
    tags: [{ slug: "llms" }, { slug: "mcp" }, { slug: "fastapi" }],
  });

  assert.deepEqual(
    urls.filter((url) => url.includes("/blog/category/")).sort(),
    [
      `${SITE_URL}/blog/category/ai-engineering`,
      `${SITE_URL}/blog/category/llms-in-production`,
    ],
    "a parent is kept when a child has posts; categories with none are dropped"
  );
  assert.deepEqual(
    urls.filter((url) => url.includes("/blog/tag/")).sort(),
    [`${SITE_URL}/blog/tag/llms`, `${SITE_URL}/blog/tag/mcp`]
  );
});

test("a CMS whose terms all have no posts emits no taxonomy URLs instead of the seed list", async () => {
  const { urls } = await runSitemap({
    articles: [{ slug: "untagged", publishedAt: "2026-08-01T10:00:00.000Z" }],
    categories: [{ slug: "robowrite" }],
    tags: [{ slug: "fastapi" }],
  });
  assert.ok(!urls.some((url) => url.includes("/blog/category/")));
  assert.ok(!urls.some((url) => url.includes("/blog/tag/")));
});

test("a partial article walk lists taxonomy terms the fetched rows never mentioned", async () => {
  const { urls } = await runSitemap({
    articles: [
      {
        slug: "page-one",
        publishedAt: "2026-08-01T10:00:00.000Z",
        category: { slug: "kept" },
        tags: [{ slug: "kept-tag" }],
      },
    ],
    articlePageCount: 3,
    failArticlePage: 2,
    categories: [{ slug: "kept" }, { slug: "later-page" }],
    tags: [{ slug: "kept-tag" }, { slug: "later-page-tag" }],
  });

  assert.ok(urls.includes(`${SITE_URL}/blog/category/later-page`));
  assert.ok(urls.includes(`${SITE_URL}/blog/tag/later-page-tag`));
  assert.ok(urls.includes(`${SITE_URL}/blog/page-one`));
});

test("a failed article walk lists the taxonomy unfiltered rather than dropping it", async () => {
  const { urls } = await runSitemap({
    failArticlePage: 1,
    categories: [{ slug: "robowrite" }],
    tags: [{ slug: "fastapi" }],
  });
  assert.ok(urls.includes(`${SITE_URL}/blog/category/robowrite`));
  assert.ok(urls.includes(`${SITE_URL}/blog/tag/fastapi`));
});

test("a taxonomy lastmod is its newest post, not the term row's updatedAt", async () => {
  const { entries } = await runSitemap({
    articles: [
      {
        slug: "older",
        publishedAt: "2026-07-01T10:00:00.000Z",
        updatedAt: "2026-07-01T10:00:00.000Z",
        category: { slug: "child" },
        tags: [{ slug: "llms" }],
      },
      {
        slug: "newer",
        publishedAt: "2026-08-15T10:00:00.000Z",
        updatedAt: "2026-08-15T10:00:00.000Z",
        category: { slug: "child" },
        tags: [{ slug: "llms" }],
      },
    ],
    categories: [
      { slug: "parent", updatedAt: "2026-01-01T00:00:00.000Z", children: [{ slug: "child" }] },
      { slug: "child", updatedAt: "2026-11-01T00:00:00.000Z" },
    ],
    tags: [{ slug: "llms", updatedAt: "2026-11-01T00:00:00.000Z" }],
  });

  assert.equal(lastmodOf(entries, `${SITE_URL}/blog/category/parent`), "2026-08-15T10:00:00.000Z");
  assert.equal(lastmodOf(entries, `${SITE_URL}/blog/category/child`), "2026-08-15T10:00:00.000Z");
  assert.equal(lastmodOf(entries, `${SITE_URL}/blog/tag/llms`), "2026-08-15T10:00:00.000Z");
});

test("article lastmod is dateModified: updatedAt clamped to datePublished (CM-02)", async () => {
  const { entries } = await runSitemap({
    articles: [
      {
        slug: "edited-later",
        publishedDate: "2026-08-30",
        publishedAt: "2026-08-30T14:00:00.000Z",
        updatedAt: "2026-10-02T09:00:00.000Z",
      },
      {
        slug: "republished",
        publishedDate: "2026-02-25",
        publishedAt: "2026-09-10T12:00:00.000Z",
        updatedAt: "2026-09-10T12:00:00.000Z",
      },
      {
        slug: "saved-before-publish-hour",
        publishedDate: "2026-08-30",
        publishedAt: "2026-08-30T10:00:00.000Z",
        updatedAt: "2026-08-30T10:00:00.000Z",
      },
    ],
  });

  assert.equal(
    lastmodOf(entries, `${SITE_URL}/blog/edited-later`),
    "2026-10-02T09:00:00.000Z",
    "a later edit moves lastmod, the same dateModified the page emits"
  );
  assert.equal(
    lastmodOf(entries, `${SITE_URL}/blog/republished`),
    "2026-09-10T12:00:00.000Z",
    "lastmod follows updatedAt; the editorial publish date is unchanged"
  );
  assert.equal(
    lastmodOf(entries, `${SITE_URL}/blog/saved-before-publish-hour`),
    "2026-08-30T13:00:00.000Z",
    "an updatedAt before 09:00 New York on the publish day is clamped up to datePublished"
  );
  assert.equal(
    lastmodOf(entries, `${SITE_URL}/blog`),
    "2026-10-02T09:00:00.000Z",
    "/blog tracks the newest article lastmod"
  );
});

test("a future-dated post's lastmod is clamped up to its datePublished, never before it", async () => {
  const { entries } = await runSitemap({
    articles: [
      {
        slug: "future-dated",
        publishedDate: "2099-01-01",
        publishedAt: "2026-08-01T10:00:00.000Z",
        updatedAt: "2026-08-02T10:00:00.000Z",
      },
    ],
  });

  assert.equal(lastmodOf(entries, `${SITE_URL}/blog/future-dated`), "2099-01-01T14:00:00.000Z");
});

test("sitemap lastmod is never earlier than the JSON-LD datePublished for the same article", async () => {
  const fixtures = [
    {
      // Saved at 10:00Z, before the 09:00 New York (13:00Z) publish instant.
      slug: "same-day-early-save",
      publishedDate: "2026-08-30",
      publishedAt: "2026-08-30T10:00:00.000Z",
      updatedAt: "2026-08-30T10:00:00.000Z",
    },
    {
      // The live February post: no publishedDate, and Strapi stamped
      // publishedAt a few ms after updatedAt.
      slug: "undated-february",
      publishedDate: null,
      publishedAt: "2026-02-25T14:55:26.603Z",
      updatedAt: "2026-02-25T14:55:26.569Z",
    },
    {
      slug: "edited-later",
      publishedDate: "2026-01-15",
      publishedAt: "2026-01-15T16:00:00.000Z",
      updatedAt: "2026-03-01T08:00:00.000Z",
    },
  ];
  const { entries } = await runSitemap({ articles: fixtures });

  for (const article of fixtures) {
    const { datePublished, dateModified } = resolveArticleDates(article);
    const jsonLd = buildBlogPostingJsonLd({
      pathname: `/blog/${article.slug}`,
      headline: article.slug,
      description: article.slug,
      datePublished,
      dateModified,
    });
    const lastmod = lastmodOf(entries, `${SITE_URL}/blog/${article.slug}`);
    assert.ok(lastmod, `${article.slug} is in the sitemap`);
    assert.ok(
      Date.parse(lastmod) >= Date.parse(String(jsonLd.datePublished)),
      `${article.slug}: lastmod ${lastmod} precedes datePublished ${String(jsonLd.datePublished)}`
    );
    assert.equal(
      Date.parse(lastmod),
      Date.parse(String(jsonLd.dateModified)),
      `${article.slug}: sitemap lastmod and JSON-LD dateModified are the same instant`
    );
  }
});

// ── Content model v2 (CM-02 / CM-11) ─────────────────────────────────────

test("a post with the noindex box ticked is left out of the sitemap", async () => {
  const { urls } = await runSitemap({
    articles: [
      { slug: "visible", noindex: false },
      { slug: "unset", noindex: null },
      { slug: "ticked", noindex: true },
      { slug: "ticked-with-index-robots", noindex: true, seo: { metaRobots: "index, follow" } },
    ],
  });
  assert.deepEqual(articleUrls(urls), [`${SITE_URL}/blog/visible`, `${SITE_URL}/blog/unset`]);
});

test("contentUpdatedAt is the article lastmod when the CMS has it", async () => {
  const { entries } = await runSitemap({
    articles: [
      {
        slug: "refreshed",
        publishedDate: "2026-08-30",
        publishedAt: "2026-08-30T14:00:00.000Z",
        updatedAt: "2026-10-20T09:00:00.000Z",
        contentUpdatedAt: "2026-09-15T12:00:00.000Z",
      },
    ],
  });
  assert.equal(
    lastmodOf(entries, `${SITE_URL}/blog/refreshed`),
    "2026-09-15T12:00:00.000Z",
    "a later system save (typo fix) does not move lastmod past the editorial update"
  );
});

test("a CMS without the v2 fields still lists every article: the query retries without them", async () => {
  const { urls } = await runSitemap({
    rejectContentModelV2: true,
    articles: [{ slug: "old-model", updatedAt: "2026-02-02T00:00:00.000Z" }],
  });
  assert.deepEqual(articleUrls(urls), [`${SITE_URL}/blog/old-model`]);

  const articleRequests = requestedUrls.filter((url) => url.pathname === "/api/articles");
  assert.equal(articleRequests.length, 2, "one rejected request, one retry");
  assert.ok(requestsContentModelV2(articleRequests[0]), "the first request asks for the v2 fields");
  assert.equal(requestsContentModelV2(articleRequests[1]), undefined, "the retry drops them");
  assert.equal(articleRequests[1].searchParams.get("fields[0]"), "slug", "the retry keeps the old fields");
});

// Owner decision on #152: a regeneration during a CMS outage serves the
// fallback as a normal 200 (ISR caches it until Strapi recovers). Failing the
// regeneration instead turned into 500s after a publish. These pin the route's
// side of that: complete data reaches the XML, and a stalled CMS still returns
// a valid sitemap rather than an error.

test("the route serves the complete sitemap when the CMS is healthy", async () => {
  scenario = {
    ...emptyScenario(),
    articles: [{ slug: "tagged-post", publishedAt: "2026-02-01T00:00:00.000Z", category: { slug: "cms-cat" } }],
    categories: [{ slug: "cms-cat", updatedAt: "2026-02-01T00:00:00.000Z" }],
  };
  const response = await GET();
  assert.equal(response.status, 200);
  assert.match(await response.text(), new RegExp(`<loc>${SITE_URL}/blog/tagged-post</loc>`));
});

test("a stalled CMS still gets a 200 fallback sitemap from the route, not an error", async (t) => {
  scenario = emptyScenario();
  stallCms = true;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => {
    stallCms = false;
    for (const reject of stalledRejects.splice(0)) {
      reject(new Error("stalled CMS test cleanup"));
    }
  });

  const pending = GET();
  t.mock.timers.tick(SITEMAP_DEADLINE_MS);
  const response = await pending;
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, new RegExp(`<loc>${SITE_URL}/blog/category/ai-engineering</loc>`));
  assert.doesNotMatch(body, new RegExp(`<loc>${SITE_URL}/blog/tagged-post</loc>`));
});
