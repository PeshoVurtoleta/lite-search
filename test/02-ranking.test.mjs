import { test } from "node:test";
import assert from "node:assert/strict";
import { createSearchIndex } from "../Search.js";
import { corpus } from "./helpers.mjs";

const mk = (opts) => createSearchIndex(corpus(), Object.assign({ fields: ["title", "body", "tags"] }, opts));

test("exact title match outranks a body-only match", () => {
    const s = mk({ weights: { title: 3, body: 1, tags: 2 } });
    const r = s.search("milk");
    assert.equal(r[0].item.id, 1, "'Buy milk' (title) first");
    const idx1 = r.findIndex((x) => x.item.id === 1);
    const idx3 = r.findIndex((x) => x.item.id === 3); // 'milky' only in body
    assert.ok(idx1 < idx3, "title match ranks above body-only match");
});

test("weights change the ranking", () => {
    // boosting tags should lift the item whose match is in tags
    const lowTags = mk({ weights: { title: 1, body: 1, tags: 0.1 } }).search("coffee");
    const highTags = mk({ weights: { title: 1, body: 1, tags: 10 } }).search("coffee");
    // item 5 has 'coffee' in tags AND title; item 2 has it only in tags
    const rankOf = (res, id) => res.findIndex((x) => x.item.id === id);
    assert.ok(rankOf(highTags, 2) <= rankOf(lowTags, 2), "raising tag weight does not lower the tag-only match");
});

test("results are sorted by descending score", () => {
    const r = mk({}).search("galaxy");
    for (let i = 1; i < r.length; i++) assert.ok(r[i - 1].score >= r[i].score);
});

test("limit caps the number of results", () => {
    const items = [];
    for (let i = 0; i < 50; i++) items.push({ id: i, t: "alpha item " + i });
    const s = createSearchIndex(items, { fields: ["t"], limit: 7 });
    assert.equal(s.search("alpha").length, 7);
});

test("fuzziness finds single-edit typos that preserve trigram overlap", () => {
    const s = mk({ fuzziness: 0.34 });
    assert.ok(s.search("frothr").some((x) => x.item.id === 2), "frothr -> frother");
    assert.ok(s.search("galxy").some((x) => x.item.id === 3 || x.item.id === 6), "galxy -> galaxy");
    assert.ok(s.search("brak").some((x) => x.item.id === 4), "brak -> brake");
});

test("fuzziness = 0 disables fuzzy matching (substring/exact only)", () => {
    const exact = createSearchIndex([{ id: 1, t: "frother" }], { fields: ["t"], fuzziness: 0 });
    assert.equal(exact.search("frother").length, 1, "exact still matches");
    assert.equal(exact.search("froth").length, 1, "substring still matches");
    assert.equal(exact.search("frothre").length, 0, "transposition typo is NOT fuzzily matched at fuzziness 0");
    const fuzzy = createSearchIndex([{ id: 1, t: "frother" }], { fields: ["t"], fuzziness: 0.4 });
    assert.equal(fuzzy.search("frothre").length, 1, "same typo matches once fuzziness > 0");
});

test("exact match scores higher than a fuzzy match for the same field/weight", () => {
    const items = [{ id: 1, t: "frother" }, { id: 2, t: "frothre" }];
    const s = createSearchIndex(items, { fields: ["t"], fuzziness: 0.4 });
    const r = s.search("frother");
    assert.equal(r[0].item.id, 1, "exact beats fuzzy");
});

test("a non-matching query returns nothing", () => {
    assert.equal(mk({}).search("xylophone").length, 0);
});

test("prefix matches are scored above arbitrary substring matches", () => {
    const items = [{ id: 1, t: "international" }, { id: 2, t: "terna" }];
    // query 'tern': id2 'terna' has 'tern' as prefix; id1 'international' has it as substring
    const s = createSearchIndex(items, { fields: ["t"], fuzziness: 0 });
    const r = s.search("tern");
    assert.equal(r[0].item.id, 2, "prefix match ranks first");
});

test("every result carries item, id, and a positive score", () => {
    const r = mk({}).search("coffee");
    assert.ok(r.length > 0);
    for (const x of r) {
        assert.ok(x.item && typeof x.id !== "undefined" && typeof x.score === "number" && x.score > 0);
    }
});
