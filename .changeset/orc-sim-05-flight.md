---
"@nerima-games/mc-sim": minor
---

Add creative flight to the physics stage: a double jump toggles it while `SimInputPort.setFlightAllowed(true)`, gravity is off while flying, jump and sneak move vertically, and landing ends it. New `SimFrameState.flightAllowed`, `flight` and `jumpTrigger`.
