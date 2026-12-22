---
"@nerima-games/mc-sim": patch
---

Speed up mob path search by asking the world about each block at most once per search. Routes, failures, node counts, and the order in which blocks are first queried are unchanged.
