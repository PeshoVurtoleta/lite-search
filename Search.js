/**
 * @zakkster/lite-search v1.0.0
 * ----------------------------
 * Fuzzy search over a @zakkster/lite-store array, with an index that maintains
 * itself incrementally instead of rebuilding from scratch.
 *
 *   - Trigram index (gram -> set of item ids) for fast substring candidate
 *     generation.
 *   - Bounded Levenshtein (banded by the fuzziness budget, two reused Int32Array
 *     rows, early-exit) for ranking near-matches. Zero allocation per candidate.
 *   - Weighted multi-field scoring (boost title over body, etc.).
 *   - Optional stop-word filtering.
 *
 * lite-search is a strictly *derived view* of your array: it never mutates your
 * data and exposes no add/remove/update of its own. You mutate the array; the
 * index reconciles itself. It stays in sync via two channels:
 *
 *   1. add / remove (the array's length changes) are caught automatically by
 *      subscribing to the lite-store `length` signal -- one signal, so this
 *      scales to any collection size within the reactive pool.
 *   2. in-place property edits to an existing item (which do NOT change length)
 *      are picked up on the next `sync()` call (or the next length change).
 *
 * Why not subscribe to every field? lite-store's per-key signals live in a
 * fixed reactive pool; subscribing to every field of a large collection would
 * exhaust it. Length-tracking plus an explicit `sync()` is honest, fast, and
 * pool-safe -- it covers the overwhelming majority of mutations (adds/removes)
 * automatically and gives a clear escape hatch for the rest.
 *
 * Reconciliation is incremental: a reference-equality diff finds the items that
 * actually changed and re-trigrams only those (and only their changed fields).
 *
 * Public surface: {@link createSearchIndex}, {@link SearchError}, {@link STOP_WORDS_EN}.
 */

import { unwrap } from "@zakkster/lite-store";
import { signal, computed, effect, dispose as disposeSignal } from "@zakkster/lite-signal";

/* --- Errors ---------------------------------------------------------------- */

/** Typed error for programmer mistakes (non-array input, bad options, un-idable item). */
export class SearchError extends Error {
    constructor(code, message) {
        super(message);
        this.name = "SearchError";
        this.code = code;
    }
}

/** A small default English stop-word set; pass via `{ stopWords: STOP_WORDS_EN }`. */
export const STOP_WORDS_EN = new Set([
    "a", "an", "and", "are", "as", "at", "be", "but", "by", "for", "if", "in",
    "into", "is", "it", "no", "not", "of", "on", "or", "such", "that", "the",
    "their", "then", "there", "these", "they", "this", "to", "was", "will", "with",
]);

/* --- Text normalization + trigrams ----------------------------------------- */

