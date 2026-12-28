import { describe, expect, it, vi } from '@effect/vitest'
import { blockIdOf, PositionAxis, position, type BlockType } from '@nerima-games/mc-kernel'
import { Option, Result } from 'effect'
import { ExplosionPower, explosionBlockOf, explosionBlockReach, planExplosion, type ExplosionBlockPosition } from '../src/domain/explosion'

const air = { kind: 'air' as const }
const materials = [
  ['cobblestone', 6], ['stone', 6], ['dirt', 0.5], ['netherrack', 0.4], ['obsidian', 1200],
] as const
const sources = [
  { name: 'ghast', power: 1, center: [0.8, 0.5, 0.5], horizontal: true, blue: false },
  { name: 'creeper', power: 3, center: [0.5, 0, 0.5], horizontal: false, blue: false },
  { name: 'tnt', power: 4, center: [0.5, 0.0625, 0.5], horizontal: false, blue: false },
  { name: 'bed', power: 5, center: [0.5, 0.5, 0.5], horizontal: false, blue: false },
  { name: 'black skull', power: 1, center: [0.8, 0.5, 0.5], horizontal: true, blue: false },
  { name: 'blue skull', power: 1, center: [0.8, 0.5, 0.5], horizontal: true, blue: true },
  { name: 'wither', power: 7, center: [0.5, 0, 0.5], horizontal: false, blue: false },
  { name: 'crystal', power: 6, center: [0.5, 0, 0.5], horizontal: false, blue: false },
] as const
const positionOf = (values: readonly [number, number, number]) =>
  position(PositionAxis(values[0]), PositionAxis(values[1]), PositionAxis(values[2]))
const targetAt = (horizontal: boolean, distance: number): ExplosionBlockPosition => horizontal
  ? { x: distance, y: 0, z: 0 }
  : { x: 0, y: -distance, z: 0 }
const equal = (a: ExplosionBlockPosition, b: ExplosionBlockPosition) => a.x === b.x && a.y === b.y && a.z === b.z

const destroyed = (source: typeof sources[number], resistance: number, distance: number, seed: number) => {
  const target = targetAt(source.horizontal, distance)
  const result = planExplosion({
    center: positionOf(source.center), radius: source.power, seed, entities: [],
    blocks: (cell) => equal(cell, target)
      ? { kind: 'block', resistance: source.blue ? Math.min(resistance, 0.8) : resistance, destructible: true }
      : air,
  })
  if (Result.isFailure(result)) throw result.failure
  return result.success.destroyedBlocks.some((cell) => equal(cell, target))
}

