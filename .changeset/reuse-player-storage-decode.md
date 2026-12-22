---
'@nerima-games/mc-sim': patch
---

`WorldCommitCoordinator.snapshot` and `observe` decode a stored player storage once per stored value instead of on every read. Each read returns its own copy, apart from frozen item stacks, which cannot be changed.
