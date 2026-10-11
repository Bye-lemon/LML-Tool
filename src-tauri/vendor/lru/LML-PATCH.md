# lru 0.16.4 safety backport

Tantivy 0.26.2 requires lru 0.16. The package retains its real upstream version
and original MIT license. We backport the `LruCache::pop` panic safety fix from
upstream PR https://github.com/jeromefroe/lru-rs/pull/238,
commit 2776ded569ee89a99c515bca8194f65639182c96 (merge f9a7f00).

Detach the node from the linked list before dropping the key. A panic in key
Drop must not leave pointers to freed memory. Public APIs and dependency ranges
remain unchanged. The regression test exercises a key Drop panic followed by
cache insertion, iteration and lookup.

This covers RUSTSEC-2026-0253. Current Tantivy uses usize keys and never calls
pop, so that path does not have the reported panic prerequisite; the source
backport protects other uses as well. Path dependencies are excluded from the
registry version audit; a clean cargo-audit report alone does not verify this fix.

Remove the patch when a released Tantivy accepts lru >=0.18.2 or an official
0.16 safety release is available. Validate the regression before removal.
