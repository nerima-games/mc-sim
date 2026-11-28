---
"@nerima-games/mc-sim": patch
---

Clear the tracked fall distance and publish no landing impact while the player overlaps water or a ladder, as vanilla does. The check uses block ids through `blockIdAt` and the `climbable` capability.
