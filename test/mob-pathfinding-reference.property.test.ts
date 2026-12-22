import { BlockAxis, NonNegativeTickCount } from '@nerima-games/mc-kernel'
import { BlockLength } from '@nerima-games/mc-physics'
import fc from 'fast-check'
import { expect, it } from 'vitest'
import {
  planMobPathsForTick,
  type MobPathCell,
  type MobPathProfile,
  type MobPathRequest,
  type MobPathWorldPort,
  type MobPathfindingSettings,
} from '../src/domain/mob-pathfinding.js'
import { referenceSearchPath } from './fixtures/reference-mob-pathfinding.js'

type Block = 'air' | 'stone' | 'water' | 'fire' | 'slab' | 'void'

const BLOCKS: Readonly<Record<Block, Readonly<{ passable: boolean; support: boolean; hazard: 'water' | 'fire' | null }>>> = {
  air: { passable: true, support: false, hazard: null },
  stone: { passable: false, support: true, hazard: null },
  water: { passable: true, support: false, hazard: 'water' },
  fire: { passable: true, support: true, hazard: 'fire' },
  slab: { passable: true, support: true, hazard: null },
  void: { passable: false, support: false, hazard: null },
}

const cell = (x: number, y: number, z: number): MobPathCell => ({ x: BlockAxis(x), y: BlockAxis(y), z: BlockAxis(z) })

const SPAN = 7
const LAYERS = 6

const recordingWorld = (blocks: ReadonlyArray<Block>, origin: MobPathCell): Readonly<{ port: MobPathWorldPort; queries: Array<string> }> => {
  const queries: Array<string> = []
  const blockAt = (name: string, { x, y, z }: MobPathCell): (typeof BLOCKS)[Block] => {
    const signed = (value: number): string => (Object.is(value, -0) ? '-0' : String(value))
    queries.push(`${name}:${signed(x)},${signed(y)},${signed(z)}`)
    const [dx, dy, dz] = [x - origin.x + 3, y - origin.y + 3, z - origin.z + 3]
    const inside = dx >= 0 && dx < SPAN && dz >= 0 && dz < SPAN && dy >= 0 && dy < LAYERS
    return BLOCKS[inside ? blocks[(dy * SPAN + dz) * SPAN + dx] ?? 'void' : 'void']
  }
  return {
    queries,
    port: {
      isPassable: (position) => blockAt('passable', position).passable,
      hasSupport: (position) => blockAt('support', position).support,
      hazardAt: (position) => blockAt('hazard', position).hazard,
    },
  }
}

const expectSameSearch = (blocks: ReadonlyArray<Block>, request: MobPathRequest, settings: MobPathfindingSettings): string => {
  const reference = recordingWorld(blocks, request.start)
  const optimized = recordingWorld(blocks, request.start)
  const expected = referenceSearchPath(request, reference.port, settings)
  const plan = planMobPathsForTick({ requests: [request], world: optimized.port, settings })
  expect(plan).toMatchObject({ _tag: 'MobPathsPlanned' })
  if (plan._tag !== 'MobPathsPlanned') return plan._tag
  expect(plan.outcomes).toStrictEqual([expected])
  // A caller reports the first failing world query, so first visits must keep their order.
  expect(optimized.queries).toStrictEqual([...new Set(reference.queries)])
  return expected._tag === 'PathFound' ? expected._tag : expected.failure._tag
}

const layer = (weights: Readonly<Partial<Record<Block, number>>>): fc.Arbitrary<ReadonlyArray<Block>> => fc.array(
  fc.oneof(...(['air', 'stone', 'water', 'fire', 'slab', 'void'] as const)
    .map((block) => ({ arbitrary: fc.constant(block), weight: weights[block] ?? 0 }))),
  { minLength: SPAN * SPAN, maxLength: SPAN * SPAN },
)
const terrain = fc.tuple(
  layer({ stone: 12, air: 2 }),
  layer({ stone: 8, air: 4, slab: 1 }),
  layer({ stone: 12, air: 3, water: 1 }),
  layer({ air: 16, stone: 3, fire: 1, slab: 1, water: 1 }),
  layer({ air: 16, stone: 2 }),
  layer({ air: 16, stone: 1, void: 1 }),
).map((layers) => layers.flat())

const size = fc.constantFrom(0.3, 0.6, 0.7, 0.9, 1, 1.4, 1.95, 2.04, 3)
const profile: fc.Arbitrary<MobPathProfile> = fc.oneof(
  fc.record({ width: size, height: size, canJump: fc.boolean() })
    .map(({ width, height, canJump }) => ({ kind: 'ground' as const, width: BlockLength(width), height: BlockLength(height), canJump })),
  fc.record({ width: size, height: size })
    .map(({ width, height }) => ({ kind: 'spider' as const, width: BlockLength(width), height: BlockLength(height) })),
)
const settingsArbitrary: fc.Arbitrary<MobPathfindingSettings> = fc.record({
  nodes: fc.constantFrom(1, 2, 5, 12, 40, 256),
  fall: fc.integer({ min: 1, max: 5 }),
}).map(({ nodes, fall }) => ({
  maxNodesPerSearch: NonNegativeTickCount(nodes),
  maxSearchesPerTick: NonNegativeTickCount(1),
  maxFallDistance: BlockAxis(fall),
}))
// Widths are resolved with floating-point offsets, so far coordinates cover different footprints.
const axis = fc.constantFrom(0, -0, -1, 5, -8_193, 2 ** 20 + 1, -(2 ** 24) - 1, 2 ** 40)
const goalOffset = fc.tuple(fc.integer({ min: -3, max: 3 }), fc.integer({ min: -2, max: 2 }), fc.integer({ min: -3, max: 3 }))

it('matches the released search and its first-visit query order on generated terrain', () => {
  const seen = new Set<string>()
  fc.assert(fc.property(
    terrain, profile, settingsArbitrary, fc.tuple(axis, axis, axis), goalOffset,
    (blocks, mob, settings, [x, y, z], [dx, dy, dz]) => {
      const request = { start: cell(x, y, z), goal: cell(x + dx, y + dy, z + dz), profile: mob }
      seen.add(expectSameSearch(blocks, request, settings))
    },
  ), { numRuns: 1_500, seed: 20_261_223 })
  expect([...seen].sort()).toStrictEqual(['NoPath', 'NodeBudgetExhausted', 'PathFound'])
})

it('matches the released search at the edges of the safe-integer range', () => {
  const settings = {
    maxNodesPerSearch: NonNegativeTickCount(40), maxSearchesPerTick: NonNegativeTickCount(1), maxFallDistance: BlockAxis(3),
  }
  const profiles: ReadonlyArray<MobPathProfile> = [
    { kind: 'ground', width: BlockLength(0.6), height: BlockLength(1.8), canJump: true },
    { kind: 'spider', width: BlockLength(1.4), height: BlockLength(0.9) },
  ]
  const open = Array.from({ length: SPAN * SPAN * LAYERS }, (): Block => 'slab')
  for (const mob of profiles) {
    for (const edge of [Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]) {
      for (const inset of [0, 1, 2]) {
        const near = edge - Math.sign(edge) * inset
        for (const start of [cell(near, 0, 0), cell(0, near, 0), cell(0, 0, near)]) {
          expectSameSearch(open, { start, goal: cell(0, 0, 0), profile: mob }, settings)
        }
      }
    }
  }
})
