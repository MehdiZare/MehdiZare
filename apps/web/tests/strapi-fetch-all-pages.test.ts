import test from "node:test";
import assert from "node:assert/strict";

process.env.DISABLE_STRAPI_CMS = "false";
process.env.STRAPI_URL = "http://localhost:1337";

const { fetchAllPages, fetchAllPagesResult, STRAPI_MAX_PAGES, STRAPI_TIMEOUT_MS } = await import(
  "../src/lib/strapi.ts"
);

test("fetchAllPages stops when Strapi reports no further pages", async () => {
  const pages: number[] = [];
  const items = await fetchAllPages(
    async (params) => {
      const page = params.pagination?.page ?? 0;
      pages.push(page);
      return {
        data: [{ id: page }],
        meta: { pagination: { page, pageSize: 100, pageCount: 2, total: 2 } },
      };
    },
    "articles"
  );

  assert.deepEqual(pages, [1, 2]);
  assert.deepEqual(items, [{ id: 1 }, { id: 2 }]);
});

test("fetchAllPages stops at STRAPI_MAX_PAGES and warns instead of walking pageCount", async (t) => {
  const pages: number[] = [];
  const warnings: string[] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => {
    warnings.push(String(args[0] ?? ""));
  });

  const items = await fetchAllPages(
    async (params) => {
      const page = params.pagination?.page ?? 0;
      pages.push(page);
      return {
        data: [{ id: page }],
        meta: { pagination: { page, pageSize: 100, pageCount: 99, total: 9900 } },
      };
    },
    "articles"
  );

  assert.equal(pages.length, STRAPI_MAX_PAGES);
  assert.equal(items.length, STRAPI_MAX_PAGES);
  assert.match(
    warnings.join("\n"),
    /\[strapi\] articles: stopped after 20 pages/,
    "truncation must be logged, not silent"
  );
});

test("fetchAllPages forces withCount so pageCount is requested", async () => {
  let withCount: boolean | undefined;
  await fetchAllPages(
    async (params) => {
      withCount = params.pagination?.withCount;
      return {
        data: [],
        meta: { pagination: { page: 1, pageSize: 100, pageCount: 1, total: 0 } },
      };
    },
    "tags",
    { sort: "name:asc" }
  );

  assert.equal(withCount, true);
});

test("fetchAllPages returns earlier pages when a later page fails", async (t) => {
  const warnings: string[] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => {
    warnings.push(String(args[0] ?? ""));
  });

  const items = await fetchAllPages(
    async (params) => {
      const page = params.pagination?.page ?? 0;
      if (page >= 2) {
        throw new Error("page 2 timed out");
      }
      return {
        data: [{ id: page, slug: "page-one" }],
        meta: { pagination: { page, pageSize: 100, pageCount: 3, total: 3 } },
      };
    },
    "articles"
  );

  assert.deepEqual(items, [{ id: 1, slug: "page-one" }]);
  assert.match(warnings.join("\n"), /page 2 failed after 1 row\(s\); returning partial results/);
});

test("fetchAllPages walks on while time remains instead of reserving a full timeout", async () => {
  const pages: number[] = [];
  const items = await fetchAllPages(
    async (params) => {
      const page = params.pagination?.page ?? 0;
      pages.push(page);
      return {
        data: [{ id: page }],
        meta: { pagination: { page, pageSize: 100, pageCount: 3, total: 3 } },
      };
    },
    "articles",
    {},
    { deadlineMs: Date.now() + STRAPI_TIMEOUT_MS - 1 }
  );

  assert.deepEqual(
    pages,
    [1, 2, 3],
    "the old reservation stopped after page 1 even though ~15 s was left"
  );
  assert.deepEqual(items, [{ id: 1 }, { id: 2 }, { id: 3 }]);
});

/**
 * Mirrors fetch's abort contract: rejects with the signal's reason the moment
 * the signal aborts. Falls back with a plain Error if cancellation never
 * arrives, so a regression fails loudly instead of hanging the test.
 */
function delayUntilAborted(signal: AbortSignal | undefined, delayMs: number): Promise<never> {
  return new Promise((_, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(
      () => reject(new Error(`mock fetch neither resolved nor aborted within ${delayMs}ms`)),
      delayMs
    );
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true }
    );
  });
}

