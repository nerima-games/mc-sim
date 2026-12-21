---
"@nerima-games/mc-sim": minor
---

- Remove `create` and `restore` from `MapServiceApi`. Add `ownerId` as the first argument to `makeMapService`; its read and exploration operations now require `WorldCommitCoordinator`.
- Store the authoritative map ledger in a world commit owner. Export `makeMapLedgerRegistration` and `MapLedgerSchema` for registering and reading that owner.
- Use `planCreate` and `planExplore` to produce plans for world commits, allowing map creation and inventory consumption to commit together.
