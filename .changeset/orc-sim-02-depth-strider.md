---
"@nerima-games/mc-sim": minor
---

Model horizontal movement in water and let the depth_strider level of the worn boots change it. `movementContextAt` now sets `inFluid` while the body overlaps water, so a held jump key adds the mc-physics fluid ascent. Add `SimInputPort.setFeetItem` and `SimFrameState.feetItem`, and `waterMovementEfficiency` in `src/domain/depth-strider.ts`.
