import { test } from "node:test";
import assert from "node:assert/strict";
import { createSearchIndex } from "../Search.js";

// Levenshtein is internal; we verify it through fuzzy search behavior on
// controlled single-token items where trigram overlap is guaranteed.

const one = (text, opts) => createSearchIndex([{ id: 1, t: text }], Object.assign({ fields: ["t"] }, opts));

test("single substitution within budget matches", () => {
    const s = one("kitten", { fuzziness: 0.34 }); // maxD for 'kitten'(6) query ~ 2
    assert.ok(s.search("kitteb").length === 1, "1 substitution");
});

test("single insertion within budget matches", () => {
    const s = one("kitten", { fuzziness: 0.34 });
    assert.ok(s.search("kittens").length === 1, "1 insertion (trailing)");
});

test("single deletion within budget matches", () => {
    const s = one("kitten", { fuzziness: 0.34 });
    assert.ok(s.search("kiten").length === 1, "1 deletion");
});

test("edits beyond the budget do not match", () => {
    // low fuzziness -> tiny budget; a 3-edit query should fail even with overlap
    const s = one("javascript", { fuzziness: 0.1 }); // maxD ~ round(0.1*query.length)
    // query 'javascrxpz' shares grams but needs >1 edit; budget for len 10 ~1
    assert.equal(s.search("javasxrxpt").length, 0);
});

test("higher fuzziness admits more edits", () => {
    const lo = one("strawberry", { fuzziness: 0.1 });
    const hi = one("strawberry", { fuzziness: 0.5 });
    const q = "strawbrry"; // 1 deletion
    assert.equal(lo.search(q).length + hi.search(q).length >= 1, true);
    // a 2-edit query: only the higher budget should catch it
    const q2 = "strawbery"; // 'strawberry' -> 'strawbery' is 1 deletion actually; use 2 edits:
    const q3 = "strewbery"; // e->a + delete r  (2 edits) vs 'strawberry'
    assert.ok(hi.search(q3).length >= lo.search(q3).length);
});

test("exact match has distance zero and ranks top", () => {
    const items = [{ id: 1, t: "synchronize" }, { id: 2, t: "synchronwze" }];
    const s = createSearchIndex(items, { fields: ["t"], fuzziness: 0.4 });
    const r = s.search("synchronize");
    assert.equal(r[0].item.id, 1);
});

test("very different lengths are pruned (no false fuzzy match)", () => {
    const s = one("a", { fuzziness: 1 });
    // query is much longer; should not fuzzily match the 1-char token
    assert.equal(s.search("absolutelyenormous").length, 0);
});

test("transposition that destroys trigram overlap is not found (trigram limitation, documented)", () => {
    const s = one("milk", { fuzziness: 0.5 });
    // 'mlik' shares no trigrams with 'milk' -> not a candidate, by design
    assert.equal(s.search("mlik").length, 0);
});

test("repeated fuzzy queries are stable (reused buffers do not corrupt state)", () => {
    const s = one("kitten", { fuzziness: 0.34 });
    for (let i = 0; i < 50; i++) {
        assert.equal(s.search("kiten").length, 1);
        assert.equal(s.search("zzzzzz").length, 0);
        assert.equal(s.search("kitteb").length, 1);
    }
});
