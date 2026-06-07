// Zero-GC hot-path contract.
//
// The per-candidate scoring path (the inner loop of runQuery) must allocate
// nothing in steady state: Levenshtein reuses two Int32Array rows + a candidate
// Map, and the stop-word filter is hoisted (one arrow per index, not per query).
//
// Run with: node --expose-gc <this file>. Without --expose-gc the test skips
// gracefully so the regular `npm test` invocation doesn't fail in standard CI.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createSearchIndex } from "../Search.js";
import { store } from "@zakkster/lite-store";

const hasGc = typeof global !== "undefined" && typeof global.gc === "function";

// Build a small, deterministic corpus with enough trigram overlap that a typo
// query finds a real candidate set (i.e. Levenshtein actually runs).
function makeCorpus(n) {
    const out = [];
    const seed = ["frother", "kitten", "galaxy", "manual", "coffee", "milk", "broom", "letter"];
    for (let i = 0; i < n; i++) {
        out.push({
            id: i,
            title: seed[i % seed.length] + " " + seed[(i + 3) % seed.length],
            body:  seed[(i + 1) % seed.length] + " review for " + seed[(i + 2) % seed.length],
            tags:  [seed[(i + 4) % seed.length], seed[(i + 5) % seed.length]],
        });
    }
    return out;
}

test("zero-GC: steady-state fuzzy query retains <= 100 bytes/query", { skip: !hasGc && "run with --expose-gc to enable" }, () => {
    const items = store(makeCorpus(300));
    const s = createSearchIndex(items, { fields: ["title", "body", "tags"], fuzziness: 0.4, limit: 20 });
    const q = "frothr";   // one-edit typo of "frother" -> exercises Levenshtein
    assert.ok(s.search(q).length > 0, "query must actually match candidates, else this test is vacuous");

    // Warm V8: let JIT optimize, populate inline caches, settle the heap.
    for (let i = 0; i < 5_000; i++) s.search(q);

    global.gc(); global.gc();
    const before = process.memoryUsage().heapUsed;
    const ITERS = 20_000;
    for (let i = 0; i < ITERS; i++) s.search(q);
    global.gc(); global.gc();
    const after = process.memoryUsage().heapUsed;

    const perQuery = (after - before) / ITERS;
    // 100 B/query is generous headroom; the actual number on V8 hovers near zero
    // (negative deltas are common when the GC reclaims background allocations).
    assert.ok(perQuery < 100, `expected < 100 B/query retained; got ${perQuery.toFixed(2)} B/query`);
    s.dispose();
});

test("zero-GC: an EMPTY-candidate query (no trigram overlap) is also steady-state", { skip: !hasGc && "run with --expose-gc to enable" }, () => {
    // No-match queries should be especially cheap: skip the scoring loop entirely.
    const items = store(makeCorpus(300));
    const s = createSearchIndex(items, { fields: ["title", "body", "tags"], fuzziness: 0.3 });
    const q = "qqqxqq";    // shares no trigrams with the corpus
    assert.equal(s.search(q).length, 0);

    for (let i = 0; i < 2_000; i++) s.search(q);
    global.gc(); global.gc();
    const before = process.memoryUsage().heapUsed;
    const ITERS = 50_000;
    for (let i = 0; i < ITERS; i++) s.search(q);
    global.gc(); global.gc();
    const after = process.memoryUsage().heapUsed;
    const perQuery = (after - before) / ITERS;
    assert.ok(perQuery < 100, `no-candidate path: expected < 100 B/query retained; got ${perQuery.toFixed(2)} B/query`);
    s.dispose();
});

test("zero-GC: incremental sync() with NO actual change is allocation-bounded", { skip: !hasGc && "run with --expose-gc to enable" }, () => {
    // A no-op reconcile is just an O(N) reference scan with no mutation work.
    const items = store(makeCorpus(500));
    const s = createSearchIndex(items, { fields: ["title", "body", "tags"] });
    for (let i = 0; i < 1_000; i++) s.sync();
    global.gc(); global.gc();
    const before = process.memoryUsage().heapUsed;
    const ITERS = 5_000;
    for (let i = 0; i < ITERS; i++) s.sync();
    global.gc(); global.gc();
    const after = process.memoryUsage().heapUsed;
    const perSync = (after - before) / ITERS;
    assert.ok(perSync < 200, `no-op sync: expected < 200 B/op; got ${perSync.toFixed(2)} B/op`);
    s.dispose();
});
