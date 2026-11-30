/**
 * The death screen's cause of death and the despawn deadline of the items
 * dropped on it (S11, UX#9).
 *
 * Three "why did they die" values coexist and are NOT interchangeable:
 *
 * - the kernel's `DamageCause` is a CLOSED literal union carried by
 *   `DomainEvent.EntityDied` (`fall|lava|...|mob|...|void|...`); it has no
 *   killer, no payload, and no room for the death screen's sentence.
 * - `vitals-model.ts`'s `DamageCause` is a FREE branded string written by
 *   `applyDamage` into `Vitals.lastDamageCause` from the caller's string cause.
 * - THIS `DeathCause` is the typed, discriminated tag mx-ui switches on to pick
 *   a sentence. It carries the attacker (`Mob`/`Player`, possibly unknown), the
 *   fall height, and the tag that decides whether a despawn deadline is shown
 *   at all.
 *
 * mx-ui owns the sentence table; this module owns the tag and the expiry math,
 * both pure and clock-free.
 */

import { Brand, Schema } from 'effect'
import {
  EntityIdSchema,
  NonNegativeTickCount,
  SimulationTick,
} from '@nerima-games/mc-kernel'
import type {
  EntityId,
  NonNegativeTickCount as NonNegativeTickCountValue,
  SimulationTick as SimulationTickValue,
} from '@nerima-games/mc-kernel'

/** Display name of the player who killed the victim, in multiplayer. */
export type PlayerName = string & Brand.Brand<'PlayerName'>
export const PlayerName: Brand.Constructor<PlayerName> = Brand.make((value) =>
  typeof value === 'string' && value.trim().length > 0
    ? true
    : `PlayerName must be a non-blank string, received ${String(value)}`,
)

/** Distance fallen that killed the player, in blocks. */
export type FallHeight = number & Brand.Brand<'FallHeight'>
export const FallHeight: Brand.Constructor<FallHeight> = Brand.make((value) =>
  Number.isFinite(value) && value > 0
    ? true
    : `FallHeight must be finite and positive, received ${String(value)}`,
)

export type DeathCause =
  | Readonly<{ _tag: 'Mob'; killer?: EntityId }>
  | Readonly<{ _tag: 'Player'; killer?: PlayerName }>
  | Readonly<{ _tag: 'Fall'; height: FallHeight }>
  | Readonly<{ _tag: 'Drown' }>
  | Readonly<{ _tag: 'Starve' }>
  | Readonly<{ _tag: 'Lava' }>
  | Readonly<{ _tag: 'Fire' }>
  | Readonly<{ _tag: 'Explosion' }>
  | Readonly<{ _tag: 'Void' }>

const PlayerNameSchema: Schema.Codec<PlayerName, string> = Schema.String.pipe(
  Schema.fromBrand('PlayerName', PlayerName),
)
const FallHeightSchema: Schema.Codec<FallHeight, number> = Schema.Finite.pipe(
  Schema.fromBrand('FallHeight', FallHeight),
)

export const DeathCauseSchema: Schema.Codec<DeathCause, unknown> = Schema.Union([
  Schema.TaggedStruct('Mob', { killer: Schema.optionalKey(EntityIdSchema) }),
  Schema.TaggedStruct('Player', { killer: Schema.optionalKey(PlayerNameSchema) }),
  Schema.TaggedStruct('Fall', { height: FallHeightSchema }),
  Schema.TaggedStruct('Drown', {}),
  Schema.TaggedStruct('Starve', {}),
  Schema.TaggedStruct('Lava', {}),
  Schema.TaggedStruct('Fire', {}),
  Schema.TaggedStruct('Explosion', {}),
  Schema.TaggedStruct('Void', {}),
])

export const isDeathCause = (value: unknown): value is DeathCause =>
  Schema.is(DeathCauseSchema)(value)

export const DeathCause: Readonly<{
  mob: (killer?: EntityId) => DeathCause
  player: (killer?: PlayerName) => DeathCause
  fall: (height: FallHeight) => DeathCause
  drown: () => DeathCause
  starve: () => DeathCause
  lava: () => DeathCause
  fire: () => DeathCause
  explosion: () => DeathCause
  void: () => DeathCause
}> = {
  mob: (killer?) => (killer === undefined ? { _tag: 'Mob' } : { _tag: 'Mob', killer }),
  player: (killer?) => (killer === undefined ? { _tag: 'Player' } : { _tag: 'Player', killer }),
  fall: (height) => ({ _tag: 'Fall', height }),
  drown: () => ({ _tag: 'Drown' }),
  starve: () => ({ _tag: 'Starve' }),
  lava: () => ({ _tag: 'Lava' }),
  fire: () => ({ _tag: 'Fire' }),
  explosion: () => ({ _tag: 'Explosion' }),
  void: () => ({ _tag: 'Void' }),
}

/**
 * Items dropped on death despawn this many simulation ticks later. 6000 ticks
 * is five minutes at the default 20 Hz. The deadline is a tick, not a
 * wall-clock instant, so the countdown freezes while the game is paused (S11).
 */
export const DROPPED_ITEM_DESPAWN_TICKS: NonNegativeTickCountValue = NonNegativeTickCount(6000)

/** The simulation tick at which items dropped on death despawn. */
export const droppedItemDespawnDeadline = (deathTick: SimulationTickValue): SimulationTickValue =>
  // A death tick within 6000 ticks of Number.MAX_SAFE_INTEGER would otherwise
  // overflow the safe-integer range, so clamp to the largest representable tick.
  SimulationTick(Math.min(Number.MAX_SAFE_INTEGER, deathTick + DROPPED_ITEM_DESPAWN_TICKS))

/** Remaining despawn time at `currentTick`, clamped to zero once past the deadline. */
export const droppedItemRemainingTicks = (
  deathTick: SimulationTickValue,
  currentTick: SimulationTickValue,
): NonNegativeTickCountValue =>
  NonNegativeTickCount(Math.max(0, droppedItemDespawnDeadline(deathTick) - currentTick))
