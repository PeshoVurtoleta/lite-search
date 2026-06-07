# Changelog

All notable changes to `@zakkster/lite-search` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-06-07

### Added
- Initial release.
- `createSearchIndex(items, options)` building an incremental fuzzy search index over a `@zakkster/lite-store` array (or any array / array-like). lite-search is a derived, read-only view of the array and exposes no imperative mutation.
- Trigram index (`gram -> set of item ids`) for fast substring candidate generation, with per-item gram refcounts so a gram shared across fields survives editing one field.
- Bounded Levenshtein ranking using two reused `Int32Array` rows with a length-difference prune and a row-minimum early-exit: zero allocation per candidate.
- Weighted multi-field scoring (`weights`), exact/prefix/substring/fuzzy match tiers, and `fuzziness` (a max Levenshtein ratio; `0` disables fuzzy matching).
- Optional stop-word filtering via `stopWords`, plus an exported `STOP_WORDS_EN` set. The stop-word filter predicate is hoisted once per index (not re-allocated per query).
- Reactivity through the lite-store `length` signal: adds and removes refresh live `query(signal)` results automatically; in-place property edits are reconciled via `sync()`.
- `query`, `search`, `sync`, `size`, `stats`, and `dispose`.
- `SearchError` with `code` of `"not_array"` or `"misconfigured"`.
- TypeScript definitions (`Search.d.ts`), `llms.txt`, and a benchmark with an `--expose-gc` zero-GC query proof.
- 74 tests across text/normalization, ranking, incremental reconciliation, reactivity, Levenshtein, dispose semantics, adversarial inputs, and a zero-GC allocation contract.

### Dispose contract (hardened)
After `dispose()`, every other method is a no-op returning empty results or
`false`; in particular `search()` and `sync()` no longer trigger a `reconcile()`
that rebuilds the index against the disposed internal signal. `dispose()` itself
is idempotent.

[1.0.0]: https://github.com/PeshoVurtoleta/lite-search/releases/tag/v1.0.0
