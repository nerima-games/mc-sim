import { describe, expect, it } from 'vitest'
import { Result } from 'effect'

import {
  ENCHANTMENT_TABLE_BOOK,
  ENCHANTMENT_TABLE_MAX_BOOKSHELVES,
  ENCHANTMENT_TABLE_SLOT_COUNT,
  ENCHANTMENT_TABLE_ITEM_ENCHANTABILITY,
  VANILLA_ENCHANTMENT_TABLE_RULES,
  enchantmentTableRuleFor,
  isEnchantmentTableRuleId,
  itemEnchantabilityOf,
} from '../src/domain/enchantment-table-data'
import { SUPPORTED_VANILLA_ENCHANTMENT_IDS } from '../src/domain/enchantment-data'
import {
  calculateEnchantmentTableLevelCost as calculateLevelCostResult,
  enchantmentTableCostAtLevel as costAtLevelResult,
  enchantmentTableOutputItemOf,
  generateEnchantmentTableOffers as generateOffersResult,
  type CalculateEnchantmentTableLevelCostInput,
  type GenerateEnchantmentOffersInput,
  type EnchantmentTableRandom,
} from '../src/domain/enchantment-table'

const unwrap = <A, E>(value: Result.Result<A, E>): A => {
  if (Result.isSuccess(value)) return value.success
  throw new Error('Expected a successful enchantment table result')
}

const enchantmentTableCostAtLevel = (cost: { readonly base: number; readonly perLevelAboveFirst: number }, level: number) =>
  unwrap(costAtLevelResult(cost, level))

const calculateEnchantmentTableLevelCost = (input: CalculateEnchantmentTableLevelCostInput): number =>
  unwrap(calculateLevelCostResult(input))

const generateEnchantmentTableOffers = (input: GenerateEnchantmentOffersInput) => unwrap(generateOffersResult(input))

const zeroRandom = (): EnchantmentTableRandom => ({
  nextInt: () => 0,
  nextFloat: () => 0,
})

const maxRandom = (): EnchantmentTableRandom => ({
  nextInt: (bound) => bound - 1,
  nextFloat: () => 0.5,
})

const lastCandidateRandom = (): EnchantmentTableRandom => ({
  nextInt: (bound) => (bound === 50 ? bound - 1 : 0),
  nextFloat: () => 0,
})

const highPowerZeroRandom = (): EnchantmentTableRandom => ({
  nextInt: (bound) => {
    if (bound === 8) return 7
    if (bound === ENCHANTMENT_TABLE_MAX_BOOKSHELVES + 1) return ENCHANTMENT_TABLE_MAX_BOOKSHELVES
    return 0
  },
  nextFloat: () => 0,
})

describe('enchantment table data', () => {
  it('keeps one official rule per kernel-supported enchantment id', () => {
    expect(Object.keys(VANILLA_ENCHANTMENT_TABLE_RULES).sort()).toStrictEqual(
      [...SUPPORTED_VANILLA_ENCHANTMENT_IDS].sort(),
    )
    expect(Object.keys(VANILLA_ENCHANTMENT_TABLE_RULES)).toHaveLength(43)
    expect(ENCHANTMENT_TABLE_SLOT_COUNT).toBe(3)
    expect(enchantmentTableRuleFor('protection')).toStrictEqual({
      maxLevel: 4,
      weight: 10,
      minCost: { base: 1, perLevelAboveFirst: 11 },
      maxCost: { base: 12, perLevelAboveFirst: 11 },
      treasureOnly: false,
    })
    expect(isEnchantmentTableRuleId('sharpness')).toBe(true)
    expect(isEnchantmentTableRuleId('minecraft:sharpness')).toBe(false)
    expect(isEnchantmentTableRuleId(null)).toBe(false)
    expect(isEnchantmentTableRuleId(3)).toBe(false)
  })

  it('stores enchantability for supported table inputs', () => {
    expect(ENCHANTMENT_TABLE_ITEM_ENCHANTABILITY.iron_sword).toBe(14)
    expect(itemEnchantabilityOf(ENCHANTMENT_TABLE_BOOK)).toBe(1)
    expect(itemEnchantabilityOf('dirt')).toBe(0)
  })

  // The `minecraft:enchantable` component of each item in vanilla 26.3.
  const TOOLS = ['axe', 'hoe', 'pickaxe', 'shovel', 'sword'] as const
  const ARMOR = ['boots', 'chestplate', 'helmet', 'leggings'] as const
  const equipment = [
    ...TOOLS.flatMap((tool) => [
      [`wooden_${tool}`, 15], [`stone_${tool}`, 5], [`iron_${tool}`, 14],
      [`gold_${tool}`, 22], [`diamond_${tool}`, 10], [`netherite_${tool}`, 15],
    ] as const),
    ...ARMOR.flatMap((piece) => [
      [`leather_${piece}`, 15], [`iron_${piece}`, 9], [`gold_${piece}`, 25],
      [`diamond_${piece}`, 10], [`netherite_${piece}`, 15],
    ] as const),
  ]

  it.each(equipment)('gives %s the vanilla enchantability %i and an offer in every slot', (item, value) => {
    expect(itemEnchantabilityOf(item)).toBe(value)
    const offers = generateEnchantmentTableOffers({ item, bookshelfCount: ENCHANTMENT_TABLE_MAX_BOOKSHELVES, random: maxRandom() })
    expect(offers.map((offer) => offer?.enchantments.length ?? 0).every((count) => count > 0)).toBe(true)
  })

  it.each(['elytra', 'shield'] as const)('leaves %s out of the table, as vanilla does', (item) => {
    expect(itemEnchantabilityOf(item)).toBe(0)
  })
})

