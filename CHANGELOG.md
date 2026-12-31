# @nerima-games/mc-sim

## 0.26.0

### Minor Changes

- Expose a player movement prediction based on the simulation's movement step.

## 0.25.0

### Minor Changes

- Count all bookshelf positions in the two-block ring around enchanting tables.
  Return the base level cost and modified selection power separately for enchanting offers.

### Patch Changes

- Fix explosion entity exposure through unobstructed air.

## 0.24.0

### Minor Changes

- Use ray-based block destruction with vanilla blast resistance values. Distinguish air from blocks and expose block ID conversion and blast reach helpers.
  
  Update mc-kernel to 0.26.0 and mc-worldgen to 0.17.0. The chunk save format advances from version 3 to version 4; version 3 chunks remain readable through migration.

## 0.23.0

### Minor Changes

- The equipment slots and the crafting grid follow Java Edition more closely.

  - The off hand holds any stack, whole. It used to refuse everything but single tools and shields.
  - An elytra is worn on the chest and a wither skeleton skull on the head. `equipFromInventory` wears one skull and leaves the rest of the stack in its slot. A worn elytra stops at durability 1 instead of breaking.
  - `EquipmentService.equip` fails when the slot does not hold the item. It used to succeed without equipping it.
  - Every shaped recipe also matches flipped left to right, whatever its `assumeSymmetry` says.
  - `isEquipmentItem` and `isEquipmentItemForSlot` accept items without durability, so the `ValidEquipmentItem` type is gone. Use `EquipmentItem`.

### Patch Changes

- Complete smelting when floating-point accumulation lands within one machine epsilon of the recipe duration.

## 0.22.0

### Minor Changes

- Players climb a ladder only while they jump or press against a wall, as in Java. Walking forward used to climb from anywhere on a ladder, which lifted a sneaking player off a block with a ladder on it and let them fall past its edge. This comes with mc-physics 0.7.0; override both packages together, because players cannot climb by walking on mc-physics 0.7.0 with an older mc-sim.

## 0.21.1

### Patch Changes

- Mobs no longer plan a step up from under a ceiling that is too low for it. The path search checked only the space over the step, so a mob in a passage as high as itself could head for a step it cannot climb. It now needs room for its body one block above where it stands.

## 0.21.0

### Minor Changes

- A shield can now be held in the off hand. Before, `equipFromInventory` answered `Incompatible` and `validatePlayerStorageSnapshot` rejected a save whose player held one. `EquippableItemType` gains `shield`, and an anvil repairs one with `oak_planks`.

  With mc-kernel 0.23.0 a shield has a durability of 336 and does not stack, so a snapshot with a stack of shields or a shield without durability is rejected. A consumer that persists player or container storage has to migrate those stacks. The same goes for shields inside a carried shulker box: placing a box that holds an old shield answers `InvalidShulkerContents`.

## 0.20.1

### Patch Changes

- The enchanting table now offers enchantments for axes, stone and wooden shovels, gold and netherite tools, and leather, gold and netherite armor. `itemEnchantabilityOf` answered 0 for them; it now answers the value of vanilla 26.3. Structure chests hold what they held before.

## 0.20.0

### Minor Changes

- Leather, gold, diamond and netherite armor can now be worn. Before, only iron armor could: `equipFromInventory` answered `Incompatible` for the other materials, and `validatePlayerStorageSnapshot` rejected a save whose player wore them.
  
  `EquippableItemType` gains these 16 items. A save with such armor in an equipment slot is still rejected by older versions of this package.

## 0.19.0

### Minor Changes

- The enchanting table now offers, and accepts in an apply request, only the enchantments whose primary items include the item. Iron helmets, leggings and boots no longer get `thorns`; an anvil still puts it on them.

  Diamond armor, diamond shovels and iron shovels can now be enchanted at the table.

