---
'@nerima-games/mc-sim': minor
---

A shield can now be held in the off hand. Before, `equipFromInventory` answered `Incompatible` and `validatePlayerStorageSnapshot` rejected a save whose player held one. `EquippableItemType` gains `shield`, and an anvil repairs one with `oak_planks`.

With mc-kernel 0.23.0 a shield has a durability of 336 and does not stack, so a snapshot with a stack of shields or a shield without durability is rejected. A consumer that persists player or container storage has to migrate those stacks. The same goes for shields inside a carried shulker box: placing a box that holds an old shield answers `InvalidShulkerContents`.
