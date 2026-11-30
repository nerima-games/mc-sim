import { describe, expect, it } from '@effect/vitest'
import { Schema } from 'effect'
import { EntityId, SimulationTick } from '@nerima-games/mc-kernel'
import {
  DeathCause,
  DeathCauseSchema,
  DROPPED_ITEM_DESPAWN_TICKS,
  FallHeight,
  PlayerName,
  droppedItemDespawnDeadline,
  droppedItemRemainingTicks,
  isDeathCause,
  type DeathCause as DeathCauseValue,
} from '../src/domain/death'

const mob = EntityId('e:1')
const steve = PlayerName('Steve')
const height = FallHeight(12)

const roundTrip = (cause: DeathCauseValue): void => {
  const encoded = Schema.encodeSync(DeathCauseSchema)(cause)
  expect(Schema.decodeUnknownSync(DeathCauseSchema)(encoded)).toEqual(cause)
}

const rejects = (value: unknown): void => {
  expect(() => Schema.decodeUnknownSync(DeathCauseSchema)(value)).toThrow()
}

describe('DeathCause constructors', () => {
  it('builds every variant with its payload', () => {
    expect(DeathCause.mob(mob)).toEqual({ _tag: 'Mob', killer: mob })
    expect(DeathCause.player(steve)).toEqual({ _tag: 'Player', killer: steve })
    expect(DeathCause.fall(height)).toEqual({ _tag: 'Fall', height })
    expect(DeathCause.drown()).toEqual({ _tag: 'Drown' })
    expect(DeathCause.starve()).toEqual({ _tag: 'Starve' })
    expect(DeathCause.lava()).toEqual({ _tag: 'Lava' })
    expect(DeathCause.fire()).toEqual({ _tag: 'Fire' })
    expect(DeathCause.explosion()).toEqual({ _tag: 'Explosion' })
    expect(DeathCause.void()).toEqual({ _tag: 'Void' })
  })

  it('carries the killer only on Mob and Player', () => {
    expect('killer' in DeathCause.mob(mob)).toBe(true)
    expect('killer' in DeathCause.player(steve)).toBe(true)
    expect('killer' in DeathCause.fall(height)).toBe(false)
    expect('killer' in DeathCause.drown()).toBe(false)
    expect('killer' in DeathCause.starve()).toBe(false)
    expect('killer' in DeathCause.lava()).toBe(false)
    expect('killer' in DeathCause.fire()).toBe(false)
    expect('killer' in DeathCause.explosion()).toBe(false)
    expect('killer' in DeathCause.void()).toBe(false)
  })

  it('omits killer when no argument is given', () => {
    expect(DeathCause.mob()).toEqual({ _tag: 'Mob' })
    expect(DeathCause.player()).toEqual({ _tag: 'Player' })
    expect('killer' in DeathCause.mob()).toBe(false)
    expect('killer' in DeathCause.player()).toBe(false)
  })

  it('carries a fractional fall height through the Fall tag', () => {
    expect(DeathCause.fall(FallHeight(3.5))).toEqual({ _tag: 'Fall', height: 3.5 })
  })
})

describe('DeathCauseSchema', () => {
  it('round-trips every variant through encode/decode', () => {
    roundTrip(DeathCause.mob(mob))
    roundTrip(DeathCause.player(steve))
    roundTrip(DeathCause.fall(height))
    roundTrip(DeathCause.drown())
    roundTrip(DeathCause.starve())
    roundTrip(DeathCause.lava())
    roundTrip(DeathCause.fire())
    roundTrip(DeathCause.explosion())
    roundTrip(DeathCause.void())
  })

  it('round-trips killer-less Mob and Player variants', () => {
    roundTrip(DeathCause.mob())
    roundTrip(DeathCause.player())
    expect(Schema.decodeUnknownSync(DeathCauseSchema)({ _tag: 'Mob' })).toEqual({ _tag: 'Mob' })
  })

  it('encodes brands back to the raw wire shape', () => {
    expect(Schema.encodeSync(DeathCauseSchema)(DeathCause.mob(mob))).toEqual({ _tag: 'Mob', killer: 'e:1' })
    expect(Schema.encodeSync(DeathCauseSchema)(DeathCause.player(steve))).toEqual({ _tag: 'Player', killer: 'Steve' })
    expect(Schema.encodeSync(DeathCauseSchema)(DeathCause.fall(height))).toEqual({ _tag: 'Fall', height: 12 })
  })

  it('rejects malformed causes', () => {
    rejects({ _tag: 'Mob', killer: 7 })
    rejects({ _tag: 'Player', killer: '' })
    rejects({ _tag: 'Player', killer: 42 })
    rejects({ _tag: 'Fall', height: 0 })
    rejects({ _tag: 'Fall', height: Number.NaN })
    rejects({ _tag: 'Fall' })
    rejects({ _tag: 'Nope' })
    rejects({})
    rejects(null)
    rejects('fall')
    rejects({ killer: mob })
  })
})

