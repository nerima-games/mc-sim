# Worldgen 0.9.2 version 3 fixture

`worldgen-0.9.2-v3-envelope.json.gz` was written by mc-worldgen 0.9.2 with mc-kernel 0.17.0 and mc-save 0.8.0, the dependencies of mc-sim 0.12.0. The generator reads `worldgen-v3-envelope.json.gz` and writes it again through the old version's `CHUNK_FORMAT` and mc-save. Both gzip files are byte-for-byte identical. The fixture includes a non-default sticky-piston state and structure metadata.

To reproduce it, copy `generate-worldgen-0.9.2.mjs` into a scratch directory with these exact dependencies: `@nerima-games/mc-worldgen@0.9.2`, `@nerima-games/mc-kernel@0.17.0`, `@nerima-games/mc-save@0.8.0`, and `effect@4.0.5`. Run the copied script with the input and output file paths as its two arguments. It checks the resolved worldgen version and prints `mc-worldgen 0.9.2: version=3, bytes=997`. Node.js 26.5.0 produced a byte-for-byte match with `cmp`; other zlib versions may encode the same data differently.
