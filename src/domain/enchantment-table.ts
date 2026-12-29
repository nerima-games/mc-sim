import { Brand, Option, Result, Schema } from 'effect'
import {
  BlockEnchantingPowerSchema,
  BlockAxis,
  blockPosition,
  blockIdOf,
  enchantingPowerOfBlockId,
  type BlockEnchantingPower,
  type BlockId,
  type BlockPosition,
  type ItemType,
} from '@nerima-games/mc-kernel'
import {
  type AnvilEnchantment,
} from './anvil.js'
import {
  ENCHANTMENT_TABLE_BOOK,
  ENCHANTMENT_TABLE_MAX_BOOKSHELVES,
  itemEnchantabilityOf,
  type EnchantmentTableCost,
  type EnchantmentTableItem,
} from './enchantment-table-data.js'
import {
  assertRandomInteger,
  candidatesAtPower,
  costAtLevelUnchecked,
  enchantability as toEnchantability,
  enchantmentPower,
  enchantmentRank,
  isTableEnchantment,
  type EnchantmentPower,
  modifiedEnchantmentLevel,
  selectEnchantments,
} from './enchantment-table-selection.js'

export type EnchantmentTableRandom = Readonly<{
  readonly nextInt: (bound: number) => number
  readonly nextFloat: () => number
}>

export type EnchantmentTableBlockPower =
  | Readonly<{ readonly _tag: 'Air' }>
  | Readonly<{ readonly _tag: 'Block'; readonly bookshelfPower: BlockEnchantingPower }>

export type EnchantmentTableBlockPowerAt = (position: BlockPosition) => EnchantmentTableBlockPower
export type EnchantmentTableBlockIdAt = (position: BlockPosition) => BlockId

export type CountEnchantmentTableBookshelvesInput = Readonly<{ readonly tablePosition: BlockPosition } & (
  | Readonly<{ readonly blockIdAt: EnchantmentTableBlockIdAt; readonly blockPowerAt?: undefined }>
  | Readonly<{ readonly blockPowerAt: EnchantmentTableBlockPowerAt; readonly blockIdAt?: undefined }>
)>

export type EnchantmentTableBookshelfFailure = Readonly<{
  readonly _tag: 'EnchantmentTableBookshelfFailure'
  readonly reason: 'invalid-table-position' | 'invalid-block-id' | 'invalid-block-power'
  readonly value: unknown
  readonly message: EnchantmentTableBookshelfFailureMessage
}>

type EnchantmentTableBookshelfFailureMessage =
  | 'Table position must leave room for a safe integer two-block ring'
  | 'Block id must identify a registered block'
  | 'Block power must describe air or bookshelf power 0 or 1'

export type EnchantmentTableBookshelfCount = number & Brand.Brand<'EnchantmentTableBookshelfCount'>

export type EnchantmentTableOffer = Readonly<{
  readonly levelCost: number
  readonly selectionPower: EnchantmentPower
  readonly lapisCost: 1 | 2 | 3
  readonly enchantments: ReadonlyArray<AnvilEnchantment>
}>

export type EnchantmentTableOffers = readonly [
  EnchantmentTableOffer | undefined,
  EnchantmentTableOffer | undefined,
  EnchantmentTableOffer | undefined,
]

export type EnchantmentTableSlot = 0 | 1 | 2

export type CalculateEnchantmentTableLevelCostInput = Readonly<{
  readonly item: EnchantmentTableItem
  readonly bookshelfCount: number
  readonly random: EnchantmentTableRandom
  readonly slot: EnchantmentTableSlot
}>

export type GenerateEnchantmentOffersInput = Readonly<{
  readonly item: EnchantmentTableItem
  readonly bookshelfCount: number
  readonly random: EnchantmentTableRandom
}>

export type EnchantmentTableFailure = Readonly<{
  readonly _tag: 'EnchantmentTableFailure'
  readonly reason:
    | 'invalid-level'
    | 'invalid-bookshelf-count'
    | 'invalid-slot'
    | 'invalid-random-integer'
    | 'invalid-random-float'
    | 'empty-candidate-set'
  readonly value: unknown
  readonly message: string
}>

export type EnchantmentTableError = EnchantmentTableFailure

export type EnchantmentTableBookshelfCountResult = Result.Result<EnchantmentTableBookshelfCount, EnchantmentTableBookshelfFailure>

const enchantmentTableBookshelfCountFromInvariant = Brand.nominal<EnchantmentTableBookshelfCount>()
const AIR_BLOCK_ID = Option.getOrThrow(blockIdOf('air'))

