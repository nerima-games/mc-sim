import { describe, expect, it, vi } from '@effect/vitest'
import { Result } from 'effect'
import {
  applyExplosionPlan,
  DEFAULT_EXPLOSION_LIMITS,
  planExplosion as planExplosionResult,
  type ExplosionBlockPosition,
} from '../src/domain/explosion'
import { EntityHealthPoints, EntityId, EntityKind, type Entity } from '../src/domain/entity'
import { PositionAxis, position as coordinatePosition } from '@nerima-games/mc-kernel'

const position = (x: number, y: number, z: number) =>
  coordinatePosition(PositionAxis(x), PositionAxis(y), PositionAxis(z))

const unwrap = <A, E>(result: Result.Result<A, E>): A => {
  if (Result.isFailure(result)) throw result.failure
  return result.success
}
const planExplosion = (request: Parameters<typeof planExplosionResult>[0]) =>
  unwrap(planExplosionResult(request))

const key = ({ x, y, z }: ExplosionBlockPosition): string => `${x},${y},${z}`
const air = () => ({ kind: 'air' as const })
const world = (entries: ReadonlyArray<readonly [string, number]>, unloaded: ReadonlyArray<string> = []) => {
  const cells = new Map(entries)
  const absent = new Set(unloaded)
  return (cell: ExplosionBlockPosition) => absent.has(key(cell))
    ? undefined
    : cells.has(key(cell))
      ? { kind: 'block' as const, resistance: cells.get(key(cell)) ?? 0, destructible: true }
      : air()
}
const entity = (id: string, x: number, y: number, z: number): Entity<null> => ({
  id: EntityId(id),
  kind: EntityKind('test'),
  feetPosition: position(x, y, z),
  healthPoints: EntityHealthPoints(20),
  behaviour: null,
})

