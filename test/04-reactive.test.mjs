import { test } from "node:test";
import assert from "node:assert/strict";
import { createSearchIndex } from "../Search.js";
import { store } from "@zakkster/lite-store";
import { signal, effect } from "@zakkster/lite-signal";
import { corpus } from "./helpers.mjs";

test("query(signal) returns a reactive computed that tracks the query", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title", "body"] });
    const q = signal("milk");
    const results = s.query(q);
    let cur = null, runs = 0;
    effect(() => { cur = results(); runs++; });
    assert.ok(cur.some((x) => x.item.id === 1));
    q.set("galaxy");
    assert.ok(cur.some((x) => x.item.id === 6), "changing the query re-ran search");
    assert.ok(runs >= 2);
});

test("adding a matching item updates a live results signal (length channel)", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title"] });
    const q = signal("kayak");
    const results = s.query(q);
    let cur = null;
    effect(() => { cur = results(); });
    assert.equal(cur.length, 0);
    items.push({ id: 99, title: "Rent a kayak" });
    assert.ok(cur.some((x) => x.item.id === 99), "reactive results saw the add");
});

test("removing a matching item updates a live results signal", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title"] });
    const q = signal("bike");
    const results = s.query(q);
    let cur = null;
    effect(() => { cur = results(); });
    assert.ok(cur.length === 1);
    items.splice(items.findIndex((x) => x.id === 4), 1);
    assert.equal(cur.length, 0, "reactive results saw the removal");
});

test("an in-place edit does NOT refire the signal until sync() (documented behavior)", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title"] });
    const q = signal("ukulele");
    const results = s.query(q);
    let cur = null, runs = 0;
    effect(() => { cur = results(); runs++; });
    const runsAfterInit = runs;
    items[0].title = "Learn the ukulele";   // in-place, no length change
    assert.equal(cur.length, 0, "stale until sync");
    assert.equal(runs, runsAfterInit, "no recompute fired");
    s.sync();
    assert.ok(cur.some((x) => x.item.id === 1), "sync() refired the signal");
});

test("string query is a non-reactive one-shot array", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title"] });
    const r = s.query("milk");
    assert.ok(Array.isArray(r));
    assert.ok(r.some((x) => x.item.id === 1));
});

test("query signal change AND data change compose", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title"] });
    const q = signal("coffee");
    const results = s.query(q);
    let cur = null;
    effect(() => { cur = results(); });
    assert.ok(cur.some((x) => x.item.id === 5));
    items.push({ id: 50, title: "Coffee grinder" });
    assert.ok(cur.some((x) => x.item.id === 50));
    q.set("galaxy");
    assert.ok(cur.some((x) => x.item.id === 6));
    assert.ok(!cur.some((x) => x.item.id === 50), "switched away from coffee results");
});

test("dispose stops reactive updates", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title"] });
    const q = signal("kayak");
    const results = s.query(q);
    let cur = null;
    effect(() => { cur = results(); });
    s.dispose();
    items.push({ id: 99, title: "kayak" });
    assert.equal(cur.length, 0, "no update after dispose");
    assert.equal(s.size, 0, "index cleared on dispose");
});

test("sync() returns whether the index changed", () => {
    const items = store(corpus());
    const s = createSearchIndex(items, { fields: ["title"] });
    assert.equal(s.sync(), false, "no change -> false");
    items[0].title = "Buy oat milk";
    assert.equal(s.sync(), true, "in-place edit -> true");
    assert.equal(s.sync(), false, "already reconciled -> false");
});
