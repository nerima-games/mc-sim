import { readFileSync } from 'node:fs'
import { BlockAxis } from '@nerima-games/mc-kernel'
import { BlockLength } from '@nerima-games/mc-physics'
import { expect, it } from 'vitest'
import { planMobPathsForTick, type MobPathCell, type MobPathProfile, type MobPathWorldPort } from '../src/domain/mob-pathfinding.js'

const world: MobPathWorldPort = {
  isPassable: ({ x, y, z }) => Math.abs(x) <= 12 && Math.abs(z) <= 12 && y >= -4 && y <= 5 && !(y === 1 && (x * 13 + z * 17 + 501) % 19 === 0),
  hasSupport: ({ x, y, z }) => y === 0 && (x * 7 + z * 11 + 501) % 23 !== 0,
  hazardAt: ({ x, y, z }) => y === 1 && (x * 17 + z * 3 + 501) % 79 === 0 ? 'fire' : null,
}

const cell = (x: number, y: number, z: number): MobPathCell => ({ x: BlockAxis(x), y: BlockAxis(y), z: BlockAxis(z) })

it('matches the original search results on fixed worlds and requests', () => {
  const expected: unknown = JSON.parse(readFileSync(new URL('./fixtures/mob-pathfinding-baseline.json', import.meta.url), 'utf8'))
  const actual = Array.from({ length: 80 }, (_, i) => {
    const profile: MobPathProfile = i % 4 === 0
      ? { kind: 'spider', width: BlockLength(0.6), height: BlockLength(1.8) }
      : { kind: 'ground', width: BlockLength(0.6), height: BlockLength(1.8), canJump: true }
    return planMobPathsForTick({
      requests: [{ start: cell(i % 5 - 2, 1, Math.floor(i / 5) % 5 - 2), goal: cell(i * 7 % 19 - 9, 1, i * 11 % 19 - 9), profile }],
      world,
    })
  })
  expect(actual).toEqual(expected)
})
