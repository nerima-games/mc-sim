---
'@nerima-games/mc-sim': minor
---

Players climb a ladder only while they jump or press against a wall, as in Java. Walking forward used to climb from anywhere on a ladder, which lifted a sneaking player off a block with a ladder on it and let them fall past its edge. This comes with mc-physics 0.7.0; override both packages together, because players cannot climb by walking on mc-physics 0.7.0 with an older mc-sim.
