import { BlockAxis } from '@nerima-games/mc-kernel'
import { BlockLength } from '@nerima-games/mc-physics'
import { expect, it } from 'vitest'
import { invoke } from './public-property-helpers.js'
import { planMobPathsForTick, type MobPathWorldPort } from '../src/domain/mob-pathfinding.js'

it('reports start before goal when both are invalid', () => {
  const world: MobPathWorldPort = { isPassable: () => true, hasSupport: () => true, hazardAt: () => null }
  const plan = invoke(planMobPathsForTick, [{ requests: [{ start: { x: 1.5, y: 1, z: 0 }, goal: { x: 1.5, y: 1, z: 0 }, profile: {} }], world }])
  expect(plan).toEqual({
    _tag: 'MobPathsPlanned',
    outcomes: [{ _tag: 'PathFailed', failure: { _tag: 'InvalidInput', field: 'start' } }],
    searchesPerformed: 0, expandedNodes: 0, nextSearchCursor: 0,
  })
})

it('observes world changes between searches using the same port', () => {
  let blocked = false
  const world: MobPathWorldPort = {
    isPassable: ({ x, y, z }) => z === 0 && y >= 1 && y <= 2 && x >= 0 && x <= 1 && !(blocked && x === 1),
    hasSupport: ({ y }) => y === 0,
    hazardAt: () => null,
  }
  const request = {
    start: { x: BlockAxis(0), y: BlockAxis(1), z: BlockAxis(0) },
    goal: { x: BlockAxis(1), y: BlockAxis(1), z: BlockAxis(0) },
    profile: { kind: 'ground' as const, width: BlockLength(0.6), height: BlockLength(1.8), canJump: false },
  }
  const before = planMobPathsForTick({ requests: [request], world })
  blocked = true
  const after = planMobPathsForTick({ requests: [request], world })
  expect(before._tag).toBe('MobPathsPlanned')
  expect(after._tag).toBe('MobPathsPlanned')
  if (before._tag !== 'MobPathsPlanned' || after._tag !== 'MobPathsPlanned') return
  expect(before.outcomes[0]?._tag).toBe('PathFound')
  expect(after.outcomes[0]).toEqual({ _tag: 'PathFailed', failure: { _tag: 'NoPath' } })
})
