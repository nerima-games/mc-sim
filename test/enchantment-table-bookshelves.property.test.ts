import fc from 'fast-check'
import { BlockAxis, blockPosition } from '@nerima-games/mc-kernel'
import { Result } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  countEnchantmentTableBookshelves,
  type EnchantmentTableBlockPower,
} from '../src/domain/enchantment-table.js'

const ringOffsets = [
  [-2, -2], [-2, -1], [-2, 0], [-2, 1], [-2, 2],
  [-1, -2], [-1, 2],
  [0, -2], [0, 2],
  [1, -2], [1, 2],
  [2, -2], [2, -1], [2, 0], [2, 1], [2, 2],
] as const

const gapOffsets = [
  [-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1],
] as const

const keyOf = ({ x, y, z }: Readonly<{ x: number; y: number; z: number }>): string => `${x},${y},${z}`
const positionAt = (x: number, y: number, z: number) =>
  blockPosition(BlockAxis(x), BlockAxis(y), BlockAxis(z))

const blockPowerAtFor = (shelves: readonly boolean[], openPassages: readonly boolean[]) => {
  const blocks = new Map<string, EnchantmentTableBlockPower>()
  gapOffsets.forEach(([gapX, gapZ], index) => {
    for (const gapY of [0, 1]) {
      const passageIndex = index * 2 + gapY
      blocks.set(keyOf({ x: gapX, y: gapY, z: gapZ }), openPassages[passageIndex]
        ? { _tag: 'Air' }
        : { _tag: 'Block', bookshelfPower: 0 })
    }
  })
  ringOffsets.forEach(([dx, dz], index) => {
    for (const shelfY of [0, 1]) {
      const shelfIndex = index * 2 + shelfY
      if (shelves[shelfIndex]) {
        blocks.set(keyOf({ x: dx, y: shelfY, z: dz }), { _tag: 'Block', bookshelfPower: 1 })
      }
    }
  })

  return ({ x, y, z }: Readonly<{ x: number; y: number; z: number }>): EnchantmentTableBlockPower =>
    blocks.get(keyOf({ x, y, z })) ?? { _tag: 'Block', bookshelfPower: 0 }
}

const unwrap = (value: ReturnType<typeof countEnchantmentTableBookshelves>): number => {
  if (Result.isFailure(value)) throw value.failure
  return value.success
}

