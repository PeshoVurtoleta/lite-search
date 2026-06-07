// Shared test helpers for @zakkster/lite-search. No test() calls here; excluded
// from the run by the explicit glob.

/** Deterministic PRNG (mulberry32). */
export function rng(seed) {
    let a = seed >>> 0;
    return function () {
        a |= 0; a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** A small fixed corpus for ranking/fuzzy tests. */
export const CORPUS = [
    { id: 1, title: "Buy milk", body: "whole milk from the corner store", tags: ["errand", "groceries"] },
    { id: 2, title: "Milk frother review", body: "comparing milk frothers for lattes", tags: ["kitchen", "coffee"] },
    { id: 3, title: "Read a book", body: "the milky way is a galaxy", tags: ["leisure"] },
    { id: 4, title: "Fix the bike", body: "replace the chain and brake pads", tags: ["repair"] },
    { id: 5, title: "Coffee beans", body: "order single origin beans", tags: ["coffee", "groceries"] },
    { id: 6, title: "Galaxy wallpaper", body: "find a nice galaxy photo", tags: ["design"] },
];

/** Build a fresh array of plain copies of the corpus (so tests can mutate freely). */
export function corpus() {
    return CORPUS.map((d) => ({ id: d.id, title: d.title, body: d.body, tags: d.tags.slice() }));
}

/** Random lowercase word of the given length. */
export function word(rand, len) {
    let s = "";
    for (let i = 0; i < len; i++) s += String.fromCharCode(97 + Math.floor(rand() * 26));
    return s;
}