describe('isDeathCause guard', () => {
  it('accepts valid causes and rejects others', () => {
    expect(isDeathCause(DeathCause.mob(mob))).toBe(true)
    expect(isDeathCause(DeathCause.player(steve))).toBe(true)
    expect(isDeathCause(DeathCause.void())).toBe(true)
    expect(isDeathCause({ _tag: 'Mob' })).toBe(true)
    expect(isDeathCause(null)).toBe(false)
    expect(isDeathCause('fall')).toBe(false)
  })
})

describe('scalar brands', () => {
  it('PlayerName requires a non-blank string', () => {
    expect(PlayerName('Steve')).toBe('Steve')
    expect(PlayerName.is('Steve')).toBe(true)
    expect(PlayerName.is('')).toBe(false)
    expect(PlayerName.is('   ')).toBe(false)
    expect(PlayerName.is(null as never)).toBe(false)
    expect(() => PlayerName('')).toThrow()
    expect(() => PlayerName('   ')).toThrow()
  })

  it('FallHeight requires a finite positive block distance', () => {
    expect(FallHeight(12)).toBe(12)
    expect(FallHeight(0.5)).toBe(0.5)
    expect(FallHeight.is(1)).toBe(true)
    expect(FallHeight.is(0)).toBe(false)
    expect(FallHeight.is(-1)).toBe(false)
    expect(FallHeight.is(Number.NaN)).toBe(false)
    expect(FallHeight.is(Number.POSITIVE_INFINITY)).toBe(false)
    expect(() => FallHeight(0)).toThrow()
    expect(() => FallHeight(-1)).toThrow()
    expect(() => FallHeight(Number.NaN)).toThrow()
    expect(() => FallHeight(Number.POSITIVE_INFINITY)).toThrow()
  })
})

describe('dropped-item despawn deadline', () => {
  it('is 6000 simulation ticks', () => {
    expect(DROPPED_ITEM_DESPAWN_TICKS).toBe(6000)
  })

  it('computes the deadline tick from the death tick', () => {
    expect(droppedItemDespawnDeadline(SimulationTick(100))).toBe(6100)
  })

  it('clamps the deadline at Number.MAX_SAFE_INTEGER', () => {
    expect(droppedItemDespawnDeadline(SimulationTick(Number.MAX_SAFE_INTEGER - 5999))).toBe(Number.MAX_SAFE_INTEGER)
    expect(droppedItemDespawnDeadline(SimulationTick(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER)
  })

  it('counts down from a clamped deadline without throwing', () => {
    expect(
      droppedItemRemainingTicks(SimulationTick(Number.MAX_SAFE_INTEGER), SimulationTick(Number.MAX_SAFE_INTEGER - 1)),
    ).toBe(1)
  })

  it('counts down to zero and clamps past the deadline', () => {
    const deathTick = SimulationTick(100)
    expect(droppedItemRemainingTicks(deathTick, SimulationTick(100))).toBe(6000)
    expect(droppedItemRemainingTicks(deathTick, SimulationTick(3100))).toBe(3000)
    expect(droppedItemRemainingTicks(deathTick, SimulationTick(6100))).toBe(0)
    expect(droppedItemRemainingTicks(deathTick, SimulationTick(7000))).toBe(0)
  })
})
