---
"@nerima-games/mc-sim": minor
---

Bump @nerima-games/mc-kernel to 0.18.0, whose block `hardness` is the vanilla destroy time. `breakBlock` now treats a block as unbreakable when its hardness is negative instead of comparing it with the retired 100 and 9000 sentinels. `end_portal`, `nether_portal` and `end_gateway` (all -1) are now blocked as unbreakable, which the old comparison missed. `water` and `lava` (hardness 100) stay breakable.
