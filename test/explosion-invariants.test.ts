import { describe, expect, it } from '@effect/vitest'
import { PositionAxis, position } from '@nerima-games/mc-kernel'
import { Result } from 'effect'
import { EntityId } from '../src/domain/entity'
import { planExplosion, type ExplosionBlockPosition, type ExplosionRequest } from '../src/domain/explosion'

const point = (x: number, y: number, z: number) => position(PositionAxis(x), PositionAxis(y), PositionAxis(z))
const air = { kind: 'air' as const }
const target = { x: 1, y: 0, z: 0 }
const isTarget = (cell: ExplosionBlockPosition) => cell.x === target.x && cell.y === target.y && cell.z === target.z
const plan = (request: ExplosionRequest) => {
  const result = planExplosion(request)
  if (Result.isFailure(result)) throw result.failure
  return result.success
}

describe('explosion invariants', () => {
  it('reads each cell at most once and returns a deterministic unique block list', () => {
    const reads = new Map<string, number>()
    const request: ExplosionRequest = {
      center: point(0.5, 0.5, 0.5), radius: 4, seed: 1, entities: [],
      blocks: (cell) => {
        const key = `${cell.x},${cell.y},${cell.z}`
        reads.set(key, (reads.get(key) ?? 0) + 1)
        return isTarget(cell) ? { kind: 'block', resistance: 0.5, destructible: true } : air
      },
    }
    const first = plan(request)
    expect([...reads.values()].every((count) => count === 1)).toBe(true)
    expect(reads.size).toBe(first.visitedBlocks)
    expect(new Set(first.destroyedBlocks.map((cell) => `${cell.x},${cell.y},${cell.z}`)).size).toBe(first.destroyedBlocks.length)
    expect(plan({ ...request, blocks: (cell) => isTarget(cell) ? { kind: 'block', resistance: 0.5, destructible: true } : air })).toEqual(first)
  })

  it('never increases destruction when the only block becomes more resistant', () => {
    for (let seed = 1; seed <= 8; seed += 1) {
      const outcomes = [0, 0.5, 6, 100].map((resistance) => plan({
        center: point(0.5, 0.5, 0.5), radius: 4, seed, entities: [],
        blocks: (cell) => isTarget(cell) ? { kind: 'block', resistance, destructible: true } : air,
      }).destroyedBlocks.some(isTarget))
      for (let index = 1; index < outcomes.length; index += 1) {
        expect(outcomes[index] && !outcomes[index - 1]).toBe(false)
      }
    }
  })

  it('does not cross an unloaded center and excludes air and indestructible blocks', () => {
    const unloaded = plan({ center: point(0.5, 0.5, 0.5), radius: 4, seed: 1, entities: [], blocks: () => undefined })
    expect(unloaded.destroyedBlocks).toEqual([])
    const immune = plan({
      center: point(0.5, 0.5, 0.5), radius: 4, seed: 1, entities: [],
      blocks: (cell) => isTarget(cell) ? { kind: 'block', resistance: 0, destructible: false } : air,
    })
    expect(immune.destroyedBlocks).toEqual([])
  })

  it('reports exhausted block and per-ray limits', () => {
    const request: ExplosionRequest = { center: point(0.5, 0.5, 0.5), radius: 4, seed: 1, entities: [], blocks: () => air }
    expect(plan({ ...request, limits: { maxVisitedBlocks: 1 } })).toMatchObject({ visitedBlocks: 1, truncated: true })
    expect(plan({ ...request, limits: { maxRaySteps: 1 } }).truncated).toBe(true)
  })

  it('applies the distinct-cell budget to entity exposure reads', () => {
    let reads = 0
    const result = plan({
      center: point(0.5, 0.5, 0.5), radius: 4, seed: 1,
      entities: [{ id: EntityId('target'), feetPosition: point(1, 0, 0.5) }],
      limits: { maxVisitedBlocks: 0 },
      blocks: () => { reads += 1; return air },
    })
    expect(result).toMatchObject({ visitedBlocks: 0, truncated: true })
    expect(reads).toBe(0)
  })

  it('reports an entity exposure ray that reaches the step limit', () => {
    const result = plan({
      center: point(0.5, 0.5, 0.5), radius: 4, seed: 1,
      entities: [{ id: EntityId('target'), feetPosition: point(2.5, 0, 0.5) }],
      limits: { maxRaySteps: 1 }, blocks: () => undefined,
    })
    expect(result.truncated).toBe(true)
  })

  it('keeps stone as entity cover while dirt still permits exposure', () => {
    const request = (resistance: number): ExplosionRequest => ({
      center: point(0.99, 0.5, 0.5), radius: 4, seed: 1,
      entities: [{ id: EntityId('target'), feetPosition: point(1.1, 0, 0.5) }],
      blocks: (cell) => cell.x === 1 ? { kind: 'block', resistance, destructible: true } : air,
    })
    expect(plan(request(6)).entityEffects).toHaveLength(0)
    expect(plan(request(0.5)).entityEffects[0]?.exposure).toBeGreaterThan(0)
  })
})