- Add `rollStructureLootSlots`, which rolls the contents of the chests in 22 named structures from the chest name and a `<structureId>:<x>:<y>:<z>` seed. Requires `@nerima-games/mc-kernel` 0.21.0 and `@nerima-games/mc-worldgen` 0.12.0.

  The new kernel also changes two things this package re-exports: the `awkward_potion` plus `glowstone_dust` healing recipe is gone, and helmet, armor and tool enchantments now apply to every material the game allows.

  The tables follow the Java Edition 26.3 loot tables. Where 26.3 has nothing to follow, the values were chosen for this package:

  - `ocean-monument`: the items, weights, counts and roll counts have no external source.
  - `swamp-hut`: items and weights are the witch's drops, but the roll count of 3 to 5 has no external source.
  - `trail-ruins`: weights are those of the trail ruins archaeology table, but the roll count of 3 to 6 has no external source.

### Patch Changes

- The enchanting table now leaves an offer slot `undefined` when the roll selects no enchantment. Before, it returned an offer with an empty `enchantments` array, which applying rejected. This happened to fishing rods and flint and steel on low rolls.

  `apply` and `planApply` now fail with `invalid-offer` for treasure enchantments (`mending`, `frost_walker`, `soul_speed`, `swift_sneak`, `binding_curse`, `vanishing_curse`) on books as well as other items, because the table never offers them. Some of these requests succeeded before.

- The player movement stage now treats lava as a fluid, after Java Edition's `travelInLava`: horizontal speed is multiplied by 0.5 each tick with a flat 0.02 acceleration, jump swims up, and the fall distance is halved each tick spent in lava. Before, a body walked through lava as if it were air.

## 0.18.2

### Patch Changes

- Reading stored player storage copies it several times faster.

## 0.18.1

### Patch Changes

- `WorldCommitCoordinator` decodes a stored player storage once per stored value instead of on every read. It now keeps its own copy of that value, so writing into a committed candidate, a commit delta or a read result no longer changes what the coordinator holds. Stacks that are frozen all the way down are still shared.

- Speed up mob path search by asking the world about each block at most once per search. Routes, failures, node counts, and the order in which blocks are first queried are unchanged.

## 0.18.0

### Minor Changes

- Remove `create` and `restore` from `MapServiceApi`. Add `ownerId` as the first argument to `makeMapService`; its read and exploration operations now require `WorldCommitCoordinator`.
- Store the authoritative map ledger in a world commit owner. Export `makeMapLedgerRegistration` and `MapLedgerSchema` for registering and reading that owner.
- Use `planCreate` and `planExplore` to produce plans for world commits, allowing map creation and inventory consumption to commit together.

## 0.17.0

### Minor Changes

- Publish the map ledger and world spawn APIs, including their snapshot schemas, from the package root. Legacy v3 save migration restores the world spawn as unknown when a world spawn registration is supplied.

### Patch Changes

- Add a persistent world spawn service with an explicit unknown state.

- Add a persistent map ledger and exploration service.

- Update vulnerable Vite and semver dependencies.

## 0.16.0

### Minor Changes

- Add the bonus chest contents and the operation that seeds them. `rollBonusChestSlots` rolls the ten stacks from a `bonus-chest:<seed>:<spawnX>:<spawnZ>` structure id, and `ContainerStorageService.createBonusChestAt` (with `planCreateBonusChestAt`) registers a filled chest at a block address. A chest that already exists is returned as `AlreadyExists` and left unchanged, so reloads and chunk regeneration never refill it. The container snapshot stays at version 3. Wiring the call into world creation stays with the host.
  
  Updates `@nerima-games/mc-worldgen` to 0.10.0, which changes generated ocean kelp and seagrass for every seed.

- - Add player-owned ender storage, shulker item conversion, and statistics integration helpers.
  - Add `ShulkerNestingForbidden` to container transfer and move results, and reject shulker boxes inside shulker boxes.
  - Add four required members to `ContainerStorageServiceApi` for ender access and shulker planning.
  - Accept a matching `components.maxDamage` in `isValidDurabilityForStack`.

