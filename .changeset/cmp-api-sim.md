---
'@nerima-games/mc-sim': minor
---

Add the public APIs mx-ui needs for goal progress events and settings updates.

- `GoalProgressService`: a publish/subscribe channel whose `GoalId` is a neutral branded string (`mx-gameplay` owns the goal ids). A bounded subscriber makes `publish` wait for space instead of dropping events, delivery keeps publish order, and a new subscriber receives no history from before it subscribed.
- `SettingsService.changes`: emits the current value at subscribe time first, then the value after each successful mutation, with the subscription registered atomically with the value read. Once the permit is acquired, the state update and the notification are uninterruptible. Publishing never blocks: the stream is sliding, so a full subscriber drops its oldest entry.
