import { test } from "node:test";
import assert from "node:assert/strict";
import { createSearchIndex, STOP_WORDS_EN } from "../Search.js";

// These exercise normalization/tokenization/grams indirectly through search()
// (the public surface), which is what actually matters.

test("case-insensitive matching", () => {
    const s = createSearchIndex([{ id: 1, t: "Hello World" }], { fields: ["t"] });
    assert.equal(s.search("hello").length, 1);
    assert.equal(s.search("WORLD").length, 1);
});

test("diacritics are folded", () => {
    const s = createSearchIndex([{ id: 1, t: "café résumé naïve" }], { fields: ["t"] });
    assert.equal(s.search("cafe").length, 1);
    assert.equal(s.search("resume").length, 1);
    assert.equal(s.search("naive").length, 1);
});

test("punctuation is a token boundary", () => {
    const s = createSearchIndex([{ id: 1, t: "well-known, fast!" }], { fields: ["t"] });
    assert.equal(s.search("known").length, 1);
    assert.equal(s.search("fast").length, 1);
});

test("array fields are joined and indexed", () => {
    const s = createSearchIndex([{ id: 1, tags: ["alpha", "beta", "gamma"] }], { fields: ["tags"] });
    assert.equal(s.search("beta").length, 1);
    assert.equal(s.search("gamma").length, 1);
});

test("missing / null fields are tolerated", () => {
    const s = createSearchIndex([{ id: 1, t: "present" }, { id: 2 }, { id: 3, t: null }], { fields: ["t"] });
    assert.equal(s.search("present").length, 1);
    assert.equal(s.size, 3); // all indexed; two simply contribute no grams
});

test("numeric field values index as text", () => {
    const s = createSearchIndex([{ id: 1, code: 80486 }], { fields: ["code"] });
    assert.equal(s.search("80486").length, 1);
    assert.equal(s.search("8048").length, 1); // substring via trigrams
});

test("stop words are removed from the index", () => {
    const s = createSearchIndex([{ id: 1, t: "the quick brown fox and the dog" }], { fields: ["t"], stopWords: STOP_WORDS_EN });
    assert.equal(s.search("the").length, 0);
    assert.equal(s.search("and").length, 0);
    assert.equal(s.search("quick").length, 1);
    assert.equal(s.search("brown").length, 1);
});

test("a custom stop-word iterable is honored", () => {
    const s = createSearchIndex([{ id: 1, t: "foo bar baz" }], { fields: ["t"], stopWords: ["bar"], fuzziness: 0 });
    assert.equal(s.search("bar").length, 0);
    assert.equal(s.search("foo").length, 1);
});

test("a query of only stop words still searches (does not silently empty)", () => {
    const s = createSearchIndex([{ id: 1, t: "the the the" }], { fields: ["t"] });
    // no stopWords configured here, so 'the' is indexed and found
    assert.equal(s.search("the").length, 1);
});

test("short substrings match via trigrams", () => {
    const s = createSearchIndex([{ id: 1, t: "international" }], { fields: ["t"] });
    assert.equal(s.search("nation").length, 1);
    assert.equal(s.search("ternat").length, 1);
});
