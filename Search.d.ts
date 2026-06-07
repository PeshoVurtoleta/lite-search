// Type definitions for @zakkster/lite-search
// Project: https://www.npmjs.com/package/@zakkster/lite-search
// Definitions by: Zahary Shinikchiev

export type SearchErrorCode = "not_array" | "misconfigured";

/** Typed error for programmer mistakes (non-array input, bad options, un-idable item). */
export class SearchError extends Error {
    readonly name: "SearchError";
    readonly code: SearchErrorCode;
    constructor(code: SearchErrorCode, message: string);
}

/** A small default English stop-word set. */
export const STOP_WORDS_EN: ReadonlySet<string>;

export interface SearchOptions<T = any> {
    /** Item fields to index (e.g. ['title', 'body', 'tags']). Array fields are joined. Required. */
    fields: string[];
    /** Per-field score multipliers (default 1 each), e.g. { title: 3, body: 1, tags: 2 }. */
    weights?: Record<string, number>;
    /** Max Levenshtein ratio for fuzzy ranking (default 0.3). Per query term, maxDistance = round(fuzziness * term.length). */
    fuzziness?: number;
    /** Maximum number of results returned (default 20). */
    limit?: number;
    /** Stop words to drop from indexed text and queries. Pass {@link STOP_WORDS_EN} or your own. */
    stopWords?: Iterable<string>;
    /** Derive a stable id for an item. Defaults to object identity (a WeakMap); required for primitive items. */
    identify?: (item: T) => string | number;
}

export interface SearchResult<T = any> {
    /** The matched item (the current object reference from your array). */
    item: T;
    /** The item's id (from `identify`, or an internal auto id). */
    id: string | number;
    /** Relevance score (higher is better); weighted across fields. */
    score: number;
}

/** A reactive lite-signal getter (callable). */
export type ReadableSignal<V> = () => V;

export interface SearchIndex<T = any> {
    /**
     * Run a query. Pass a lite-signal query signal to get a reactive `computed`
     * results signal (updates when the query changes, when items are added or
     * removed, or after {@link SearchIndex.sync}); pass a string for a one-shot array.
     *
     * After {@link SearchIndex.dispose}, query() returns an empty result array (or a
     * stable accessor that yields one); it does not throw or rebuild the index.
     */
    query(q: ReadableSignal<string>): ReadableSignal<SearchResult<T>[]>;
    query(q: string): SearchResult<T>[];
    /**
     * Imperative one-shot search (reconciles the index first).
     * After {@link SearchIndex.dispose}, returns an empty array; it does not rebuild the index.
     */
    search(query: string): SearchResult<T>[];
    /**
     * Force a reconcile. Adds and removes are caught automatically via the
     * array's length; call this after in-place property edits to existing items.
     * Returns whether the index changed.
     *
     * After {@link SearchIndex.dispose}, returns `false` and does nothing.
     */
    sync(): boolean;
    /** Number of indexed items (zero after dispose). */
    readonly size: number;
    /** Index introspection: indexed item count and distinct trigram count. */
    stats(): { items: number; grams: number };
    /**
     * Release the length subscription and internal signal, and clear the index.
     * Idempotent. After dispose, every other method is a no-op returning empty
     * results / `false`.
     */
    dispose(): void;
}

/**
 * Build a fuzzy search index over a lite-store array (a derived, read-only view;
 * the array is never mutated). `items` must be an array (or array-like with a
 * numeric `.length`).
 */
export function createSearchIndex<T = any>(items: ArrayLike<T>, options: SearchOptions<T>): SearchIndex<T>;