/** Lowercase + strip diacritics. */
function normalize(s) {
    return String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** Split normalized text into alphanumeric tokens. */
function tokenize(norm) {
    const out = [];
    let start = -1;
    for (let i = 0; i < norm.length; i++) {
        const c = norm.charCodeAt(i);
        const alnum = (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
        if (alnum) { if (start < 0) start = i; }
        else if (start >= 0) { out.push(norm.slice(start, i)); start = -1; }
    }
    if (start >= 0) out.push(norm.slice(start, norm.length));
    return out;
}

/** Add rolling 3-grams of `text` (space-padded so boundaries are captured) to `set`. */
function addGrams(text, set) {
    const s = " " + text + " ";
    const n = s.length;
    for (let i = 0; i + 3 <= n; i++) set.add(s.slice(i, i + 3));
}

/* --- Bounded Levenshtein (reused buffers, early-exit) ----------------------- */

let _r0 = new Int32Array(64);
let _r1 = new Int32Array(64);

/** Levenshtein distance, capped at maxD (returns maxD+1 once it provably exceeds it). */
function levenshtein(a, b, maxD) {
    const la = a.length, lb = b.length;
    if (la === 0) return lb <= maxD ? lb : maxD + 1;
    if (lb === 0) return la <= maxD ? la : maxD + 1;
    if (la - lb > maxD || lb - la > maxD) return maxD + 1; // length prune
    if (lb + 1 > _r0.length) { _r0 = new Int32Array(lb + 1); _r1 = new Int32Array(lb + 1); }
    let prev = _r0, cur = _r1;
    for (let j = 0; j <= lb; j++) prev[j] = j;
    for (let i = 1; i <= la; i++) {
        cur[0] = i;
        let rowMin = i;
        const ai = a.charCodeAt(i - 1);
        for (let j = 1; j <= lb; j++) {
            const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
            let m = prev[j] + 1;
            const dl = cur[j - 1] + 1; if (dl < m) m = dl;
            const sb = prev[j - 1] + cost; if (sb < m) m = sb;
            cur[j] = m;
            if (m < rowMin) rowMin = m;
        }
        if (rowMin > maxD) return maxD + 1; // whole row beyond budget -> no match
        const t = prev; prev = cur; cur = t;
    }
    const d = prev[lb];
    return d <= maxD ? d : maxD + 1;
}

/* --- Index ----------------------------------------------------------------- */

const EMPTY_SET = new Set();

/**
 * Build a fuzzy search index over a lite-store array (or any array / array-like).
 *
 * @param {Array} items  the lite-store array to index (a derived view; never mutated)
 * @param {{
 *   fields: string[],
 *   weights?: Record<string, number>,
 *   fuzziness?: number,
 *   limit?: number,
 *   stopWords?: Iterable<string>,
 *   identify?: (item: any) => string | number,
 * }} opts
 */
export function createSearchIndex(items, opts) {
    if (items == null || typeof items.length !== "number") {
        throw new SearchError("not_array", "createSearchIndex expects an array (or array-like with a numeric .length).");
    }
    const o = opts || {};
    if (!Array.isArray(o.fields) || o.fields.length === 0) {
        throw new SearchError("misconfigured", "createSearchIndex requires a non-empty `fields` array.");
    }
    const fields = o.fields.slice();
    const weights = o.weights || {};
    const fuzziness = typeof o.fuzziness === "number" ? o.fuzziness : 0.3;
    const limit = typeof o.limit === "number" ? o.limit : 20;
    const stop = o.stopWords ? (o.stopWords instanceof Set ? o.stopWords : new Set(o.stopWords)) : null;
    const identify = typeof o.identify === "function" ? o.identify : null;

    // Resolve the raw backing array for untracked reads (a lite-store proxy
    // mutates its target in place, so this reference stays current).
    let raw;
    try { const u = unwrap(items); raw = u && typeof u.length === "number" ? u : items; }
    catch { raw = items; }

    const wm = new WeakMap();           // item -> auto id (when no identify given)
    let autoId = 0;
    const idOf = (item) => {
        if (identify) {
            const id = identify(item);
            if (id == null) throw new SearchError("misconfigured", "identify(item) returned no id.");
            return id;
        }
        if (item === null || (typeof item !== "object" && typeof item !== "function")) {
            throw new SearchError("misconfigured", "items must be objects, or pass an `identify` function for primitive items.");
        }
        let id = wm.get(item);
        if (id === undefined) { id = ++autoId; wm.set(item, id); }
        return id;
    };

    // Hoisted once per index: avoid allocating a fresh predicate per query.
    const stopFilter = stop ? (t) => !stop.has(t) : null;

    const gramIndex = new Map();        // gram -> Set<id>
    const docs = new Map();             // id -> { item, raw{}, norm{}, tokens{}, fieldGrams{}, gramRef:Map }
    const version = signal(0);
    const bump = () => version.set(version.peek() + 1);

    // reused scratch
    const _cand = new Map();            // id -> overlap count (cleared per query)
    const _seen = new Set();            // ids seen this reconcile (cleared per reconcile)
    const _removals = [];               // ids to remove (reused)

    function incGram(d, id, g) {
        const c = d.gramRef.get(g) || 0;
        if (c === 0) {
            let s = gramIndex.get(g);
            if (s === undefined) { s = new Set(); gramIndex.set(g, s); }
            s.add(id);
        }
        d.gramRef.set(g, c + 1);
    }
    function decGram(d, id, g) {
        const c = d.gramRef.get(g);
        if (c === 1) {
            d.gramRef.delete(g);
            const s = gramIndex.get(g);
            if (s !== undefined) { s.delete(id); if (s.size === 0) gramIndex.delete(g); }
        } else if (c !== undefined) {
            d.gramRef.set(g, c - 1);
        }
    }

    function fieldText(item, field) {
        const v = item[field];
        if (v == null) return "";
        if (Array.isArray(v)) return v.join(" ");
        return v;
    }
    function computeField(item, field) {
        let toks = tokenize(normalize(fieldText(item, field)));
        if (stopFilter) toks = toks.filter(stopFilter);
        const norm = toks.join(" ");
        const grams = new Set();
        if (norm) addGrams(norm, grams);
        return { toks, norm, grams };
    }

    function indexItem(id, item) {
        const d = { item, raw: {}, norm: {}, tokens: {}, fieldGrams: {}, gramRef: new Map() };
        for (let f = 0; f < fields.length; f++) {
            const field = fields[f];
            const { toks, norm, grams } = computeField(item, field);
            d.raw[field] = item[field];
            d.norm[field] = norm;
            d.tokens[field] = toks;
            d.fieldGrams[field] = grams;
            for (const g of grams) incGram(d, id, g);
        }
        docs.set(id, d);
    }
    function reindexField(d, id, field, val) {
        const oldSet = d.fieldGrams[field] || EMPTY_SET;
        const { toks, norm, grams } = computeField(d.item, field);
        for (const g of oldSet) if (!grams.has(g)) decGram(d, id, g);
        for (const g of grams) if (!oldSet.has(g)) incGram(d, id, g);
        d.fieldGrams[field] = grams;
        d.norm[field] = norm;
        d.tokens[field] = toks;
        d.raw[field] = val;
    }
    function removeDoc(id) {
        const d = docs.get(id);
        if (d === undefined) return;
        for (const g of d.gramRef.keys()) {
            const s = gramIndex.get(g);
            if (s !== undefined) { s.delete(id); if (s.size === 0) gramIndex.delete(g); }
        }
        docs.delete(id);
    }

    /**
     * Reconcile the index against the current array by reference-equality diff.
     * Re-trigrams only items (and fields) whose value reference changed. O(N)
     * cheap pointer scan + O(changed) trigram work. Returns whether anything
     * changed (and bumps the reactive version if so).
     */
    function reconcile() {
        let changed = false;
        _seen.clear();
        const n = raw.length;
        for (let i = 0; i < n; i++) {
            const item = raw[i];
            const id = idOf(item);
            _seen.add(id);
            const d = docs.get(id);
            if (d === undefined) {
                indexItem(id, item);
                changed = true;
            } else {
                if (d.item !== item) d.item = item; // same id, replaced object (custom identify)
                for (let f = 0; f < fields.length; f++) {
                    const field = fields[f];
                    const val = d.item[field];
                    if (val !== d.raw[field]) { reindexField(d, id, field, val); changed = true; }
                }
            }
        }
        if (docs.size > _seen.size) {
            _removals.length = 0;
            for (const id of docs.keys()) if (!_seen.has(id)) _removals.push(id);
            for (let i = 0; i < _removals.length; i++) { removeDoc(_removals[i]); changed = true; }
        }
        if (changed) bump();
        return changed;
    }

    /* -- query -- */

    function runQuery(qstr) {
        const out = [];
        const qtoksAll = tokenize(normalize(qstr == null ? "" : qstr));
        let qtoks = stopFilter ? qtoksAll.filter(stopFilter) : qtoksAll;
        if (qtoks.length === 0) qtoks = qtoksAll; // a query of only stop-words still searches
        if (qtoks.length === 0) return out;

        // candidate generation via shared trigrams
        const qgrams = new Set();
        addGrams(qtoks.join(" "), qgrams);
        _cand.clear();
        for (const g of qgrams) {
            const set = gramIndex.get(g);
            if (set !== undefined) for (const id of set) _cand.set(id, (_cand.get(id) || 0) + 1);
        }
        if (_cand.size === 0) return out;
        // require a meaningful share of the query's trigrams (prunes incidental
        // single-gram overlap; keeps exact/substring and near-typo candidates).
        const minShared = qgrams.size <= 3 ? 1 : Math.ceil(qgrams.size * 0.3);

        // weighted, fuzzy scoring on the (bounded) candidate set
        for (const [id, overlap] of _cand) {
            if (overlap < minShared) continue;
            const d = docs.get(id);
            if (d === undefined) continue;
            let score = 0;
            for (let f = 0; f < fields.length; f++) {
                const field = fields[f];
                const w = weights[field] != null ? weights[field] : 1;
                const ftoks = d.tokens[field];
                if (!ftoks || ftoks.length === 0) continue;
                let fieldSum = 0;
                for (let qi = 0; qi < qtoks.length; qi++) {
                    const qt = qtoks[qi];
                    const maxD = Math.round(fuzziness * qt.length);
                    let best = 0;
                    for (let ti = 0; ti < ftoks.length; ti++) {
                        const ft = ftoks[ti];
                        let s;
                        if (ft === qt) s = 1;
                        else {
                            const idx = ft.indexOf(qt);
                            if (idx === 0) s = 0.9;
                            else if (idx > 0) s = 0.7;
                            else if (maxD > 0) {
                                const dist = levenshtein(qt, ft, maxD);
                                s = dist <= maxD ? 0.6 * (1 - dist / (maxD + 1)) : 0;
                            } else s = 0;
                        }
                        if (s > best) { best = s; if (best === 1) break; }
                    }
                    fieldSum += best;
                }
                score += w * (fieldSum / qtoks.length);
            }
            if (score > 0) out.push({ id, item: d.item, score });
        }
        out.sort((a, b) => b.score - a.score);
        if (out.length > limit) out.length = limit;
        return out;
    }

    /* -- reactive maintenance: subscribe to the array's length only -- */
    // First run builds the initial index; subsequent length changes (add/remove)
    // reconcile automatically.
    const stopLen = effect(() => {
        // read length to subscribe; the value itself is unused
        // eslint-disable-next-line no-unused-expressions
        items.length;
        reconcile();
    });

    let disposed = false;

    // Reused empty results for the disposed state (returned by reference; never
    // mutated by the library). Same shape consumers already destructure.
    const DISPOSED_RESULTS = Object.freeze([]);
    const disposedSignal = () => DISPOSED_RESULTS;

    return {
        /**
         * @param {Function|string} q  a lite-signal query signal (reactive) or a plain
         *   string (one-shot). With a signal, returns a `computed` results signal that
         *   updates when the query changes, when items are added/removed, or after sync().
         */
        query(q) {
            if (disposed) return typeof q === "function" ? disposedSignal : DISPOSED_RESULTS;
            if (typeof q === "function") {
                return computed(() => { version(); return runQuery(q()); });
            }
            return runQuery(q);
        },
        /** Imperative one-shot search for a string (reconciles first). */
        search(qstr) {
            if (disposed) return DISPOSED_RESULTS;
            reconcile();
            return runQuery(qstr);
        },
        /** Force a reconcile (call after in-place property edits to existing items). */
        sync() {
            if (disposed) return false;
            return reconcile();
        },
        /** Number of indexed items. */
        get size() { return docs.size; },
        /** Index introspection. */
        stats() { return { items: docs.size, grams: gramIndex.size }; },
        /** Release the length subscription and the internal version signal. Idempotent. */
        dispose() {
            if (disposed) return;
            disposed = true;
            if (typeof stopLen === "function") stopLen();
            disposeSignal(version);
            gramIndex.clear();
            docs.clear();
        },
    };
}