- Return effects for the four potion variants that brewing can produce but drinking rejected: swiftness II (Speed II, 90 s), extended swiftness (Speed I, 480 s), healing (Instant Health, 4 HP), and healing II (Instant Health II, 8 HP).
  
  `PotionEffectApplication` gains an `instant_health` variant. Instant effects carry `durationSecs: 0`, matching the kernel effect name and the status-effect application shape used by mx-gameplay. The persistent variants keep the one-second minimum of `FixedDurationSecs`. Consumers that treat a drink outcome only as a persistent effect need a follow-up before adopting this version. mx-gameplay's drink path must route `instant_health` to its instant-effect processing so the bottle is still consumed and the heal is applied.

### Patch Changes

- Speed up mob pathfinding while preserving search results.

## 0.15.0

### Minor Changes

- Add the public APIs mx-ui needs for goal progress events and settings updates.

  - `GoalProgressService`: a publish/subscribe channel whose `GoalId` is a neutral branded string (`mx-gameplay` owns the goal ids). A bounded subscriber makes `publish` wait for space instead of dropping events, delivery keeps publish order, and a new subscriber receives no history from before it subscribed.
  - `SettingsService.changes`: emits the current value at subscribe time first, then the value after each successful mutation, with the subscription registered atomically with the value read. Once the permit is acquired, the state update and the notification are uninterruptible. Publishing never blocks: the stream is sliding, so a full subscriber drops its oldest entry.

### Patch Changes

- Allow crafting previews and inventory updates to use a recipe matching context, including the crafting station.

## 0.14.0

### Minor Changes

- Model horizontal movement in water and let the depth_strider level of the worn boots change it. `movementContextAt` now sets `inFluid` while the body overlaps water, so a held jump key adds the mc-physics fluid ascent. Add `SimInputPort.setFeetItem` and `SimFrameState.feetItem`, and `waterMovementEfficiency` in `src/domain/depth-strider.ts`.

- Add creative flight to the physics stage: a double jump toggles it while flight is allowed by running `SimInputPort.setFlightAllowed(true)`, gravity is off while flying, jump and sneak move vertically, and landing ends it. New `SimFrameState.flightAllowed`, `flight` and `jumpTrigger`.

- Let the stage factories run over a `SimFrameState` the caller holds: an optional `state` argument on `makeSimStagesWithPhysics` and `makeControllableSimStagesWithPhysics`, and new `makeSimStagesFor` and `makeSimModuleFor`. A supplied state is validated at construction; a state that is not a record, or whose fields are not the expected Refs and values, is rejected with `SimPhysicsConfigError` with `field: 'state'`.

## 0.13.0

### Minor Changes

- Bump @nerima-games/mc-kernel to 0.18.0, whose block `hardness` is the vanilla destroy time. `breakBlock` now treats a block as unbreakable when its hardness is negative instead of comparing it with the retired 100 and 9000 sentinels. `end_portal`, `nether_portal` and `end_gateway` (all -1) are now blocked as unbreakable, which the old comparison missed. `water` and `lava` (hardness 100) stay breakable.

- Bump @nerima-games/mc-worldgen to 0.9.2.

- Move the player through mc-physics `applyMovementInput`, `stepBody` and `applyMovementFriction`. Horizontal velocity now carries over between ticks (acceleration and friction instead of an instant `walkSpeed`), and `SimFrameState.velocity` holds the velocity after friction. Add `SimInputPort.setSneakIntent` and `SimFrameState.sneakIntent`: sneaking slows the player and stops them at ledges. Ice, soul sand and ladders take effect when `SimPhysicsConfig.resolve` provides `blockIdAt`.

### Patch Changes

- Clear the tracked fall distance and publish no landing impact while the player overlaps water or a ladder, as vanilla does. The check uses block ids through `blockIdAt` and the `climbable` capability.