const failure = (
  reason: EnchantmentTableFailure['reason'],
  value: unknown,
  message: string,
): Result.Result<never, EnchantmentTableFailure> => Result.fail({
  _tag: 'EnchantmentTableFailure',
  reason,
  value,
  message,
})

const bookshelfFailure = (
  reason: EnchantmentTableBookshelfFailure['reason'],
  value: unknown,
  message: EnchantmentTableBookshelfFailureMessage,
): EnchantmentTableBookshelfFailure => ({
  _tag: 'EnchantmentTableBookshelfFailure',
  reason,
  value,
  message,
})

const isEnchantmentTableBlockPower = (value: unknown): value is EnchantmentTableBlockPower => {
  if (typeof value !== 'object' || value === null || !('_tag' in value)) return false
  if (value._tag === 'Air') return true
  return value._tag === 'Block' && 'bookshelfPower' in value &&
    Schema.is(BlockEnchantingPowerSchema)(value.bookshelfPower)
}

const blockPowerFromId = (
  blockId: BlockId,
): Result.Result<EnchantmentTableBlockPower, EnchantmentTableBookshelfFailure> => {
  const power = enchantingPowerOfBlockId(blockId)
  if (Result.isFailure(power)) {
    return Result.fail(bookshelfFailure(
      'invalid-block-id',
      { blockId, failure: power.failure },
      'Block id must identify a registered block',
    ))
  }

  if (blockId === AIR_BLOCK_ID) return Result.succeed({ _tag: 'Air' })
  return Result.succeed({ _tag: 'Block', bookshelfPower: power.success })
}

/** Counts bookshelf power in the two-block ring above and around an enchantment table. */
export const countEnchantmentTableBookshelves = (
  input: CountEnchantmentTableBookshelvesInput,
): EnchantmentTableBookshelfCountResult => {
  const { tablePosition } = input
  const { x, y, z } = tablePosition
  if (![x, y, z, x - 2, x + 2, y + 1, z - 2, z + 2].every(Number.isSafeInteger)) {
    return Result.fail(bookshelfFailure(
      'invalid-table-position',
      tablePosition,
      'Table position must leave room for a safe integer two-block ring',
    ))
  }

  const powerAt = (
    blockX: number,
    blockY: number,
    blockZ: number,
  ): Result.Result<EnchantmentTableBlockPower, EnchantmentTableBookshelfFailure> => {
    const position = blockPosition(BlockAxis(blockX), BlockAxis(blockY), BlockAxis(blockZ))
    const powerResult = 'blockIdAt' in input && input.blockIdAt !== undefined
      ? blockPowerFromId(input.blockIdAt(position))
      : Result.succeed(input.blockPowerAt(position))
    if (Result.isFailure(powerResult)) return Result.fail(powerResult.failure)
    const power = powerResult.success
    if (!isEnchantmentTableBlockPower(power)) {
      return Result.fail(bookshelfFailure(
        'invalid-block-power',
        power,
        'Block power must describe air or bookshelf power 0 or 1',
      ))
    }
    return Result.succeed(power)
  }

  let bookshelfCount = 0
  for (const dx of [-2, -1, 0, 1, 2]) {
    for (const dz of [-2, -1, 0, 1, 2]) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== 2) continue

      const gapX = x + Math.trunc(dx / 2)
      const gapZ = z + Math.trunc(dz / 2)
      for (const shelfY of [y, y + 1]) {
        const gap = powerAt(gapX, shelfY, gapZ)
        if (Result.isFailure(gap)) return Result.fail(gap.failure)
        if (gap.success._tag !== 'Air') continue

        const shelf = powerAt(x + dx, shelfY, z + dz)
        if (Result.isFailure(shelf)) return Result.fail(shelf.failure)
        if (shelf.success._tag === 'Block') bookshelfCount += shelf.success.bookshelfPower
      }
    }
  }

  return Result.succeed(enchantmentTableBookshelfCountFromInvariant(
    Math.min(ENCHANTMENT_TABLE_MAX_BOOKSHELVES, bookshelfCount),
  ))
}

const normalizeBookshelfCount = (bookshelfCount: number): Result.Result<number, EnchantmentTableFailure> =>
  Number.isSafeInteger(bookshelfCount)
    ? Result.succeed(Math.min(ENCHANTMENT_TABLE_MAX_BOOKSHELVES, Math.max(0, bookshelfCount)))
    : failure('invalid-bookshelf-count', bookshelfCount, 'Bookshelf count must be a safe integer')

const isEnchantmentTableSlot = (slot: number): slot is EnchantmentTableSlot =>
  slot === 0 || slot === 1 || slot === 2