describe('enchantment table level calculation', () => {
  it('calculates the three slot powers and clamps bookshelf counts', () => {
    expect(enchantmentTableCostAtLevel({ base: 5, perLevelAboveFirst: 8 }, 3)).toBe(21)
    expect(
      calculateEnchantmentTableLevelCost({
        item: ENCHANTMENT_TABLE_BOOK,
        bookshelfCount: 0,
        random: zeroRandom(),
        slot: 0,
      }),
    ).toBe(1)
    expect(
      calculateEnchantmentTableLevelCost({
        item: ENCHANTMENT_TABLE_BOOK,
        bookshelfCount: 0,
        random: zeroRandom(),
        slot: 1,
      }),
    ).toBe(1)
    expect(
      calculateEnchantmentTableLevelCost({
        item: ENCHANTMENT_TABLE_BOOK,
        bookshelfCount: 0,
        random: zeroRandom(),
        slot: 2,
      }),
    ).toBe(1)

    expect(
      calculateEnchantmentTableLevelCost({
        item: ENCHANTMENT_TABLE_BOOK,
        bookshelfCount: ENCHANTMENT_TABLE_MAX_BOOKSHELVES,
        random: maxRandom(),
        slot: 0,
      }),
    ).toBe(10)
    expect(
      calculateEnchantmentTableLevelCost({
        item: ENCHANTMENT_TABLE_BOOK,
        bookshelfCount: ENCHANTMENT_TABLE_MAX_BOOKSHELVES,
        random: maxRandom(),
        slot: 1,
      }),
    ).toBe(21)
    expect(
      calculateEnchantmentTableLevelCost({
        item: ENCHANTMENT_TABLE_BOOK,
        bookshelfCount: ENCHANTMENT_TABLE_MAX_BOOKSHELVES,
        random: maxRandom(),
        slot: 2,
      }),
    ).toBe(30)
    expect(
      calculateEnchantmentTableLevelCost({
        item: ENCHANTMENT_TABLE_BOOK,
        bookshelfCount: -4,
        random: zeroRandom(),
        slot: 2,
      }),
    ).toBe(1)
    expect(
      calculateEnchantmentTableLevelCost({
        item: ENCHANTMENT_TABLE_BOOK,
        bookshelfCount: ENCHANTMENT_TABLE_MAX_BOOKSHELVES + 5,
        random: maxRandom(),
        slot: 2,
      }),
    ).toBe(30)
    expect(
      calculateEnchantmentTableLevelCost({
        item: 'dirt',
        bookshelfCount: 0,
        random: zeroRandom(),
        slot: 0,
      }),
    ).toBe(0)
  })

  it('rejects invalid levels, bookshelf counts, slots, and random integers', () => {
    for (const level of [0, 1.5, Number.NaN]) {
      expect(Result.isFailure(costAtLevelResult({ base: 1, perLevelAboveFirst: 1 }, level))).toBe(true)
    }
    expect(Result.isFailure(calculateLevelCostResult({
        item: ENCHANTMENT_TABLE_BOOK,
        bookshelfCount: 1.5,
        random: zeroRandom(),
        slot: 0,
      }))).toBe(true)
    expect(Result.isFailure(calculateLevelCostResult({
        item: ENCHANTMENT_TABLE_BOOK,
        bookshelfCount: Number.POSITIVE_INFINITY,
        random: zeroRandom(),
        slot: 0,
      }))).toBe(true)
    expect(Result.isFailure(calculateLevelCostResult({
        item: ENCHANTMENT_TABLE_BOOK,
        bookshelfCount: 0,
        random: zeroRandom(),
        slot: 3 as 0,
      }))).toBe(true)

    for (const nextInt of [-1, 8, 1.5, Number.NaN]) {
      expect(Result.isFailure(calculateLevelCostResult({
          item: ENCHANTMENT_TABLE_BOOK,
          bookshelfCount: 0,
          random: { nextInt: () => nextInt, nextFloat: () => 0 },
          slot: 0,
        }))).toBe(true)
    }
  })

  it('propagates an invalid second bookshelf random draw', () => {
    let calls = 0
    const random: EnchantmentTableRandom = {
      nextInt: (bound) => ++calls === 2 ? bound : 0,
      nextFloat: () => 0,
    }

    expect(calculateLevelCostResult({
      item: ENCHANTMENT_TABLE_BOOK,
      bookshelfCount: 3,
      random,
      slot: 0,
    })).toMatchObject({
      _tag: 'Failure', failure: { _tag: 'EnchantmentTableFailure', reason: 'invalid-random-integer' },
    })
  })
})

