---
'@nerima-games/mc-sim': minor
---

Add the public APIs mx-ui needs for the death screen and HUD: a typed `DeathCause` discriminated union (`killer` on `Mob`/`Player`, fall `height` on `Fall`) plus dropped-item despawn math (`DROPPED_ITEM_DESPAWN_TICKS` = 6000 ticks) in `domain/death.ts`; a `SettingsService.changes` stream that emits the settings value on each successful mutation; and a standalone `GoalProgressService` publish/subscribe channel whose `GoalId` is a neutral branded string, because `mx-gameplay` owns the goal ids.
