---
"@nerima-games/mc-sim": patch
---

The enchanting table now leaves an offer slot `undefined` when the roll selects no enchantment. Before, it returned an offer with an empty `enchantments` array, which applying rejected. This happened to fishing rods and flint and steel on low rolls.

`apply` and `planApply` now fail with `invalid-offer` for treasure enchantments (`mending`, `frost_walker`, `soul_speed`, `swift_sneak`, `binding_curse`, `vanishing_curse`) on books as well as other items, because the table never offers them. Some of these requests succeeded before.