describe('enchantment table offers', () => {
  it('exposes the modified selection power separately from the base cost', () => {
    const offer = generateEnchantmentTableOffers({ item: ENCHANTMENT_TABLE_BOOK, bookshelfCount: 0, random: maxRandom() })[2]
    expect(offer).toMatchObject({ levelCost: 8, selectionPower: 9 })
  })

  it('keeps the third offer cost within the bookshelf level bounds across seeds', () => {
    for (let seed = 1; seed <= 500; seed += 1) {
      for (const bookshelfCount of [0, 15]) {
        let state = seed
        const next = () => {
          state = (state * 48271) % 2147483647
          return state / 2147483647
        }
        const offer = generateEnchantmentTableOffers({
          item: ENCHANTMENT_TABLE_BOOK,
          bookshelfCount,
          random: { nextInt: (bound) => Math.floor(next() * bound), nextFloat: next },
        })[2]
        expect(offer).toBeDefined()
        if (offer !== undefined) {
          if (bookshelfCount === 0) expect(offer.levelCost).toBeLessThanOrEqual(8)
          else expect(offer.levelCost).toBe(30)
        }
      }
    }
  })

  it('returns empty slots for unchantable inputs and maps book output', () => {
    expect(generateEnchantmentTableOffers({ item: 'dirt', bookshelfCount: 0, random: zeroRandom() }))
      .toStrictEqual([undefined, undefined, undefined])
    expect(enchantmentTableOutputItemOf(ENCHANTMENT_TABLE_BOOK)).toBe('enchanted_book')
    expect(enchantmentTableOutputItemOf('bow')).toBe('bow')
  })

  it('generates weighted, non-treasure book offers with lapis costs', () => {
    const offers = generateEnchantmentTableOffers({
      item: ENCHANTMENT_TABLE_BOOK,
      bookshelfCount: 0,
      random: zeroRandom(),
    })

    expect(offers).toHaveLength(ENCHANTMENT_TABLE_SLOT_COUNT)
    expect(offers.map((offer) => offer?.lapisCost)).toStrictEqual([1, 2, 3])
    for (const offer of offers) {
      expect(offer).toBeDefined()
      if (offer === undefined) continue
      expect(offer.levelCost).toBeGreaterThanOrEqual(1)
      expect(offer.enchantments.length).toBeGreaterThan(0)
      expect(
        offer.enchantments.every(
          ({ id }) => isEnchantmentTableRuleId(id) && !enchantmentTableRuleFor(id).treasureOnly,
        ),
      ).toBe(true)
    }

    const lastCandidateOffer = generateEnchantmentTableOffers({
      item: ENCHANTMENT_TABLE_BOOK,
      bookshelfCount: 0,
      random: lastCandidateRandom(),
    })[0]
    expect(lastCandidateOffer?.enchantments).toHaveLength(1)
  })

  it('handles no matching candidate, early random stop, and exhausted conflicts', () => {
    const lowRodOffers = generateEnchantmentTableOffers({
      item: 'fishing_rod',
      bookshelfCount: 0,
      random: zeroRandom(),
    })
    expect(lowRodOffers).toStrictEqual([undefined, undefined, undefined])

    const highSwordOffers = generateEnchantmentTableOffers({
      item: 'iron_sword',
      bookshelfCount: ENCHANTMENT_TABLE_MAX_BOOKSHELVES,
      random: maxRandom(),
    })
    expect(highSwordOffers.every((offer) => offer !== undefined && offer.enchantments.length === 1)).toBe(true)

    const flintAndSteelOffers = generateEnchantmentTableOffers({
      item: 'flint_and_steel',
      bookshelfCount: ENCHANTMENT_TABLE_MAX_BOOKSHELVES,
      random: highPowerZeroRandom(),
    })
    expect(flintAndSteelOffers.every((offer) => offer?.enchantments.length === 1)).toBe(true)
  })

  it('rejects invalid random floats', () => {
    for (const nextFloat of [Number.NaN, -0.1, 1]) {
      expect(Result.isFailure(generateOffersResult({
          item: 'iron_sword',
          bookshelfCount: 0,
          random: { nextInt: () => 0, nextFloat: () => nextFloat },
        }))).toBe(true)
    }
  })

  it('propagates failures at every random draw used to create an offer', () => {
    const invalidAt = (call: number): EnchantmentTableRandom => {
      let calls = 0
      return {
        nextInt: (bound) => ++calls === call ? bound : bound - 1,
        nextFloat: () => 0.5,
      }
    }

    for (const call of [1, 2, 3, 4, 5]) {
      expect(generateOffersResult({
        item: 'iron_sword',
        bookshelfCount: ENCHANTMENT_TABLE_MAX_BOOKSHELVES,
        random: invalidAt(call),
      })).toMatchObject({
        _tag: 'Failure', failure: { _tag: 'EnchantmentTableFailure', reason: 'invalid-random-integer' },
      })
    }

    let floatCalls = 0
    expect(generateOffersResult({
      item: 'iron_sword',
      bookshelfCount: ENCHANTMENT_TABLE_MAX_BOOKSHELVES,
      random: {
        nextInt: (bound) => bound - 1,
        nextFloat: () => ++floatCalls === 2 ? 1 : 0.5,
      },
    })).toMatchObject({
      _tag: 'Failure', failure: { _tag: 'EnchantmentTableFailure', reason: 'invalid-random-float' },
    })

    let intCalls = 0
    expect(generateOffersResult({
      item: 'iron_sword',
      bookshelfCount: ENCHANTMENT_TABLE_MAX_BOOKSHELVES,
      random: {
        nextInt: (bound) => {
          intCalls += 1
          return intCalls === 6 ? bound : intCalls === 5 ? 0 : bound - 1
        },
        nextFloat: () => 0.5,
      },
    })).toMatchObject({
      _tag: 'Failure', failure: { _tag: 'EnchantmentTableFailure', reason: 'invalid-random-integer' },
    })

    expect(generateOffersResult({
      item: 'iron_sword',
      bookshelfCount: Number.NaN,
      random: zeroRandom(),
    })).toMatchObject({
      _tag: 'Failure', failure: { _tag: 'EnchantmentTableFailure', reason: 'invalid-bookshelf-count' },
    })
  })
})