const powerAtSlot = (power: number, slot: EnchantmentTableSlot, bookshelfCount: number): number => {
  const powers: readonly [number, number, number] = [
    Math.max(Math.floor(power / 3), 1),
    Math.floor((power * 2) / 3) + 1,
    Math.max(power, bookshelfCount * 2),
  ]
  return powers[slot]
}

const lapisCostAtSlot = (slot: EnchantmentTableSlot): 1 | 2 | 3 => {
  const costs: readonly [1, 2, 3] = [1, 2, 3]
  return costs[slot]
}

export const enchantmentTableCostAtLevel = (
  cost: EnchantmentTableCost,
  level: number,
): Result.Result<number, EnchantmentTableFailure> =>
  Number.isSafeInteger(level) && level >= 1
    ? Result.succeed(costAtLevelUnchecked(cost, enchantmentRank(level)))
    : failure('invalid-level', level, 'Enchantment level must be a positive safe integer')

export const calculateEnchantmentTableLevelCost = ({
  item,
  bookshelfCount: rawBookshelfCount,
  random,
  slot,
}: CalculateEnchantmentTableLevelCostInput): Result.Result<number, EnchantmentTableFailure> => {
  const normalized = normalizeBookshelfCount(rawBookshelfCount)
  if (Result.isFailure(normalized)) return normalized
  if (!isEnchantmentTableSlot(slot)) {
    return failure('invalid-slot', slot, `Invalid enchantment table slot: ${String(slot)}`)
  }
  const bookshelfCount = normalized.success
  const enchantability = itemEnchantabilityOf(item)
  if (enchantability === 0) return Result.succeed(0)

  const firstRandom = assertRandomInteger(random, 8)
  if (Result.isFailure(firstRandom)) return firstRandom
  const secondRandom = assertRandomInteger(random, bookshelfCount + 1)
  if (Result.isFailure(secondRandom)) return secondRandom

  const power = firstRandom.success + 1 + (bookshelfCount >> 1) + secondRandom.success
  return Result.succeed(powerAtSlot(power, slot, bookshelfCount))
}

const tableCandidates = (item: EnchantmentTableItem, power: EnchantmentPower) =>
  candidatesAtPower(power, (id) => isTableEnchantment(item, id))

const offerAtSlot = (
  item: EnchantmentTableItem,
  bookshelfCount: number,
  slot: EnchantmentTableSlot,
  random: EnchantmentTableRandom,
): Result.Result<EnchantmentTableOffer | undefined, EnchantmentTableError> => {
  const levelCost = calculateEnchantmentTableLevelCost({ item, bookshelfCount, random, slot })
  if (Result.isFailure(levelCost)) return Result.fail(levelCost.failure)
  const itemEnchantability = itemEnchantabilityOf(item)

  const modified = modifiedEnchantmentLevel(
    enchantmentPower(levelCost.success),
    toEnchantability(itemEnchantability),
    random,
  )
  if (Result.isFailure(modified)) return Result.fail(modified.failure)
  const modifiedLevelCost = enchantmentPower(Math.min(30, modified.success))
  const enchantments = selectEnchantments(tableCandidates(item, modifiedLevelCost), modifiedLevelCost, random)
  if (Result.isFailure(enchantments)) return Result.fail(enchantments.failure)
  if (enchantments.success.length === 0) return Result.succeed(undefined)

  return Result.succeed({
    levelCost: levelCost.success,
    selectionPower: modifiedLevelCost,
    lapisCost: lapisCostAtSlot(slot),
    enchantments: enchantments.success,
  })
}

export const generateEnchantmentTableOffers = ({
  item,
  bookshelfCount: rawBookshelfCount,
  random,
}: GenerateEnchantmentOffersInput): Result.Result<EnchantmentTableOffers, EnchantmentTableError> => {
  const normalized = normalizeBookshelfCount(rawBookshelfCount)
  if (Result.isFailure(normalized)) return Result.fail(normalized.failure)
  const bookshelfCount = normalized.success
  if (itemEnchantabilityOf(item) === 0) return Result.succeed([undefined, undefined, undefined])

  const offers: [
    EnchantmentTableOffer | undefined,
    EnchantmentTableOffer | undefined,
    EnchantmentTableOffer | undefined,
  ] = [undefined, undefined, undefined]
  const slots: ReadonlyArray<EnchantmentTableSlot> = [0, 1, 2]
  for (const slot of slots) {
    const offer = offerAtSlot(item, bookshelfCount, slot, random)
    if (Result.isFailure(offer)) return Result.fail(offer.failure)
    offers[slot] = offer.success
  }
  return Result.succeed(offers)
}

export const enchantmentTableOutputItemOf = (item: EnchantmentTableItem): ItemType =>
  item === ENCHANTMENT_TABLE_BOOK ? 'enchanted_book' : item
