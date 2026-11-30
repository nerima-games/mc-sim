---
'@nerima-games/mc-sim': minor
---

Add the public APIs mx-ui needs for the death screen, HUD, and ending screen.

- `domain/death.ts`: a typed `DeathCause` discriminated union with an optional `killer?` on `Mob`/`Player` (omitted when the attacker is unknown), fall `height` on `Fall`, and dropped-item despawn math (`DROPPED_ITEM_DESPAWN_TICKS` = 6000 ticks) whose deadline clamps at `Number.MAX_SAFE_INTEGER`.
- `SettingsService.changes`: emits the current value at subscribe time first, then the value after each successful mutation, with the subscription registered atomically with the value read; publishing never blocks (sliding, dropping the oldest entry when a subscriber is full).
- `GoalProgressService`: a publish/subscribe channel whose `GoalId` is a neutral branded string (`mx-gameplay` owns the goal ids); the subscriber buffer is sliding, so a full subscriber drops the oldest notification.
- `domain/statistics.ts`: `END_SCREEN_STATISTIC_KEYS`, the four branded keys for the ending screen (play time seconds, days, blocks mined, deaths).