describe('enchantment table primary items', () => {
  const sequence = (): EnchantmentTableRandom => {
    let state = 1
    const next = () => {
      state = (state * 48271) % 2147483647
      return state / 2147483647
    }
    return { nextInt: (bound) => Math.floor(next() * bound), nextFloat: next }
  }

  const offeredOn = (item: GenerateEnchantmentOffersInput['item']): ReadonlySet<string> => {
    const random = sequence()
    const ids = new Set<string>()
    for (let draw = 0; draw < 500; draw += 1) {
      for (const offer of generateEnchantmentTableOffers({ item, bookshelfCount: 15, random })) {
        for (const { id } of offer?.enchantments ?? []) ids.add(id)
      }
    }
    return ids
  }

  it('offers thorns on chestplates only, although every armor piece accepts it from an anvil', () => {
    expect(offeredOn('iron_chestplate').has('thorns')).toBe(true)
    for (const item of ['iron_helmet', 'iron_leggings', 'iron_boots'] as const) {
      expect(offeredOn(item).has('thorns'), item).toBe(false)
      expect(offeredOn(item).has('protection'), item).toBe(true)
    }
  })

  it.each([
    ['diamond_helmet', 10, 'respiration'],
    ['diamond_chestplate', 10, 'thorns'],
    ['diamond_leggings', 10, 'protection'],
    ['diamond_boots', 10, 'feather_falling'],
    ['diamond_shovel', 10, 'efficiency'],
    ['iron_shovel', 14, 'efficiency'],
  ] as const)('enchants %s at enchantability %i', (item, enchantability, expected) => {
    expect(itemEnchantabilityOf(item)).toBe(enchantability)
    expect(offeredOn(item).has(expected)).toBe(true)
  })
})
