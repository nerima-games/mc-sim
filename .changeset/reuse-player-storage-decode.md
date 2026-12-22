---
'@nerima-games/mc-sim': patch
---

`WorldCommitCoordinator` decodes a stored player storage once per stored value instead of on every read. It now keeps its own copy of that value, so writing into a committed candidate, a commit delta or a read result no longer changes what the coordinator holds. Stacks that are frozen all the way down are still shared.
