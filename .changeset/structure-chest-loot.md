---
"@nerima-games/mc-sim": minor
---

Add `rollStructureLootSlots`, which rolls the contents of the chests in 22 named structures from the chest name and a `<structureId>:<x>:<y>:<z>` seed. Requires `@nerima-games/mc-kernel` 0.21.0.

The tables follow the Java Edition 26.3 loot tables. Where 26.3 has nothing to follow, the values were chosen for this package:

- `ocean-monument`: the items, weights, counts and roll counts have no external source.
- `swamp-hut`: items and weights are the witch's drops, but the roll count of 3 to 5 has no external source.
- `trail-ruins`: weights are those of the trail ruins archaeology table, but the roll count of 3 to 6 has no external source.
