---
'@nerima-games/mc-sim': patch
---

Mobs no longer plan a step up from under a ceiling that is too low for it. The path search checked only the space over the step, so a mob in a passage as high as itself could head for a step it cannot climb. It now needs room for its body one block above where it stands.