test("a page-1 request cancelled by its remaining budget rejects instead of resolving", async (t) => {
  const pages: number[] = [];
  const signals: AbortSignal[] = [];
  const warnings: string[] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => {
    warnings.push(String(args[0] ?? ""));
  });

  await assert.rejects(
    () =>
      fetchAllPages(
        async (params) => {
          const page = params.pagination?.page ?? 0;
          pages.push(page);
          signals.push(params.signal as AbortSignal);
          await delayUntilAborted(params.signal, 150);
          return {
            data: [{ id: page }],
            meta: { pagination: { page, pageSize: 100, pageCount: 5, total: 5 } },
          };
        },
        "articles",
        {},
        { deadlineMs: Date.now() + 50 }
      ),
    (error: unknown) => (error as { name?: string })?.name === "TimeoutError",
    "the page-1 request must be cancelled by its remaining budget, not left to run"
  );

  assert.deepEqual(pages, [1], "page 2 must not start once the deadline has passed");
  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, true);
  assert.doesNotMatch(
    warnings.join("\n"),
    /stopping pagination to honor caller deadline/,
    "a page-1 cancellation has no rows to keep, so the walk rejects instead of warning"
  );
});

test("a deadline expiring mid-walk keeps collected rows and reports an incomplete walk", async (t) => {
  const pages: number[] = [];
  const warnings: string[] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => {
    warnings.push(String(args[0] ?? ""));
  });

  const result = await fetchAllPagesResult(
    async (params) => {
      const page = params.pagination?.page ?? 0;
      pages.push(page);
      if (page === 1) {
        return {
          data: [{ id: page }],
          meta: { pagination: { page, pageSize: 100, pageCount: 5, total: 5 } },
        };
      }
      await delayUntilAborted(params.signal, 150);
      return {
        data: [{ id: page }],
        meta: { pagination: { page, pageSize: 100, pageCount: 5, total: 5 } },
      };
    },
    "articles",
    {},
    { deadlineMs: Date.now() + 50 }
  );

  assert.deepEqual(pages, [1, 2], "page 2 starts while time remains, then is cancelled mid-flight");
  assert.deepEqual(result.items, [{ id: 1 }], "rows from finished pages are kept");
  assert.equal(result.complete, false);
  assert.match(
    warnings.join("\n"),
    /page 2 failed after 1 row\(s\); returning partial results/
  );
});

test("a caller-supplied signal still cancels the in-flight page despite the deadline signal", async (t) => {
  const warnings: string[] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => {
    warnings.push(String(args[0] ?? ""));
  });
  const controller = new AbortController();
  const pageSignals: AbortSignal[] = [];

  const result = await fetchAllPagesResult(
    async (params) => {
      const page = params.pagination?.page ?? 0;
      pageSignals.push(params.signal as AbortSignal);
      if (page === 1) {
        return {
          data: [{ id: page }],
          meta: { pagination: { page, pageSize: 100, pageCount: 3, total: 3 } },
        };
      }
      controller.abort();
      await delayUntilAborted(params.signal, 150);
      return {
        data: [{ id: page }],
        meta: { pagination: { page, pageSize: 100, pageCount: 3, total: 3 } },
      };
    },
    "articles",
    { signal: controller.signal },
    { deadlineMs: Date.now() + STRAPI_TIMEOUT_MS }
  );

  assert.equal(pageSignals.length, 2);
  assert.equal(
    pageSignals[1]?.aborted,
    true,
    "caller cancellation must reach the composed signal, not be overwritten by the deadline"
  );
  assert.deepEqual(result.items, [{ id: 1 }]);
  assert.equal(result.complete, false);
  assert.match(warnings.join("\n"), /page 2 failed after 1 row\(s\); returning partial results/);
});

test("fetchAllPagesResult marks a finished walk complete and a stopped walk incomplete", async () => {
  const finished = await fetchAllPagesResult(
    async (params) => {
      const page = params.pagination?.page ?? 1;
      return {
        data: [{ id: page }],
        meta: { pagination: { page, pageSize: 100, pageCount: 1, total: 1 } },
      };
    },
    "articles"
  );
  assert.equal(finished.complete, true);

  const capped = await fetchAllPagesResult(
    async (params) => {
      const page = params.pagination?.page ?? 1;
      return {
        data: [{ id: page }],
        meta: { pagination: { page, pageSize: 100, pageCount: 99, total: 99 } },
      };
    },
    "articles"
  );
  assert.equal(capped.complete, false);
  assert.equal(capped.items.length, STRAPI_MAX_PAGES);

  const partial = await fetchAllPagesResult(async (params) => {
    const page = params.pagination?.page ?? 1;
    if (page >= 2) throw new Error("page 2 timed out");
    return {
      data: [{ id: page }],
      meta: { pagination: { page, pageSize: 100, pageCount: 3, total: 3 } },
    };
  }, "articles");
  assert.equal(partial.complete, false);
  assert.deepEqual(partial.items, [{ id: 1 }]);
});

test("fetchAllPages rejects non-array collection data", async () => {
  await assert.rejects(
    () =>
      fetchAllPages(
        async () =>
          ({
            data: null,
            meta: { pagination: { page: 1, pageSize: 100, pageCount: 1, total: 0 } },
          }) as never,
        "articles"
      ),
    /expected collection data to be an array/
  );
});