describe('planExplosion', () => {
  it('matches the vanilla ray oracle for a seeded block explosion', () => {
    const result = planExplosion({
      center: position(0.5, 0.5, 0.5),
      radius: 4,
      seed: 7,
      blocks: world([['2,0,0', 1], ['0,0,0', 0]]),
      entities: [],
    })
    expect({
      destroyedBlocks: result.destroyedBlocks,
      visitedBlocks: result.visitedBlocks,
      truncated: result.truncated,
      entityEffects: result.entityEffects,
    }).toStrictEqual({
      destroyedBlocks: [{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }],
      visitedBlocks: 999,
      truncated: false,
      entityEffects: [],
    })
  })

  it('matches the origin/main literal oracle for seeded entity exposure', () => {
    const result = planExplosion({
      center: position(0.5, 0.5, 0.5),
      radius: 4,
      seed: 3,
      blocks: world([]),
      entities: [entity('golden:1', 2.5, 0, 0.5)],
    })
    expect(result.entityEffects).toStrictEqual([{
      damage: 7.068801948175713,
      exposure: 0.6666666666666666,
      id: 'golden:1',
      knockback: { x: 0.3203871171272801, y: 0.06407742342545601, z: 0 },
    }])
  })

  it('is deterministic for a seed and lets the seed vary marginal blocks', () => {
    const blocks = world([['5,0,0', 1]])
    const request = { center: position(0.5, 0.5, 0.5), radius: 4, seed: 7, blocks, entities: [] }
    expect(planExplosion(request)).toStrictEqual(planExplosion(request))
    const outcomes = new Set(Array.from({ length: 32 }, (_, seed) =>
      JSON.stringify(planExplosion({ ...request, seed }).destroyedBlocks),
    ))
    expect(outcomes.size).toBeGreaterThan(1)
  })

  it('applies distance falloff and resistance', () => {
    const plan = planExplosion({
      center: position(0.5, 0.5, 0.5), radius: 3, seed: 1,
      blocks: world([['0,0,0', 0], ['2,0,0', 100]]), entities: [],
    })
    expect(plan.destroyedBlocks).toContainEqual({ x: 0, y: 0, z: 0 })
    expect(plan.destroyedBlocks).not.toContainEqual({ x: 2, y: 0, z: 0 })
  })

  it('uses solid cells as shielding', () => {
    const open = planExplosion({ center: position(0.5, 0.5, 0.5), radius: 5, seed: 2, blocks: world([['3,0,0', 0]]), entities: [] })
    const shielded = planExplosion({ center: position(0.5, 0.5, 0.5), radius: 5, seed: 2, blocks: world([['1,0,0', 20], ['3,0,0', 0]]), entities: [] })
    expect(open.destroyedBlocks).toContainEqual({ x: 3, y: 0, z: 0 })
    expect(shielded.destroyedBlocks).not.toContainEqual({ x: 3, y: 0, z: 0 })
  })

  it('damages and knocks entities away with partial cover reducing exposure', () => {
    const target = entity('e:1', 2.5, 0, 0.5)
    const open = planExplosion({ center: position(0.5, 0.5, 0.5), radius: 4, seed: 3, blocks: world([]), entities: [target] })
    const covered = planExplosion({ center: position(0.5, 0.5, 0.5), radius: 4, seed: 3, blocks: world([['1,0,0', 20]]), entities: [target] })
    expect(open.entityEffects[0]?.damage).toBeGreaterThan(0)
    expect(open.entityEffects[0]?.knockback.x).toBeGreaterThan(0)
    expect(covered.entityEffects[0]?.exposure ?? 0).toBeLessThan(open.entityEffects[0]?.exposure ?? 0)
  })

  it('never crosses or destroys unloaded cells', () => {
    const plan = planExplosion({
      center: position(0.5, 0.5, 0.5), radius: 5, seed: 4,
      blocks: world([['2,0,0', 0]], ['1,0,0']), entities: [entity('e:1', 2.5, 0, 0.5)],
    })
    expect(plan.destroyedBlocks).not.toContainEqual({ x: 2, y: 0, z: 0 })
    expect(plan.entityEffects).toHaveLength(0)
  })

  it('bounds block, ray, and entity work and reports truncation', () => {
    const plan = planExplosion({
      center: position(0.5, 0.5, 0.5), radius: 20, seed: 5, blocks: world([]),
      entities: [entity('e:1', 1, 0, 0), entity('e:2', 2, 0, 0)],
      limits: { maxVisitedBlocks: 7, maxRaySteps: 4, maxAffectedEntities: 1 },
    })
    expect(plan.visitedBlocks).toBe(7)
    expect(plan.entityEffects.length).toBeLessThanOrEqual(1)
    expect(plan.truncated).toBe(true)
  })

  it('bounds entity traversal even when early entities are outside the blast', () => {
    const plan = planExplosion({
      center: position(0.5, 0.5, 0.5), radius: 4, seed: 5, blocks: world([]),
      entities: [entity('outside', 100, 0, 0), entity('inside', 1, 0, 0)],
      limits: { maxAffectedEntities: 1 },
    })
    expect(plan.entityEffects).toHaveLength(0)
    expect(plan.truncated).toBe(true)
  })

  it('shares block reads for a large explosion instead of tracing every target independently', () => {
    let blockReads = 0
    const plan = planExplosion({
      center: position(0.5, 0.5, 0.5), radius: 20, seed: 7,
      blocks: () => {
        blockReads += 1
        return { kind: 'block', resistance: 0, destructible: true }
      },
      entities: [],
    })
    expect(plan.visitedBlocks).toBe(DEFAULT_EXPLOSION_LIMITS.maxVisitedBlocks)
    expect(blockReads).toBeLessThanOrEqual(plan.visitedBlocks + 32)
  })

  it('keeps large explosions deterministic and respects radial shielding', () => {
    const request = {
      center: position(0.5, 0.5, 0.5), radius: 16, seed: 11,
      blocks: world([['7,0,0', 0]]), entities: [], limits: { maxVisitedBlocks: 200_000 },
    }
    const open = planExplosion(request)
    const targetBlocks = world([['7,0,0', 0]])
    const shielded = planExplosion({ ...request, blocks: (cell) => cell.x === 4
      ? { kind: 'block' as const, resistance: 100, destructible: true }
      : targetBlocks(cell) })
    expect(open).toStrictEqual(planExplosion(request))
    expect(open.destroyedBlocks).toContainEqual({ x: 7, y: 0, z: 0 })
    expect(shielded.destroyedBlocks).not.toContainEqual({ x: 7, y: 0, z: 0 })
  })

  it('returns typed validation failures for invalid center, radius, seed, and damage', () => {
    const request = {
      center: position(0.5, 0.5, 0.5),
      radius: 4,
      seed: 1,
      blocks: world([]),
      entities: [],
    }
    const center = JSON.parse('{"x":0.5,"y":0.5,"z":0.5}')
    center.x = Number.NaN
    expect(Result.isFailure(planExplosionResult({ ...request, center }))).toBe(true)
    expect(planExplosionResult({ ...request, center: null as never })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'center', reason: 'expected a position' },
    })
    expect(Result.isFailure(planExplosionResult({ ...request, radius: -1 }))).toBe(true)
    expect(Result.isFailure(planExplosionResult({ ...request, radius: Number.POSITIVE_INFINITY }))).toBe(true)
    expect(Result.isFailure(planExplosionResult({ ...request, radius: 65 }))).toBe(true)
    expect(Result.isFailure(planExplosionResult({ ...request, seed: Number.NaN }))).toBe(true)

    const entityAtCenter = entity('center', 0, -0.9, 0)
    const boundedDamage = planExplosionResult({
      ...request,
      center: position(0, 0, 0),
      radius: 64,
      blocks: ({ x, y, z }) => x === 0 && z === 0 && (y === 0 || y === -1)
        ? air()
        : { kind: 'block', resistance: 1_000, destructible: true },
      entities: [entityAtCenter],
    })
    expect(Result.isSuccess(boundedDamage)).toBe(true)
    if (Result.isFailure(boundedDamage)) throw boundedDamage.failure
    expect(boundedDamage.success.entityEffects[0]?.damage).toBe(449)
  })

  it('rejects malformed block resistance and entity coordinates with typed failures', () => {
    const request = {
      center: position(0.5, 0.5, 0.5),
      radius: 2,
      seed: 1,
      blocks: () => ({ kind: 'block' as const, resistance: Number.NaN, destructible: true }),
      entities: [],
    }
    expect(planExplosionResult(request)).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: expect.stringContaining('.resistance') },
    })
    expect(planExplosionResult({
      ...request,
      blocks: () => null as never,
    })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', reason: 'expected a block snapshot' },
    })
    expect(planExplosionResult({
      ...request,
      blocks: () => ({ kind: 'unknown' }) as never,
    })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', reason: 'expected air or block' },
    })
    expect(planExplosionResult({
      ...request,
      blocks: () => ({ kind: 'block', resistance: 0, destructible: 'true' }) as never,
    })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', reason: 'must be a boolean' },
    })
    expect(planExplosionResult({
      ...request,
      blocks: () => ({ kind: 'block', resistance: -1, destructible: true }),
    })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: expect.stringContaining('.resistance') },
    })
    expect(planExplosionResult({
      ...request,
      blocks: () => ({ kind: 'block', resistance: Number.MAX_VALUE, destructible: true }),
    })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: expect.stringContaining('.resistance') },
    })
    expect(planExplosionResult(null as never)).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'request' },
    })
    expect(planExplosionResult({ ...request, seed: Number.MAX_VALUE })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'seed' },
    })
    expect(planExplosionResult({ ...request, entities: [null] as never })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'entities[0]' },
    })
    expect(planExplosionResult({
      ...request,
      blocks: world([]),
      entities: [{ ...entity('valid-id', 0, 0, 0), id: '' }] as never,
    })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'entities[0]' },
    })
    expect(planExplosionResult({ ...request, limits: { maxVisitedBlocks: Number.NaN } })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'limits.maxVisitedBlocks' },
    })
    expect(planExplosionResult({ ...request, limits: { maxRaySteps: -1 } })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'limits.maxRaySteps' },
    })
    expect(planExplosionResult({ ...request, limits: null as never })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'limits' },
    })
    expect(planExplosionResult({ ...request, blocks: null as never })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'blocks' },
    })
    expect(planExplosionResult({ ...request, entities: null as never })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'entities' },
    })
    expect(planExplosionResult({ ...request, limits: { maxAffectedEntities: -1 } })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'limits.maxAffectedEntities' },
    })
    expect(planExplosionResult({
      ...request,
      center: { x: Number.MAX_SAFE_INTEGER, y: 0.5, z: 0.5 } as never,
    })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'center.x' },
    })
    expect(planExplosionResult({
      ...request,
      center: { x: 0.5, y: Number.NaN, z: 0.5 } as never,
    })).toMatchObject({ _tag: 'Failure', failure: { path: 'center.y' } })
    expect(planExplosionResult({
      ...request,
      center: { x: 0.5, y: 0.5, z: Number.POSITIVE_INFINITY } as never,
    })).toMatchObject({ _tag: 'Failure', failure: { path: 'center.z' } })

    const nonFiniteEntity = {
      ...entity('non-finite-entity', 0, 0, 0),
      feetPosition: { x: Number.NaN, y: 0, z: 0 },
    } as never
    expect(planExplosionResult({ ...request, blocks: world([]), entities: [nonFiniteEntity] })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'entities[0].feetPosition.x' },
    })
    expect(planExplosionResult({
      ...request,
      entities: [{ ...entity('missing-position', 0, 0, 0), feetPosition: null }] as never,
    })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'entities[0].feetPosition' },
    })
    expect(planExplosionResult({
      ...request,
      entities: [{
        ...entity('invalid-coordinate', 0, 0, 0),
        feetPosition: { x: '0', y: 0, z: 0 },
      }] as never,
    })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'entities[0].feetPosition.x' },
    })

    const overflowingDistanceEntity = {
      ...entity('overflowing-distance-entity', 0, 0, 0),
      feetPosition: { x: Number.MAX_VALUE, y: Number.MAX_VALUE, z: 0 },
    } as never
    expect(planExplosionResult({
      ...request,
      blocks: world([]),
      entities: [overflowingDistanceEntity],
    })).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', reason: 'distance from center must be finite' },
    })
  })

  it('returns the second limits normalization failure before reading any blocks', () => {
    let limitsReads = 0
    let blockReads = 0
    const result = planExplosionResult({
      center: position(0.5, 0.5, 0.5),
      radius: 1,
      seed: 1,
      blocks: () => {
        blockReads += 1
        return air()
      },
      entities: [],
      limits: {
        get maxVisitedBlocks() {
          limitsReads += 1
          return limitsReads === 1 ? 4 : -1
        },
      },
    })

    expect(result).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'limits.maxVisitedBlocks' },
    })
    expect(limitsReads).toBe(2)
    expect(blockReads).toBe(0)
  })

  it('returns a block-reader failure from entity exposure after block planning', () => {
    let blockReads = 0
    const result = planExplosionResult({
      center: position(0.999, 0.5, 0.5),
      radius: 0.01,
      seed: 1,
      blocks: (cell) => {
        blockReads += 1
        return cell.x === 0 && cell.y === 0 && cell.z === 0 ? air() : null as never
      },
      entities: [entity('exposure-target', 1.001, -0.4, 0.5)],
    })

    expect(result).toMatchObject({
      _tag: 'Failure',
      failure: {
        _tag: 'ExplosionValidationFailure',
        path: 'blocks[1,0,0]',
        reason: 'expected a block snapshot',
      },
    })
    expect(blockReads).toBe(2)
  })

  it('never crosses an unloaded cell when a large explosion shares radial traces', () => {
    const plan = planExplosion({
      center: position(0.5, 0.5, 0.5), radius: 12, seed: 9,
      blocks: world([['5,0,0', 0]], ['3,0,0']), entities: [],
    })
    expect(plan.destroyedBlocks).not.toContainEqual({ x: 5, y: 0, z: 0 })
  })

  it('reports truncation when a radial trace target exceeds the ray-step budget', () => {
    const plan = planExplosion({
      center: position(0.5, 0.5, 0.5), radius: 12, seed: 10,
      blocks: world([['10,0,0', 0]]), entities: [],
      limits: { maxRaySteps: 4 },
    })
    expect(plan.destroyedBlocks).not.toContainEqual({ x: 10, y: 0, z: 0 })
    expect(plan.truncated).toBe(true)
  })

  it('returns a typed failure for a hole in a sparse entities array', () => {
    const entities: Array<Entity<null>> = [entity('e:1', 1, 0, 0)]
    entities.length = 2 // introduces a hole at index 1: entities[1] is undefined, unlike a missing tail element
    const result = planExplosionResult({
      center: position(0.5, 0.5, 0.5), radius: 4, seed: 12, blocks: world([]),
      entities,
    })
    expect(result).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'ExplosionValidationFailure', path: 'entities[1]' },
    })
  })

  it('does not let an entity standing exactly at the blast center divide by zero', () => {
    const plan = planExplosion({
      center: position(0, 0, 0), radius: 4, seed: 13, blocks: world([]),
      entities: [entity('center', 0, -0.9, 0)],
    })
    expect(plan.entityEffects).toHaveLength(1)
    expect(plan.entityEffects[0]?.knockback).toStrictEqual({ x: 0, y: 0, z: 0 })
  })

  it('hands one immutable mutation to the host transaction', () => {
    const plan = planExplosion({ center: position(0.5, 0.5, 0.5), radius: 2, seed: 6, blocks: world([['0,0,0', 0]]), entities: [] })
    const commit = vi.fn()
    applyExplosionPlan(plan, commit)
    expect(commit).toHaveBeenCalledOnce()
    expect(commit).toHaveBeenCalledWith({ destroyedBlocks: plan.destroyedBlocks, entityEffects: plan.entityEffects })
  })
})
