---
"@nerima-games/mc-sim": minor
---

Add the bonus chest contents and the operation that seeds them. `rollBonusChestSlots` rolls the ten stacks from a `bonus-chest:<seed>:<spawnX>:<spawnZ>` structure id, and `ContainerStorageService.createBonusChestAt` (with `planCreateBonusChestAt`) registers a filled chest at a block address. A chest that already exists is returned as `AlreadyExists` and left unchanged, so reloads and chunk regeneration never refill it. The container snapshot stays at version 3. Wiring the call into world creation stays with the host.

Updates `@nerima-games/mc-worldgen` to 0.10.0, which changes generated ocean kelp and seagrass for every seed.
