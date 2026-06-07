// Edge cases and the dispose contract. Patterns adopted from how mature
// search libraries (fuse.js, minisearch, lunr) test lifecycle and adversarial
// inputs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createSearchIndex, SearchError, STOP_WORDS_EN } from "../Search.js";
import { store } from "@zakkster/lite-store";
import { signal, effect } from "@zakkster/lite-signal";
import { corpus } from "./helpers.mjs";

/* ── dispose contract ─────────────────────────────────────────────────────── */

test("dispose() is idempotent", () => {
    const s = createSearchIndex([{ id: 1, t: "hi" }], { fields: ["t"] });
    s.dispose();
    s.dispose();   // no throw
    assert.equal(s.size, 0);
});

test("search() after dispose() returns [] (does NOT rebuild the index)", () => {
    const items = store([{ id: 1, t: "hello world" }, { id: 2, t: "goodbye" }]);
    const s = createSearchIndex(items, { fields: ["t"] });
    assert.equal(s.search("hello").length, 1);
    s.dispose();
    const r = s.search("hello");
    assert.deepEqual(r, []);
    assert.equal(s.size, 0, "index must NOT repopulate from a search call after dispose");
    assert.equal(s.stats().grams, 0);
});

test("sync() after dispose() returns false and does not reconcile", () => {
    const items = store([{ id: 1, t: "hello" }]);
    const s = createSearchIndex(items, { fields: ["t"] });
    s.dispose();
    assert.equal(s.sync(), false);
    assert.equal(s.size, 0);
});

test("query(string) after dispose() returns []", () => {
    const items = store([{ id: 1, t: "hello" }]);
    const s = createSearchIndex(items, { fields: ["t"] });
    s.dispose();
    assert.deepEqual(s.query("hello"), []);
});

test("query(signal) after dispose() returns a stable accessor that yields []", () => {
    const items = store([{ id: 1, t: "hello" }]);
    const s = createSearchIndex(items, { fields: ["t"] });
    s.dispose();
    const q = signal("hello");
    const results = s.query(q);
    assert.equal(typeof results, "function");
    assert.deepEqual(results(), []);
    q.set("goodbye");
    assert.deepEqual(results(), []);
});

/* ── adversarial queries ──────────────────────────────────────────────────── */

test("empty query returns []", () => {
    const s = createSearchIndex(corpus(), { fields: ["title", "body"] });
    assert.deepEqual(s.search(""), []);
});

test("whitespace-only query returns []", () => {
    const s = createSearchIndex(corpus(), { fields: ["title", "body"] });
    assert.deepEqual(s.search("   \t\n"), []);
});

test("punctuation-only query returns []", () => {
    const s = createSearchIndex(corpus(), { fields: ["title", "body"] });
    assert.deepEqual(s.search("!@#$%^&*()"), []);
});

test("null / undefined query returns [] without throwing", () => {
    const s = createSearchIndex(corpus(), { fields: ["title", "body"] });
    assert.deepEqual(s.search(null), []);
    assert.deepEqual(s.search(undefined), []);
});

test("very long query does not crash (Levenshtein buffer grows)", () => {
    const items = [{ id: 1, t: "abcdefghij" }];
    const s = createSearchIndex(items, { fields: ["t"], fuzziness: 0.5 });
    // a long random query: should run without error, return whatever matches (likely nothing)
    const long = "x".repeat(2000);
    assert.doesNotThrow(() => s.search(long));
});

/* ── result shape and liveness ────────────────────────────────────────────── */

test("result.item is the LIVE object reference (mutation visible after sync)", () => {
    const items = store([{ id: 1, title: "Hello", body: "" }]);
    const s = createSearchIndex(items, { fields: ["title"] });
    const r = s.search("hello");
    assert.equal(r.length, 1);
    r[0].item.body = "world";   // mutate through the result reference
    assert.equal(items[0].body, "world", "result.item is the same object as the store entry");
});

test("size and grams shrink back to zero when every item is removed", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title", "body"] });
    assert.ok(s.size > 0);
    assert.ok(s.stats().grams > 0);
    while (items.length > 0) items.pop();
    assert.equal(s.size, 0);
    assert.equal(s.stats().grams, 0, "no grams left when no items left");
});

/* ── identify edge cases ──────────────────────────────────────────────────── */

test("custom identify returning 0 is accepted (falsy but valid)", () => {
    // The implementation rejects only null/undefined ids, so 0 and "" are valid.
    const items = [{ key: 0, t: "alpha" }, { key: 1, t: "bravo" }];
    const s = createSearchIndex(items, { fields: ["t"], identify: (x) => x.key });
    const r = s.search("alpha");
    assert.equal(r.length, 1);
    assert.equal(r[0].id, 0);
});

