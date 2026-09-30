# GLib 0.18 compatibility patch

This directory contains the published MIT-licensed `glib` 0.18.5 crate. Its original
version, public API, dependency requirements, `LICENSE`, and `COPYRIGHT` are retained.

## Security change

`src/variant_iter.rs` contains the two-line upstream fix for
[RUSTSEC-2024-0429](https://rustsec.org/advisories/RUSTSEC-2024-0429.html), also
[GHSA-wrw7-89jp-8q8g](https://github.com/advisories/GHSA-wrw7-89jp-8q8g):

- Declare the GLib output pointer as `let mut p`.
- Pass it to `g_variant_get_child` as `&mut p`, so C writes through a mutable pointer.

Upstream commit:
[`b5a4071e439bef2b5eea76c3aa25e5ae84839e34`](https://github.com/gtk-rs/gtk-rs-core/commit/b5a4071e439bef2b5eea76c3aa25e5ae84839e34),
merged in [PR 1343](https://github.com/gtk-rs/gtk-rs-core/pull/1343).
The original crate checksum is
`233daaf6e83ae6a12a52055f568f9d7cf4671dabb78ff9560ab6da230ce00ee5`.

Both forward and reverse string iterators use `VariantStrIter::impl_get`, so this
shared change covers `next`, `nth`, `last`, `next_back`, and `nth_back`.

## Compatibility and maintenance

The Tauri GTK 3 dependency chain requires `glib ^0.18`. The advisory's first patched
release is 0.20.0, which cannot satisfy that requirement. The proposed official 0.18
backport ([PR 2009](https://github.com/gtk-rs/gtk-rs-core/pull/2009)) was closed
without merging. This local patch keeps the compatible, real 0.18.5 version and
does not claim to be a new upstream release.

`src-tauri/Cargo.toml` selects this source using `[patch.crates-io]`. The lockfile
must resolve `glib` to this path, with no registry source or registry checksum.
Do not suppress the advisory or change the version solely to satisfy a scanner.
Version-only scanners may continue to flag 0.18.5; the remediation evidence is the
actual upstream patch in this source.

The application supports Windows only. GLib is absent from its active
`x86_64-pc-windows-msvc` dependency graph. Windows builds validate integration;
they do not validate execution of GLib's Linux code. No Linux runtime validation
is claimed for this copy.

Monitor upstream GLib security changes while this patch remains. Remove the local
patch and this directory when Tauri's GTK dependency chain supports a patched
upstream GLib version, then regenerate the lockfile and verify Windows builds.
