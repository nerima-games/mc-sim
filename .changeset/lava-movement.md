---
"@nerima-games/mc-sim": patch
---

The player movement stage now treats lava as a fluid, after Java Edition's `travelInLava`: horizontal speed is multiplied by 0.5 each tick with a flat 0.02 acceleration, jump swims up, and the fall distance is halved each tick spent in lava. Before, a body walked through lava as if it were air.