- Let `makeTickService` take an optional maximum catch-up tick count. It defaults to `MAX_CATCH_UP_TICKS` (5), so existing callers are unchanged.

## 0.12.0

### Minor Changes

- Bump @nerima-games/mc-worldgen to 0.9.2.

## 0.11.1

### Patch Changes

- Bump `@nerima-games/mc-worldgen` to 0.9.1. Generated output is unchanged; generation is faster.

## 0.11.0

### Minor Changes

- Block writes preserve explicit block states and apply kernel defaults when state is omitted. Replicated block deltas include canonical state, and persisted chunks retain it across unload and reload.

- Settings validation now rejects unknown fields and returns schema failures for invalid saved values.

- mc-sim uses mc-kernel 0.17.0 data for vanilla crafting, brewing, smelting, fuel, and enchantment costs. The vanilla brewing table has eight recipes, and the four-recipe starter table remains available for focused fixtures. The package adds anvil and tick-based furnace services and derives enchantment offers from nearby bookshelf power.

## 0.10.0

### Minor Changes

- Add a reusable fixed-step 20 TPS tick service. Each registered stage receives a 0.05-second delta in registration order on every tick.
- Set the fresh-world day length to 1,200 seconds. Emit regeneration every 0.5 seconds when the player is injured, hunger is full, and saturation is positive; otherwise use the 4-second food tick. Strictly validate difficulty, FOV, render distance, UI scale, reduced motion, and color vision correction, defaulting only omitted fields.
- Add deterministic, budgeted A* mob pathfinding and fixed 20 Hz movement through `mc-physics`, with hazard-aware routes and bounded replanning.

## 0.9.0

### Minor Changes

- Pin mc-physics 0.5.0, mc-save 0.7.0, and mc-worldgen 0.8.0.

## 0.8.0

### Minor Changes

- Pin `@nerima-games/mc-kernel` to 0.14.0 and validate advancement IDs against its vanilla catalog at runtime, returning a typed schema error for unknown IDs.

## 0.7.1

### Patch Changes

- Keep hopper cooldown advancing while powered without transferring items.

## 0.7.0

### Minor Changes

- Update the mc-kernel dependency to 0.12.0.

- Add public `WorldCommitPlanFragment` and `mergeWorldCommitPlans` APIs for combining owner changes and block edits in one coordinator commit, with typed failures for conflicting revisions, owners, positions, or dimensions. Hopper, container, brewing, fishing, and enchantment-table services expose plan APIs while keeping their stateful operations as commit wrappers. The new plan operations cover enchantment application, potion drinking, fishing cancellation, and elapsed fishing progression.

## 0.6.0

### Minor Changes

- Use `effect` 4 and align mc-sim's direct `@nerima-games/mc-kernel` dependency to 0.11.0, so consumers using mc-sim with mc-worldgen 0.7.0 share the same branded kernel types. The public `itemStack` API uses the kernel's branded `ItemType` and returns a typed `Result`; player and container snapshot validation returns `ItemStackFailure` for invalid stacks. Simulation output remains deterministic for identical inputs.

- Add item and station state services and a deterministic core tick. Validate state transitions before persistence. Export Effect Schemas for public operation results, including statistics, vitals, and wither transitions.

- Add `WorldCommitCoordinator.commitFromSnapshot` for snapshot-derived commits and atomic block writes for hopper, bucket, and TNT transactions. TNT detonation commits identify a stored plan by TNT id and plan revision. Block-reader exceptions return a typed failure without changing world state.


### Patch Changes

- Calculate fixed-step interpolation fractions using the configured tick duration. This corrects fractions for custom durations; default-duration output is unchanged.

## 0.5.1

### Patch Changes

