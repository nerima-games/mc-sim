---
"@nerima-games/mc-sim": minor
---

Let the stage factories run over a `SimFrameState` the caller holds: an optional `state` argument on `makeSimStagesWithPhysics` and `makeControllableSimStagesWithPhysics`, and new `makeSimStagesFor` and `makeSimModuleFor`. A supplied state is checked at construction and rejected with `SimPhysicsConfigError`, whose `field` gains `state`.