describe('vanilla explosion expectations', () => {
  it('distinguishes air from an unknown block ID', () => {
    const airId = blockIdOf('air')
    if (Option.isNone(airId)) throw new Error('unknown air block')
    expect(explosionBlockOf(airId.value, { blueSkull: false })).toMatchObject({
      _tag: 'Success', success: { kind: 'air' },
    })
    expect(explosionBlockOf(65535 as never, { blueSkull: false })).toMatchObject({
      _tag: 'Failure', failure: { _tag: 'ExplosionValidationFailure', path: 'blockId', reason: 'unknown block id' },
    })
  })
  for (const [type, resistance] of [...materials, ['water', 100], ['lava', 100]] as const) {
    it(`resolves ${type} and applies the blue skull cap`, () => {
      const id = blockIdOf(type as BlockType)
      if (Option.isNone(id)) throw new Error(`unknown block ${type}`)
      expect(explosionBlockOf(id.value, { blueSkull: false })).toMatchObject({
        _tag: 'Success', success: { kind: 'block', resistance, destructible: true },
      })
      expect(explosionBlockOf(id.value, { blueSkull: true })).toMatchObject({
        _tag: 'Success', success: { kind: 'block', resistance: Math.min(0.8, resistance), destructible: true },
      })
    })
  }
  for (const type of ['bedrock', 'end_portal', 'end_portal_frame', 'end_portal_frame_filled', 'end_gateway'] as const) {
    it(`${type} is immune to blue skulls`, () => {
      const id = blockIdOf(type)
      if (Option.isNone(id)) throw new Error(`unknown block ${type}`)
      expect(explosionBlockOf(id.value, { blueSkull: true })).toMatchObject({
        _tag: 'Success', success: { kind: 'block', resistance: 3_600_000, destructible: false },
      })
    })
  }
  it('computes the specified maximum block reach', () => {
    expect(explosionBlockReach(ExplosionPower(0))).toBe(-0.3)
    expect([1, 3, 4, 5, 6, 7].map((power) => explosionBlockReach(ExplosionPower(power)))).toEqual([
      1.5, 5.1, 6.8999999999999995, 8.4, 10.2, 12,
    ])
  })
  for (const source of sources) {
    for (const [material, resistance] of materials) {
      it(`${source.name}: adjacent ${material}`, () => {
        const expected = source.blue || (material !== 'obsidian' && (source.power > 1 || resistance < 1))
        const seeds = source.name === 'creeper' && resistance === 6 ? 100 : 1
        const sine = seeds === 1 ? vi.spyOn(Math, 'sin').mockReturnValue(expected ? 0 : 0.999999 / 43_758.5453) : undefined
        try {
          for (let seed = 1; seed <= seeds; seed += 1) expect(destroyed(source, resistance, 1, seed)).toBe(expected)
        } finally {
          sine?.mockRestore()
        }
      })
    }
  }

  const boundaries = [
    ['ghast', 6, 0, 1], ['ghast', 0.5, 1, 2], ['ghast', 0.4, 1, 2],
    ['black skull', 6, 0, 1], ['black skull', 0.5, 1, 2], ['black skull', 0.4, 1, 2],
    ['blue skull', 6, 1, 2], ['blue skull', 0.5, 1, 2], ['blue skull', 0.4, 1, 2], ['blue skull', 1200, 1, 2],
    ['creeper', 6, 0, 4], ['creeper', 0.5, 3, 6], ['creeper', 0.4, 3, 6],
    ['tnt', 6, 2, 6], ['tnt', 0.5, 4, 8], ['tnt', 0.4, 4, 8],
    ['bed', 6, 2, 7], ['bed', 0.5, 4, 8], ['bed', 0.4, 4, 8],
    ['crystal', 6, 3, 9], ['crystal', 0.5, 6, 9], ['crystal', 0.4, 6, 9],
    ['wither', 6, 4, 9], ['wither', 0.5, 6, 9], ['wither', 0.4, 6, 9],
  ] as const
  for (const [name, resistance, nearestDestroyed, nearestSurviving] of boundaries) {
    it(`${name}: distance boundaries for resistance ${resistance}`, () => {
      const source = sources.find((candidate) => candidate.name === name)
      if (source === undefined) throw new Error('unknown source')
      const sine = vi.spyOn(Math, 'sin').mockReturnValue(0)
      try {
        if (nearestDestroyed > 0) expect(destroyed(source, resistance, nearestDestroyed, 1)).toBe(true)
        sine.mockReturnValue(0.999999 / 43_758.5453)
        expect(destroyed(source, resistance, nearestSurviving, 1)).toBe(false)
      } finally {
        sine.mockRestore()
      }
    })
  }

  it('minimum-strength TNT reaches stone two cells away through air', () => {
    const source = sources.find((candidate) => candidate.name === 'tnt')
    if (source === undefined) throw new Error('unknown source')
    const sine = vi.spyOn(Math, 'sin').mockReturnValue(0)
    try {
      expect(destroyed(source, 6, 2, 1)).toBe(true)
    } finally {
      sine.mockRestore()
    }
  })

  for (const source of sources.filter((candidate) => !candidate.blue)) {
    it(`${source.name}: two stone layers shield the second layer`, () => {
      const sine = vi.spyOn(Math, 'sin').mockReturnValue(0.999999 / 43_758.5453)
      try {
        const result = planExplosion({
          center: positionOf(source.center), radius: source.power, seed: 1, entities: [],
          blocks: (cell) => cell.x === 1 || cell.x === 2 ? { kind: 'block', resistance: 6, destructible: true } : air,
        })
        if (Result.isFailure(result)) throw result.failure
        expect(result.success.destroyedBlocks.some((cell) => cell.x === 2)).toBe(false)
      } finally {
        sine.mockRestore()
      }
    })

    it(`${source.name}: water at the center shields every block`, () => {
      const center = { x: Math.floor(source.center[0]), y: Math.floor(source.center[1]), z: Math.floor(source.center[2]) }
      const sine = vi.spyOn(Math, 'sin').mockReturnValue(0.999999 / 43_758.5453)
      try {
        const request = {
          center: positionOf(source.center), radius: source.power, seed: 1, entities: [],
          blocks: (cell: ExplosionBlockPosition) => equal(cell, center)
            ? { kind: 'block' as const, resistance: 100, destructible: true }
            : { kind: 'block' as const, resistance: 0, destructible: true },
        }
        const result = planExplosion(request)
        if (Result.isFailure(result)) throw result.failure
        expect(result.success.destroyedBlocks).toStrictEqual([])
        const unshielded = planExplosion({ ...request, blocks: (cell) => equal(cell, center)
          ? air : { kind: 'block', resistance: 0, destructible: true } })
        if (Result.isFailure(unshielded)) throw unshielded.failure
        expect(unshielded.success.destroyedBlocks.length).toBeGreaterThan(0)
      } finally {
        sine.mockRestore()
      }
    })
  }
  it('blue skull destroys water at the center', () => {
    const result = planExplosion({
      center: positionOf([0.8, 0.5, 0.5]), radius: 1, seed: 1, entities: [],
      blocks: (cell) => equal(cell, { x: 0, y: 0, z: 0 }) ? { kind: 'block', resistance: 0.8, destructible: true } : air,
    })
    if (Result.isFailure(result)) throw result.failure
    expect(result.success.destroyedBlocks).toContainEqual({ x: 0, y: 0, z: 0 })
  })
  for (const source of sources.filter((candidate) => candidate.power >= 3)) {
    for (const resistance of [0.5, 0.4]) {
      it(`${source.name}: maximum strength reaches the second layer at resistance ${resistance}`, () => {
        const sine = vi.spyOn(Math, 'sin').mockReturnValue(0.999999 / 43_758.5453)
        try {
          const result = planExplosion({
            center: positionOf(source.center), radius: source.power, seed: 1, entities: [],
            blocks: (cell) => cell.x === 1 || cell.x === 2 ? { kind: 'block', resistance, destructible: true } : air,
          })
          if (Result.isFailure(result)) throw result.failure
          expect(result.success.destroyedBlocks.some((cell) => cell.x === 2)).toBe(true)
        } finally {
          sine.mockRestore()
        }
      })
    }
  }
})
