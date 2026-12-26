---
'@nerima-games/mc-sim': minor
---

The equipment slots and the crafting grid follow Java Edition more closely.

- The off hand holds any stack, whole. It used to refuse everything but single tools and shields.
- An elytra is worn on the chest and a wither skeleton skull on the head. `equipFromInventory` wears one skull and leaves the rest of the stack in its slot. A worn elytra stops at durability 1 instead of breaking.
- `EquipmentService.equip` fails when the slot does not hold the item. It used to succeed without equipping it.
- Every shaped recipe also matches flipped left to right, whatever its `assumeSymmetry` says.
- `isEquipmentItem` and `isEquipmentItemForSlot` accept items without durability, so the `ValidEquipmentItem` type is gone. Use `EquipmentItem`.