describe('enchantment table bookshelf power', () => {
  it('ignores bookshelves below and two blocks above the table', () => {
    const actual = countEnchantmentTableBookshelves({
      tablePosition: positionAt(0, 0, 0),
      blockPowerAt: ({ x, y, z }) => x === 2 && z === 0 && (y === -1 || y === 2)
        ? { _tag: 'Block', bookshelfPower: 1 }
        : { _tag: 'Air' },
    })
    expect(unwrap(actual)).toBe(0)
  })

  it('counts shelves at the previously omitted ring positions', () => {
    for (const [x, z] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
      for (const y of [0, 1]) {
        expect(unwrap(countEnchantmentTableBookshelves({
          tablePosition: positionAt(0, 0, 0),
          blockPowerAt: (position) => position.x === x && position.y === y && position.z === z
            ? { _tag: 'Block', bookshelfPower: 1 }
            : { _tag: 'Air' },
        }))).toBe(1)
      }
    }
  })

  it('clamps the 15 and 16 bookshelf boundaries', () => {
    const openPassages = Array.from({ length: 16 }, () => true)
    const fifteenShelves = Array.from({ length: 32 }, (_, index) => index < 15)
    const sixteenShelves = Array.from({ length: 32 }, (_, index) => index < 16)

    expect(unwrap(countEnchantmentTableBookshelves({
      tablePosition: positionAt(0, 0, 0),
      blockPowerAt: blockPowerAtFor(fifteenShelves, openPassages),
    }))).toBe(15)
    expect(unwrap(countEnchantmentTableBookshelves({
      tablePosition: positionAt(0, 0, 0),
      blockPowerAt: blockPowerAtFor(sixteenShelves, openPassages),
    }))).toBe(15)
    expect(unwrap(countEnchantmentTableBookshelves({
      tablePosition: positionAt(0, 0, 0),
      blockPowerAt: blockPowerAtFor(Array.from({ length: 32 }, () => true), openPassages),
    }))).toBe(15)
  })

  it('blocks every shelf sharing an obstructed passage at that height', () => {
    const shelfPositions = new Set(['-2,0,-1', '-2,0,0', '-2,0,1', '-2,1,-1'])
    const count = (blocked: boolean) => countEnchantmentTableBookshelves({
      tablePosition: positionAt(0, 0, 0),
      blockPowerAt: (position) => {
        if (blocked && keyOf(position) === '-1,0,0') return { _tag: 'Block', bookshelfPower: 0 }
        return shelfPositions.has(keyOf(position))
          ? { _tag: 'Block', bookshelfPower: 1 }
          : { _tag: 'Air' }
      },
    })
    expect(unwrap(count(false))).toBe(4)
    expect(unwrap(count(true))).toBe(1)
  })

  it('counts generated layouts using an independent ring calculation', () => {
    const layout = fc.record({
      shelves: fc.array(fc.boolean(), { minLength: 32, maxLength: 32 }),
      openPassages: fc.array(fc.boolean(), { minLength: 16, maxLength: 16 }),
    })

    fc.assert(fc.property(layout, ({ shelves, openPassages }) => {
      const expected = Math.min(15, ringOffsets.reduce((count, [dx, dz], index) => {
        const gapIndex = gapOffsets.findIndex(([gapX, gapZ]) =>
          gapX === Math.trunc(dx / 2) && gapZ === Math.trunc(dz / 2))
        return count + [0, 1].reduce((sum, height) =>
          sum + Number(shelves[index * 2 + height] && openPassages[gapIndex * 2 + height]), 0)
      }, 0))
      const actual = countEnchantmentTableBookshelves({
        tablePosition: positionAt(0, 0, 0),
        blockPowerAt: blockPowerAtFor(shelves, openPassages),
      })

      expect(Result.isSuccess(actual)).toBe(true)
      if (Result.isSuccess(actual)) expect(actual.success).toBe(expected)
    }))
  })

  it('counts the lower bookshelf when only the upper passage is blocked', () => {
    const shelves = Array.from({ length: 32 }, () => false)
    shelves[0] = true
    const openPassages = Array.from({ length: 16 }, () => true)
    openPassages[1] = false

    expect(unwrap(countEnchantmentTableBookshelves({
      tablePosition: positionAt(0, 0, 0),
      blockPowerAt: blockPowerAtFor(shelves, openPassages),
    }))).toBe(1)
  })

  it('counts the upper bookshelf when only the lower passage is blocked', () => {
    const shelves = Array.from({ length: 32 }, () => false)
    shelves[1] = true
    const openPassages = Array.from({ length: 16 }, () => true)
    openPassages[0] = false

    expect(unwrap(countEnchantmentTableBookshelves({
      tablePosition: positionAt(0, 0, 0),
      blockPowerAt: blockPowerAtFor(shelves, openPassages),
    }))).toBe(1)
  })

  it('does not count shelves whose one-block air gap is obstructed', () => {
    const shelves = Array.from({ length: 32 }, () => false)
    shelves[0] = true
    const openPassages = Array.from({ length: 16 }, (_, index) => index !== 0)

    expect(unwrap(countEnchantmentTableBookshelves({
      tablePosition: positionAt(0, 0, 0),
      blockPowerAt: blockPowerAtFor(shelves, openPassages),
    }))).toBe(0)
  })

  it('returns failures for positions that overflow the ring and invalid block power', () => {
    const invalidPosition = countEnchantmentTableBookshelves({
      tablePosition: positionAt(Number.MAX_SAFE_INTEGER, 0, 0),
      blockPowerAt: () => ({ _tag: 'Air' }),
    })
    expect(invalidPosition).toMatchObject({
      _tag: 'Failure',
      failure: {
        _tag: 'EnchantmentTableBookshelfFailure',
        reason: 'invalid-table-position',
        message: 'Table position must leave room for a safe integer two-block ring',
      },
    })

    const invalidBlockPower = countEnchantmentTableBookshelves({
      tablePosition: positionAt(0, 0, 0),
      blockPowerAt: () => null as never,
    })
    expect(invalidBlockPower).toMatchObject({
      _tag: 'Failure',
      failure: {
        _tag: 'EnchantmentTableBookshelfFailure',
        reason: 'invalid-block-power',
        message: 'Block power must describe air or bookshelf power 0 or 1',
      },
    })

    let blockPowerCalls = 0
    const invalidUpperGap = countEnchantmentTableBookshelves({
      tablePosition: positionAt(0, 0, 0),
      blockPowerAt: () => ++blockPowerCalls === 3 ? null as never : { _tag: 'Air' },
    })
    expect(Result.isFailure(invalidUpperGap)).toBe(true)

    blockPowerCalls = 0
    const invalidShelfPosition = countEnchantmentTableBookshelves({
      tablePosition: positionAt(0, 0, 0),
      blockPowerAt: () => ++blockPowerCalls === 2 ? null as never : { _tag: 'Air' },
    })
    expect(Result.isFailure(invalidShelfPosition)).toBe(true)
  })

  it('ignores air where a bookshelf block could be placed', () => {
    const noShelves = Array.from({ length: 32 }, () => false)
    const openPassages = Array.from({ length: 16 }, () => true)
    const blockPowerAt = blockPowerAtFor(noShelves, openPassages)

    expect(unwrap(countEnchantmentTableBookshelves({
      tablePosition: positionAt(0, 0, 0),
      blockPowerAt: (position) => position.x === -2 && position.y === 0 && position.z === -2
        ? { _tag: 'Air' }
        : blockPowerAt(position),
    }))).toBe(0)
  })
})
