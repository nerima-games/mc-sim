---
"@nerima-games/mc-sim": minor
---

Return effects for the four potion variants that brewing can produce but drinking rejected: swiftness II (Speed II, 90 s), extended swiftness (Speed I, 480 s), healing (Instant Health, 4 HP), and healing II (Instant Health II, 8 HP).

`PotionEffectApplication` gains an `instant_health` variant. Instant effects carry `durationSecs: 0`, matching the kernel effect name and the status-effect application shape used by mx-gameplay. The persistent variants keep the one-second minimum of `FixedDurationSecs`.
