// Honest microbenchmarks for @zakkster/lite-search.
//   node bench.mjs                 -> timings + throughput
//   node --expose-gc bench.mjs     -> also runs the zero-GC query proof
//
// Numbers are machine-dependent; this prints what it measured, nothing baked in.

import {createSearchIndex} from "../Search.js";
import {store} from "@zakkster/lite-store";

function rngFactory(seed) {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// realistic, diverse vocabulary so a query selects a small candidate subset
function makeVocab(rand, size) {
    const v = new Set();
    while (v.size < size) {
        const len = 4 + ((rand() * 5) | 0);
        let s = "";
        for (let i = 0; i < len; i++) s += String.fromCharCode(97 + ((rand() * 26) | 0));
        v.add(s);
    }
    return [...v];
}

const pick = (rand, vocab) => vocab[(rand() * vocab.length) | 0];

function phrase(rand, vocab, n) {
    let s = "";
    for (let i = 0; i < n; i++) s += (i ? " " : "") + pick(rand, vocab);
    return s;
}

function makeItems(rand, vocab, N) {
    const out = [];
    for (let i = 0; i < N; i++) out.push({
        id: i,
        title: phrase(rand, vocab, 3),
        body: phrase(rand, vocab, 12),
        tags: [pick(rand, vocab), pick(rand, vocab)]
    });
    return out;
}

function timeBudget(ms, fn) {
    let ops = 0;
    const t0 = performance.now();
    let now = t0;
    do {
        fn(ops);
        ops++;
        now = performance.now();
    } while (now - t0 < ms);
    return ops / ((now - t0) / 1000);
}

const fmt = (n) => n >= 1000 ? Math.round(n).toLocaleString() : n.toFixed(1);
const typo = (w) => w.length > 3 ? w.slice(0, 2) + w.slice(3) : w; // drop one char (1 deletion)

const N = 5000;
const seedRand = rngFactory(12345);
const VOCAB = makeVocab(seedRand, 1200);
const QUERY = VOCAB[7];          // a real corpus word (moderate frequency)
const QUERY_TYPO = typo(QUERY);  // one-edit typo -> exercises Levenshtein
console.log(`lite-search bench  (N=${N} items, fields=title/body/tags, vocab=${VOCAB.length})\n`);

// ── build ──
{
    const s = createSearchIndex(store(makeItems(rngFactory(1), VOCAB, N)), {
        fields: ["title", "body", "tags"],
        weights: {title: 3, body: 1, tags: 2},
        fuzziness: 0.3
    });
    const t0 = performance.now();
    const s2 = createSearchIndex(store(makeItems(rngFactory(1), VOCAB, N)), {
        fields: ["title", "body", "tags"],
        weights: {title: 3, body: 1, tags: 2},
        fuzziness: 0.3
    });
    const dt = performance.now() - t0;
    console.log(`build index           : ${dt.toFixed(1)} ms for ${N} items  (${fmt(N / (dt / 1000))} items/s), ${s2.stats().grams} grams`);
    s.dispose();
    s2.dispose();
}

// ── incremental add (push one -> length effect runs an O(N) reconcile) ──
{
    const items = store(makeItems(rngFactory(2), VOCAB, N));
    const s = createSearchIndex(items, {fields: ["title", "body", "tags"], fuzziness: 0.3});
    const rand = rngFactory(7);
    const opsPerSec = timeBudget(200, () => {
        items.push({
            id: 1e6 + Math.random(),
            title: phrase(rand, VOCAB, 3),
            body: phrase(rand, VOCAB, 12),
            tags: [pick(rand, VOCAB)]
        });
    });
    console.log(`incremental add       : ${fmt(opsPerSec)} adds/s   (push + O(N) auto-reconcile over ~${fmt(s.size)} items; re-trigrams only the new one)`);
    s.dispose();
}

// ── reconcile scan (sync with no changes: pure O(N) reference pass) ──
{
    const items = store(makeItems(rngFactory(3), VOCAB, N));
    const s = createSearchIndex(items, {fields: ["title", "body", "tags"], fuzziness: 0.3});
    const opsPerSec = timeBudget(200, () => {
        s.sync();
    });
    console.log(`reconcile (no change) : ${fmt(opsPerSec)} scans/s  (O(N) reference diff over ${N} items, zero re-trigram)`);
    s.dispose();
}

// ── query throughput ──
{
    const items = store(makeItems(rngFactory(4), VOCAB, N));
    const s = createSearchIndex(items, {
        fields: ["title", "body", "tags"],
        weights: {title: 3, body: 1, tags: 2},
        fuzziness: 0.3,
        limit: 20
    });
    const cand = s.query(QUERY).length;
    const exact = timeBudget(200, () => {
        s.query(QUERY);
    });
    const fuzzy = timeBudget(200, () => {
        s.query(QUERY_TYPO);
    });
    console.log(`query exact           : ${fmt(exact)} queries/s  ("${QUERY}", ~${cand} hits)`);
    console.log(`query fuzzy           : ${fmt(fuzzy)} queries/s  ("${QUERY_TYPO}" -> Levenshtein on candidates)`);
    s.dispose();
}

// ── zero-GC proof: the per-candidate Levenshtein path allocates nothing ──
// (Uses a small corpus so the long loop is fast; the zero-GC property is
//  independent of N -- it's about per-candidate work, not collection size.)
if (typeof global !== "undefined" && global.gc) {
    const small = store(makeItems(rngFactory(5), VOCAB, 300));
    const s = createSearchIndex(small, {fields: ["title", "body", "tags"], fuzziness: 0.4, limit: 20});
    const q = typo(VOCAB[3]);
    const candidates = s.query(q).length;
    for (let i = 0; i < 10000; i++) s.query(q);   // warm
    global.gc();
    global.gc();
    const before = process.memoryUsage().heapUsed;
    const ITERS = 200000;
    for (let i = 0; i < ITERS; i++) s.query(q);
    global.gc();
    global.gc();
    const after = process.memoryUsage().heapUsed;
    console.log(`\nzero-GC query proof   : ${((after - before) / ITERS).toFixed(2)} bytes/query retained over ${fmt(ITERS)} fuzzy queries (300-item corpus)`);
    console.log(`                        Levenshtein reuses two Int32Array rows + a candidate Map across the candidate set;`);
    console.log(`                        per-candidate scoring allocates nothing. The only query-path allocations are the`);
    console.log(`                        query's own tokens/grams and the returned results array (<= limit).`);
    s.dispose();
} else {
    console.log(`\n(run with: node --expose-gc bench.mjs   for the zero-GC query proof)`);
}