test("custom identify returning '' is accepted (falsy but valid)", () => {
    const items = [{ key: "", t: "alpha" }, { key: "b", t: "bravo" }];
    const s = createSearchIndex(items, { fields: ["t"], identify: (x) => x.key });
    assert.equal(s.search("alpha")[0].id, "");
});

test("identify returning null throws SearchError('misconfigured')", () => {
    const items = [{ t: "alpha" }];
    const s = createSearchIndex([], { fields: ["t"], identify: () => null });
    // First access triggers idOf via reconcile through search
    assert.throws(() => createSearchIndex(items, { fields: ["t"], identify: () => null }).search("alpha"),
        (e) => e instanceof SearchError && e.code === "misconfigured");
    s.dispose();
});

test("primitive items without identify throw SearchError('misconfigured')", () => {
    assert.throws(() => createSearchIndex(["hello", "world"], { fields: ["t"] }).search("hello"),
        (e) => e instanceof SearchError && e.code === "misconfigured");
});

/* ── multiple reactive queries on the same index ──────────────────────────── */

test("two reactive queries on the same index update independently on add/remove", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title"] });
    const qA = signal("milk"), qB = signal("bike");
    const rA = s.query(qA), rB = s.query(qB);
    let curA = null, curB = null;
    effect(() => { curA = rA(); });
    effect(() => { curB = rB(); });
    assert.ok(curA.some((x) => x.item.id === 1));
    assert.ok(curB.some((x) => x.item.id === 4));
    items.push({ id: 99, title: "Buy milk and ride a bike" });
    assert.ok(curA.some((x) => x.item.id === 99));
    assert.ok(curB.some((x) => x.item.id === 99));
});

/* ── input/option handling ────────────────────────────────────────────────── */

test("not_array: createSearchIndex rejects non-array, non-array-like inputs", () => {
    assert.throws(() => createSearchIndex(null, { fields: ["t"] }),
        (e) => e instanceof SearchError && e.code === "not_array");
    assert.throws(() => createSearchIndex(undefined, { fields: ["t"] }),
        (e) => e.code === "not_array");
    assert.throws(() => createSearchIndex({}, { fields: ["t"] }),
        (e) => e.code === "not_array");
    // a 'string' has .length but the result is whatever it indexes; we still
    // accept array-likes per the documented contract. so this is NOT a throw.
    assert.doesNotThrow(() => createSearchIndex("abc", { fields: ["t"], identify: () => 1 }));
});

test("misconfigured: empty or missing fields array throws", () => {
    assert.throws(() => createSearchIndex([], {}), (e) => e.code === "misconfigured");
    assert.throws(() => createSearchIndex([], { fields: [] }), (e) => e.code === "misconfigured");
    assert.throws(() => createSearchIndex([], { fields: "title" }), (e) => e.code === "misconfigured");
});

test("the fields array is defensively copied (caller mutation does not affect the index)", () => {
    const fields = ["title"];
    const items = store([{ id: 1, title: "hello", body: "world" }]);
    const s = createSearchIndex(items, { fields });
    fields.push("body");   // try to "add" body to indexed fields after the fact
    // body was never indexed, so its grams aren't in the index
    assert.equal(s.search("world").length, 0, "post-hoc mutation of the fields array must not affect indexing");
});

test("strengthened: raising tag weight strictly raises the tag-only match's score", () => {
    // Replaces the inequality-only assertion in 02-ranking with a strict score comparison.
    const c = corpus();
    const low = createSearchIndex(c, { fields: ["title", "body", "tags"], weights: { title: 1, body: 1, tags: 0.1 } }).search("coffee");
    const high = createSearchIndex(c, { fields: ["title", "body", "tags"], weights: { title: 1, body: 1, tags: 10 } }).search("coffee");
    // item 2 is the tag-only match
    const sLow = low.find((x) => x.item.id === 2);
    const sHigh = high.find((x) => x.item.id === 2);
    assert.ok(sLow && sHigh, "item 2 found in both result sets");
    assert.ok(sHigh.score > sLow.score, `tag weight 10 (${sHigh.score}) must strictly exceed tag weight 0.1 (${sLow.score})`);
});

/* ── stop-words extras ────────────────────────────────────────────────────── */

test("STOP_WORDS_EN is a non-empty frozen-style set; not mutated by the index", () => {
    const before = STOP_WORDS_EN.size;
    createSearchIndex([{ id: 1, t: "the quick fox" }], { fields: ["t"], stopWords: STOP_WORDS_EN }).search("the");
    assert.equal(STOP_WORDS_EN.size, before, "library must not mutate the shared stop-word set");
});

test("custom stopWords passed as an Array works (Iterable contract)", () => {
    const s = createSearchIndex([{ id: 1, t: "foo bar baz" }], { fields: ["t"], stopWords: ["bar", "baz"] });
    assert.equal(s.search("bar").length, 0);
    assert.equal(s.search("baz").length, 0);
    assert.equal(s.search("foo").length, 1);
});
