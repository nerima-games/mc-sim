import { describe, expect, it, vi } from '@effect/vitest'
import { PositionAxis, position as coordinatePosition } from '@nerima-games/mc-kernel'
import { Result } from 'effect'
import * as Explosion from '../src/domain/explosion'
import {
  applyPrimedTntPlan,
  MAX_TNT_FUSE_ADVANCE_SECS,
  planPrimedTnt as planPrimedTntResult,
  primeTnt as primeTntResult,
} from '../src/domain/primed-tnt'

const unwrap = <A, E>(result: Result.Result<A, E>): A => {
  if (Result.isFailure(result)) throw result.failure
  return result.success
}
const primeTnt = (fuseSecs = 4) => unwrap(primeTntResult(fuseSecs))
const planPrimedTnt = (input: Parameters<typeof planPrimedTntResult>[0]) =>
  unwrap(planPrimedTntResult(input))

const air = () => ({ kind: 'air' as const })
const position = (x: number, y: number, z: number) =>
  coordinatePosition(PositionAxis(x), PositionAxis(y), PositionAxis(z))
const request = (state = primeTnt(4), deltaTimeSecs = 4) => ({
  state,
  deltaTimeSecs,
  center: position(0.5, 0.5, 0.5),
  radius: 4,
  seed: 17,
  blocks: air,
  entities: [],
})

describe('primed TNT', () => {
  it('advances without producing a blast before the fuse expires', () => {
    const plan = planPrimedTnt(request(primeTnt(4), 1.5))

    expect(plan).toMatchObject({
      after: { kind: 'primed', remainingFuseSecs: 2.5 },
      advancedSecs: 1.5,
      deferredSecs: 0,
    })
    expect(plan.explosion).toBeUndefined()
  })

  it('detonates once and reuses the deterministic bounded explosion planner', () => {
    const first = planPrimedTnt({
      ...request(),
      limits: { maxVisitedBlocks: 3, maxRaySteps: 4, maxAffectedEntities: 0 },
    })
    const terminal = planPrimedTnt(request(first.after, 4))

    expect(first.after).toStrictEqual({ kind: 'detonated' })
    expect(first.explosion).toMatchObject({
      seed: 17,
      visitedBlocks: 3,
      truncated: true,
    })
    expect(terminal).toMatchObject({
      after: { kind: 'detonated' },
      advancedSecs: 0,
    })
    expect(terminal.explosion).toBeUndefined()
  })

  it('does not cross an unloaded cell while planning the TNT blast', () => {
    const plan = planPrimedTnt({
      ...request(),
      blocks: ({ x, y, z }) => {
        if (x === 1 && y === 0 && z === 0) return undefined
        return x === 2 && y === 0 && z === 0
          ? { kind: 'block', resistance: 0, destructible: true }
          : air()
      },
    })

    expect(plan.explosion?.destroyedBlocks).not.toContainEqual({ x: 2, y: 0, z: 0 })
  })

  it('rejects invalid fuse state and frame durations', () => {
    for (const fuseSecs of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(Result.isFailure(primeTntResult(fuseSecs))).toBe(true)
    }
    for (const deltaTimeSecs of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(Result.isFailure(planPrimedTntResult(request(primeTnt(4), deltaTimeSecs)))).toBe(true)
    }
    expect(Result.isFailure(planPrimedTntResult(request({
      kind: 'primed',
      remainingFuseSecs: -1,
    })))).toBe(true)
  })

  it('rejects malformed state variants and propagates planner failures', () => {
    const invalidRequest = planPrimedTntResult({
      ...request(),
      center: { x: Number.NaN, y: 0, z: 0 },
    } as never)
    expect(Result.isFailure(invalidRequest)).toBe(true)
    if (Result.isFailure(invalidRequest))
      expect(invalidRequest.failure).toMatchObject({ _tag: 'ExplosionValidationFailure', path: 'center.x' })

    const nullState = planPrimedTntResult(request(null as never))
    expect(Result.isFailure(nullState)).toBe(true)
    if (Result.isFailure(nullState))
      expect(nullState.failure).toMatchObject({ _tag: 'PrimedTntValidationFailure', path: 'state' })

    const unknownKind = planPrimedTntResult(request({ kind: 'unknown' } as never))
    expect(Result.isFailure(unknownKind)).toBe(true)
    if (Result.isFailure(unknownKind))
      expect(unknownKind.failure).toMatchObject({ _tag: 'PrimedTntValidationFailure', path: 'state.kind' })

    const invalidExplosion = Explosion.planExplosion({
      ...request(),
      center: { x: Number.NaN, y: 0, z: 0 },
    } as never)
    if (Result.isSuccess(invalidExplosion)) throw new Error('invalid explosion request unexpectedly passed')
    const plannerSpy = vi.spyOn(Explosion, 'planExplosion').mockReturnValue(Result.fail(invalidExplosion.failure))
    try {
      expect(Result.isFailure(planPrimedTntResult(request(primeTnt(4), 4)))).toBe(true)
    } finally {
      plannerSpy.mockRestore()
    }
  })

  it('caps oversized frame work and reports time that must be retried', () => {
    const plan = planPrimedTnt(request(primeTnt(30), 25))

    expect(plan).toMatchObject({
      after: { kind: 'primed', remainingFuseSecs: 20 },
      advancedSecs: MAX_TNT_FUSE_ADVANCE_SECS,
      deferredSecs: 15,
    })
  })

  it('commits fuse and blast as one host-owned mutation', () => {
    const plan = planPrimedTnt(request())
    const commit = vi.fn()

    applyPrimedTntPlan(plan, commit)

    expect(commit).toHaveBeenCalledOnce()
    expect(commit).toHaveBeenCalledWith({
      expected: plan.before,
      next: plan.after,
      explosion: {
        destroyedBlocks: plan.explosion?.destroyedBlocks,
        entityEffects: plan.explosion?.entityEffects,
      },
    })
  })

  it('commits an undefined explosion payload while the fuse is still counting down', () => {
    const plan = planPrimedTnt(request(primeTnt(4), 1))
    const commit = vi.fn()

    applyPrimedTntPlan(plan, commit)

    expect(plan.explosion).toBeUndefined()
    expect(commit).toHaveBeenCalledWith({
      expected: plan.before,
      next: plan.after,
      explosion: undefined,
    })
  })
})
