import { test } from "node:test";
import assert from "node:assert/strict";
import { createSearchIndex } from "../Search.js";
import { store, unwrap } from "@zakkster/lite-store";
import { corpus } from "./helpers.mjs";

test("adding an item (length change) indexes it automatically", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title", "body"] });
    assert.equal(s.search("kayak").length, 0);
    items.push({ id: 99, title: "Buy a kayak", body: "inflatable kayak" });
    assert.ok(s.search("kayak").some((x) => x.item.id === 99));
    assert.equal(s.size, 7);
});

test("removing an item (length change) drops it automatically", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title", "body"] });
    assert.ok(s.search("bike").some((x) => x.item.id === 4));
    const i = items.findIndex((x) => x.id === 4);
    items.splice(i, 1);
    assert.ok(!s.search("bike").some((x) => x.item.id === 4));
    assert.equal(s.size, 5);
});

test("in-place field edit is picked up after sync()", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title", "body"] });
    assert.equal(s.search("trombone").length, 0);
    items[0].title = "Play the trombone";   // in-place edit, length unchanged
    s.sync();
    assert.ok(s.search("trombone").some((x) => x.item.id === 1), "sync() reconciled the in-place edit");
});

test("search() reconciles, so a one-shot search sees in-place edits without explicit sync()", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title"] });
    items[0].title = "Quichotic windmill";
    assert.ok(s.search("windmill").length === 1, "search() runs reconcile first");
});

test("editing a field removes its old grams (refcounted across fields)", () => {
    const items = store([{ id: 1, title: "alpha unique-ztoken", body: "beta" }]);
    const s = createSearchIndex(items, { fields: ["title", "body"] });
    assert.equal(s.search("ztoken").length, 1);
    items[0].title = "alpha";   // drop the unique token
    s.sync();
    assert.equal(s.search("ztoken").length, 0, "old grams removed");
    assert.equal(s.search("alpha").length, 1, "shared grams retained");
});

test("a gram shared by two fields survives editing one of them", () => {
    const items = store([{ id: 1, title: "shared", body: "shared too" }]);
    const s = createSearchIndex(items, { fields: ["title", "body"] });
    assert.equal(s.search("shared").length, 1);
    items[0].body = "different";   // body no longer has 'shared', but title still does
    s.sync();
    assert.equal(s.search("shared").length, 1, "refcount keeps the item under 'shared'");
    assert.equal(s.search("different").length, 1);
});

test("reconcile only re-trigrams items whose field reference changed", () => {
    // We can't see internal work directly, but we can assert correctness of a
    // surgical edit amid many untouched items, plus that untouched items keep
    // their exact (raw) object reference in results.
    const items = store(corpus());
    const rawArr = unwrap(items);                 // results carry the raw objects
    const s = createSearchIndex(items, { fields: ["title", "body"] });
    const refBefore = rawArr[5];
    items[2].title = "Read a manual";   // edit item 3 only
    s.sync();
    assert.ok(s.search("manual").some((x) => x.item === rawArr[2]));
    // untouched item still returns the same object reference
    const r = s.search("galaxy");
    assert.ok(r.some((x) => x.item === refBefore), "untouched item reference preserved");
});

test("replacing an item object at an index (via sync) swaps it cleanly", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title"] });
    assert.ok(s.search("bike").some((x) => x.item.id === 4));
    items[3] = { id: 4, title: "Sell the canoe" }; // same length, replaced object
    s.sync();
    assert.ok(!s.search("bike").length, "old text gone");
    assert.ok(s.search("canoe").some((x) => x.item.id === 4), "new text indexed");
});

test("size and stats reflect the live index", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title"] });
    assert.equal(s.size, 6);
    const st = s.stats();
    assert.equal(st.items, 6);
    assert.ok(st.grams > 0);
    items.push({ id: 7, title: "new" });
    assert.equal(s.size, 7);
});

test("works on a plain (non-store) array via search()/sync()", () => {
    const items = corpus();                       // plain array, no reactivity
    const s = createSearchIndex(items, { fields: ["title"] });
    assert.ok(s.search("milk").some((x) => x.item.id === 1));
    items.push({ id: 7, title: "Plain kayak" });  // no length signal
    assert.ok(s.search("kayak").some((x) => x.item.id === 7), "search() reconciles plain arrays too");
});

test("identify lets items be re-keyed across object replacement", () => {
    const items = store([{ key: "a", t: "alpha" }, { key: "b", t: "bravo" }]);
    const s = createSearchIndex(items, { fields: ["t"], identify: (x) => x.key });
    assert.ok(s.search("alpha").length === 1);
    items[0] = { key: "a", t: "almond" };  // same key, new object
    s.sync();
    assert.equal(s.search("alpha").length, 0);
    assert.ok(s.search("almond").some((x) => x.id === "a"));
});
