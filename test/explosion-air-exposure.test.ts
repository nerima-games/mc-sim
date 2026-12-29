import { describe, expect, it } from '@effect/vitest'
import { PositionAxis, position } from '@nerima-games/mc-kernel'
import { Result } from 'effect'
import { EntityId } from '../src/domain/entity'
import { planExplosion, type ExplosionRequest } from '../src/domain/explosion'

const point = (x: number, y: number, z: number) => position(PositionAxis(x), PositionAxis(y), PositionAxis(z))
const plan = (request: ExplosionRequest) => {
  const result = planExplosion(request)
  if (Result.isFailure(result)) throw result.failure
  return result.success
}

describe('explosion air exposure', () => {
  const request = (x: number, z: number, resistance?: number): ExplosionRequest => ({
    center: point(0.5, 0.5, 0.5), radius: 4, seed: 1,
    entities: [{ id: EntityId('target'), feetPosition: point(x, -0.4, z) }],
    blocks: (cell) => resistance !== undefined && cell.x === 1
      ? { kind: 'block', resistance, destructible: true }
      : { kind: 'air' },
  })

  it.each([
    ['straight', 3.53, 0.5],
    ['diagonal', 2.7, 2.7],
  ])('damages an entity through air in the %s direction', (_direction, x, z) => {
    const effect = plan(request(x, z)).entityEffects[0]
    expect(effect?.exposure).toBe(1)
    expect(effect?.damage).toBeGreaterThan(0)
  })

  it('blocks exposure through a single stone wall', () => {
    expect(plan(request(3.53, 0.5, 6)).entityEffects).toHaveLength(0)
  })

  it('permits exposure through a single dirt wall', () => {
    const effect = plan(request(3.53, 0.5, 0.5)).entityEffects[0]
    expect(effect?.exposure).toBe(1)
    expect(effect?.damage).toBeGreaterThan(0)
  })
})