- [#38](https://github.com/nerima-games/mc-sim/pull/38) [`2664f01`](https://github.com/nerima-games/mc-sim/commit/2664f01ac6784ef2916c0859a770d22872b486fc) Thanks [@takeokunn](https://github.com/takeokunn)! - Avoid allocating a per-frame intermediate array when the fixed-step game loop advances physics substeps.

## 0.5.0

### Minor Changes

- [#33](https://github.com/nerima-games/mc-sim/pull/33) [`42ba2a5`](https://github.com/nerima-games/mc-sim/commit/42ba2a58fc3c9c022c87ed0c0187d5e77f55acc0) Thanks [@takeokunn](https://github.com/takeokunn)! - Migrate to the public contracts of `mc-kernel` 0.8.0, `mc-physics` 0.3.0, and `mc-save` 0.5.0.

  - Inventory `ItemStack` now uses the kernel-owned canonical shape (`item` / `count` / `components`), and `itemStack`, `maxStackCountForItem`, and `addItemStack` delegate to the kernel types and implementations. Empty slots are `undefined`; `count: 0`, unresolved component patches, and durability sidecars are not part of the public stack shape.
  - `TimeServiceApi.dayLengthSecs` changes from `Effect.Effect<number>` to `Effect.Effect<FixedDurationSecs>`. `Dimension` is owned by `mc-kernel` rather than `mc-worldgen`. `Statistics`, `StatisticKey` / `AchievementId`, vehicle types and IDs, and block-interaction decision types are re-exported from kernel-owned types. Crop, player, save coordinator, and vehicle dimension arguments use the same kernel type.
  - The `save` wire schema is now version 3 and stores canonical `ItemStack` `components`. v1 / v2 envelopes and legacy stack shapes without components are rejected with `SaveDecodeError` rather than being implicitly repaired. Player, container, and equipment snapshots also reject the legacy `{ item, count }` shape.
  - Container snapshots are version 3 with the required components shape; v1 / v2 snapshots are rejected as typed `Invalid` without migration.

  This changes the public types and save format in 0.x and is therefore a minor release. The release declaration covers 13 files: `application/game-loop.d.ts`, `application/inventory-interaction.d.ts`, `application/player-service.d.ts`, `application/save-coordinator.d.ts`, `application/time-service.d.ts`, `application/vehicle-service.d.ts`, `domain/block-interaction.d.ts`, `domain/crop.d.ts`, `domain/frame-timing.d.ts`, `domain/inventory.d.ts`, `domain/save-data.d.ts`, `domain/statistics.d.ts`, and `domain/vehicle.d.ts`.

- [#34](https://github.com/nerima-games/mc-sim/pull/34) [`6024b4f`](https://github.com/nerima-games/mc-sim/commit/6024b4ff47e7e64d67986342b4400f1dde06b801) Thanks [@takeokunn](https://github.com/takeokunn)! - Replace variable frame advancement with a branded fixed-step accumulator, kernel SimulationTick tracking, bounded catch-up, pause/resume controls, interpolation diagnostics, and overload reporting. Each 0.05-second tick runs two 0.025-second physics substeps. Remove the internal `domain/frame-timing` forwarder; root frame-timing names remain available as direct kernel re-exports, so consumers using the package root are unaffected while deep imports must migrate.

- [#35](https://github.com/nerima-games/mc-sim/pull/35) [`bb1af8a`](https://github.com/nerima-games/mc-sim/commit/bb1af8a17b666f675644d41e51b62cc7b24da3a4) Thanks [@takeokunn](https://github.com/takeokunn)! - Require `@nerima-games/mc-worldgen` 0.5.0 and migrate dimension and chunk fixtures to the owning kernel and widened chunk block buffer. Add R-C5 explosion-planning and fixed-step game-loop workloads to `pnpm bench` with a committed baseline and workload regression gate.

### Patch Changes

- [#32](https://github.com/nerima-games/mc-sim/pull/32) [`af6166f`](https://github.com/nerima-games/mc-sim/commit/af6166fec57122637037ce975f192c92ae599846) Thanks [@takeokunn](https://github.com/takeokunn)! - Enforce the no-type-assertion source gate and synchronize the public API documentation with the implemented services.

## 0.4.2

### Patch Changes

- [#22](https://github.com/nerima-games/mc-sim/pull/22) [`1e6cdbb`](https://github.com/nerima-games/mc-sim/commit/1e6cdbbaa0675b6d7e891fde680d601332e4831e) Thanks [@takeokunn](https://github.com/takeokunn)! - Align internal pins to the current published versions
  
  - `@nerima-games/mc-physics` to 0.2.2
  - `@nerima-games/mc-worldgen` to 0.3.2
  Each of these upstream releases contained a pin change and no source change,
  so no behaviour moves with this bump.

## 0.4.1

### Patch Changes

- [#20](https://github.com/nerima-games/mc-sim/pull/20) [`cca2b2a`](https://github.com/nerima-games/mc-sim/commit/cca2b2a8dc434f7b8757f96383f8035aafc0491d) Thanks [@takeokunn](https://github.com/takeokunn)! - Pin mc-save 0.4.1 and mc-worldgen 0.3.1. mc-save 0.4.0 added an `undefinedFieldsAsNull` codec for named top-level fields; mc-sim's own inventory-slot `undefined` sentinel is an array element, a shape that codec explicitly does not cover, and no code in this repo currently converts `Inventory.slots` into `SimulationSave.player.inventory` — the save-boundary type already declares that field as `T | null` on both sides, so no boundary code changed here. mc-worldgen 0.3.0 dropped its local `portal-frame` duplicate in favor of re-exporting from `@nerima-games/mc-kernel`; mc-sim only imports `Dimension`, `Chunk`, and `chunkSnapshotOf` from mc-worldgen, none of which moved, so no call sites changed. No source changes were required beyond the two pins.

## 0.4.0

### Minor Changes

- [#18](https://github.com/nerima-games/mc-sim/pull/18) [`0a476e2`](https://github.com/nerima-games/mc-sim/commit/0a476e27b636da89176f07bbf8bbaa09ce91f193) Thanks [@takeokunn](https://github.com/takeokunn)! - Adopt the kernel settings domain and delete this package own copy. The service method is renamed rebindKey to signal the new conflict-swap semantics; audio now defaults on, and a malformed value normalises to the default rather than to off.

## 0.3.0

### Minor Changes

- [#16](https://github.com/nerima-games/mc-sim/pull/16) [`6a3a2e6`](https://github.com/nerima-games/mc-sim/commit/6a3a2e69b4fd82b70b84fa85d317917023cbf2bc) Thanks [@takeokunn](https://github.com/takeokunn)! - Add the save coordinator (debounced writes with generation-consistent snapshot retry, at most one publish in flight) and the placement-consumption rule, both brought down from the composing app. The coordinator now takes its next batch and clears its running flag in one atomic update, closing a window where a request arriving between those two steps was lost.

### Patch Changes

- [#15](https://github.com/nerima-games/mc-sim/pull/15) [`6f50987`](https://github.com/nerima-games/mc-sim/commit/6f5098749dfc84cc13b3fd2580695c69c2b62ddf) Thanks [@takeokunn](https://github.com/takeokunn)! - Complete the org toolchain devDependency pin set: knip 6.33.0 (its verify gate arrives in Wave 3; the pin belongs to the Wave 0 table) plus @effect/vitest 0.30.0 where it was missing.

## 0.2.1

### Patch Changes

- [#13](https://github.com/nerima-games/mc-sim/pull/13) [`a476ff4`](https://github.com/nerima-games/mc-sim/commit/a476ff4412110e9b18e8902e45b196886a0b1826) Thanks [@takeokunn](https://github.com/takeokunn)! - Pin mc-physics 0.2.1, whose tsc-emitted declarations restore the projectile API types that 0.2.0's bundled d.ts dropped; consumers type-checking mc-sim's declarations against mc-physics no longer see missing exports.

## 0.2.0

### Minor Changes

- [`942bf64`](https://github.com/nerima-games/mc-sim/commit/942bf64403c3469e0a1b92d9174d73b8ce3a828d) Thanks [@takeokunn](https://github.com/takeokunn)! - Adopt `@nerima-games/mc-physics@0.2.0` (`@nerima-games/mc-kernel@0.5.0`) and retire the
  forked explosion, Primed TNT, and Arrow-projectile implementations in favour of named
  re-exports from physics, ending the manual-sync obligation the deltaTime clamp constants
  carried (`docs/design-notes.md` DN-03).
  
  **Breaking changes** (0.x, hence a minor bump rather than major):
  
  - `planExplosion` / `applyExplosionPlan` / `planPrimedTnt` / `applyPrimedTntPlan` produce
    different destruction patterns for the same seed: the xorshift-based block-destruction
    hash is replaced by kernel's `Math.sin`-based hash. Any saved seed relied on for a
    reproducible blast shape will now destroy a different set of blocks.
  - `planExplosion` / `applyExplosionPlan` drop their `<S>` / `<E, R>` generics
    (`ExplosionRequest<S>`, `ExplosionCommit<E, R>`) and become non-generic.
  - The `commit` callback passed to `applyExplosionPlan` and `applyPrimedTntPlan` is now a
    plain synchronous function returning `void`, not an `Effect.Effect<void, E, R>`, and has
    no typed failure channel (the old Effect's `E`). Callers invoke it directly inside their
    own transaction (e.g. `Ref.modify`) instead of `yield*`-ing it. `commit` must not throw;
    a caller whose commit can fail should wrap its own call to `commit` in `try`/`catch`
    rather than relying on a channel that no longer exists.
  - `PrimedTntState`'s discriminant field changes from `_tag: 'Primed' | 'Detonated'` to
    `kind: 'primed' | 'detonated'`.
  - `primeTnt`'s `fuseSecs` parameter becomes optional, defaulting to
    `DEFAULT_TNT_FUSE_SECS` (4 seconds).
  - `domain/projectile.ts` removes the Arrow-specific surface (`launchArrow`, `stepArrow`,
    `Arrow`, `ArrowLaunch`) in favour of physics's profile-injected
    `launchProjectile` / `stepProjectile`, `Projectile`, `ProjectileLaunch`, and the
    `ARROW_PROFILE` / `SNOWBALL_PROFILE` / `EGG_PROFILE` / `TRIDENT_PROFILE` profile
    constants. `ProjectileStep`'s `arrow` field is renamed to `projectile`.
    `raycastArrowBlock` is unaffected by this migration and stays as-is.
  - `ExplosionEntityEffect.id` (produced by `planExplosion`/`applyExplosionPlan`, including
    the explosion an ignited TNT triggers) is now a plain `string`, not mc-sim's branded
    `EntityId`. A caller that passes `effect.id` into `EntityManagerApi.despawn` or `.find`
    must re-brand it first with `EntityId(effect.id)` (`src/domain/entity-types.ts`); those
    methods still require `EntityId` (`src/application/entity-manager.ts`).
  - `SimPhysicsConfig.resolve` (`= @nerima-games/mc-physics`'s `ResolveOptions`,
    `src/stages/registration.ts`) drops `isBlockSolid` in favour of a required
    `blockPropertiesAt` plus an optional `blockShapeAt`. A host's own `isBlockSolid`
    predicate should move into `blockShapeAt` (see `test/stage-registration.test.ts` for the
    migrated fixture); once `blockShapeAt` is supplied it fully governs a cell and no longer
    falls through to `blockPropertiesAt` on a `null` shape.
  - If a host persists `PrimedTntState` (e.g. as part of a TNT entity's saved behaviour),
    that saved data needs a migration from `_tag: 'Primed' | 'Detonated'` to
    `kind: 'primed' | 'detonated'` before it can be loaded against 0.2.0.
  
  `domain/frame-timing.ts`'s clamp constants and functions now forward to physics's
  `MIN_DELTA_SECS` / `MAX_DELTA_SECS` / `FIRST_FRAME_DELTA_SECS` / `clampDeltaTime` /
  `deltaTimeBetween` instead of hand-copying them; `frameDeltaLossSecs` /
  `frameDeltaLossBetween` remain mc-sim-specific. `stages/registration.ts` adopts physics's
  `advanceFallTracking` / `FallTrackingState` in place of its inline fall-tracking copy, with
  no change to the public `LandingImpact` contract (public-api.md §4.2).

- [#11](https://github.com/nerima-games/mc-sim/pull/11) [`99cffbf`](https://github.com/nerima-games/mc-sim/commit/99cffbfbdda2e1d425ac19baff5351ab08b4ab4e) Thanks [@takeokunn](https://github.com/takeokunn)! - Toolchain frozen to org pin set (TypeScript 7.0.2, vitest 4.1.11, effect 3.22.1, node 24, pnpm 11.24.0); build switched to tsc emit; release workflow added
  mc-save 0.3.0: the v1→v2 save migration is removed; saves must be at the current format version

## 0.1.42

### Patch Changes

- [`a181cf3`](https://github.com/nerima-games/mc-sim/commit/a181cf36d1626528b4cce8fa60e1a6866361eefa) Thanks [@takeokunn](https://github.com/takeokunn)! - Add the shapeless Eye of Ender recipe to the shared starter recipe table.

- [`c921de9`](https://github.com/nerima-games/mc-sim/commit/c921de9c3be5659c306245e9e3c20e3c8535dacc) Thanks [@takeokunn](https://github.com/takeokunn)! - Expose projectile simulation primitives through the public API.

- [`60b72e4`](https://github.com/nerima-games/mc-sim/commit/60b72e4ebd6be357d1dd9c81e42d08e99f45bc59) Thanks [@takeokunn](https://github.com/takeokunn)! - Migrate repository layout and tooling onto the nerima-games org standard:

  - Move `index.ts` / `domain/` / `application/` / `stages/` under `src/` (`apps/` stays outside `src/`, at repo root).
  - Remove the `api-lock.md` snapshot/diff mechanism (`scripts/api-lock.ts`, `test/api-lock.test.ts`, `api:check`/`api:update`); breaking-change review is now human-only (API_STANDARD.md §3-4).
  - Remove `scripts/check-dependency-whitelist.ts` and its test; cross-repo dependency boundaries are now enforced via `.oxlintrc.json`'s `no-restricted-imports`.
  - Add `@nerima-games/mc-save` and `@nerima-games/mc-worldgen` to `dependencies`, matching the Tier2 graph declared in DEPENDENCY_POLICY.md and this repository's own `docs/architecture.md` (previously undeclared, though not yet imported directly — both are consumed today through provisional local mirrors pending their publication).
  - Enable the 99%-on-4-metrics coverage gate (`vitest.config.ts` thresholds) as a required, separate CI step (`pnpm test:coverage`), per TEST_STANDARD.md §3. Real measured coverage is below threshold on all 4 metrics; this is a known, accepted red rather than a deferred rollout.
  - SHA-pin `actions/checkout`, `actions/setup-node`, `actions/upload-artifact` in CI, add `persist-credentials: false`.
  - Add `.github/dependabot.yml` (github-actions + npm, weekly).
  - Add changesets (`@changesets/cli`, `@changesets/changelog-github`) and a `changeset status` CI check.

  No public API surface changed.

- [`2b859e8`](https://github.com/nerima-games/mc-sim/commit/2b859e8810aaa387b140547ac296cb7556828cd9) Thanks [@takeokunn](https://github.com/takeokunn)! - Add bounded primed-TNT fuse planning with one atomic fuse-and-explosion commit boundary.
