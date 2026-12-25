---
'@nerima-games/mc-sim': minor
---

Leather, gold, diamond and netherite armor can now be worn. Before, only iron armor could: `equipFromInventory` answered `Incompatible` for the other materials, and `validatePlayerStorageSnapshot` rejected a save whose player wore them.

`EquippableItemType` gains these 16 items. A save with such armor in an equipment slot is still rejected by older versions of this package.
