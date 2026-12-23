import { Brand, Result, Schema } from 'effect'
import type { ItemType } from '@nerima-games/mc-kernel'
import { CHEST_CONTAINER_CAPACITY, type ContainerSlot } from './container-storage.js'
import { durabilityForItem } from './equipment.js'
import { itemStack } from './inventory.js'
import { makeLootRandom } from './loot-random.js'

export type BonusChestStructureId = string & Brand.Brand<'BonusChestStructureId'>

/** `bonus-chest:<seed>:<spawnX>:<spawnZ>`, the id mc-worldgen gives a bonus chest plan. */
export const BonusChestStructureIdSchema: Schema.Codec<BonusChestStructureId, string> = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^bonus-chest:-?\d+:-?\d+:-?\d+$/)),
  Schema.brand('BonusChestStructureId'),
)

export const bonusChestStructureId = (value: unknown): Result.Result<BonusChestStructureId, Schema.SchemaError> =>
  Schema.decodeUnknownResult(BonusChestStructureIdSchema)(value)

type LootEntry = Readonly<{ item: ItemType; min: number; max: number }>

/** Contents of the bonus chest, from docs/ux/70-scope-decisions.md Q4. */
const BONUS_CHEST_LOOT: ReadonlyArray<LootEntry> = [
  { item: 'wooden_axe', min: 1, max: 1 },
  { item: 'wooden_pickaxe', min: 1, max: 1 },
  { item: 'stone_axe', min: 1, max: 1 },
  { item: 'stone_pickaxe', min: 1, max: 1 },
  { item: 'oak_log', min: 3, max: 10 },
  { item: 'oak_planks', min: 1, max: 12 },
  { item: 'stick', min: 1, max: 12 },
  { item: 'apple', min: 1, max: 5 },
  { item: 'bread', min: 1, max: 3 },
  { item: 'cod', min: 1, max: 2 },
]

const slotFor = (entry: LootEntry, random: () => number): ContainerSlot => {
  const count = entry.min + Math.floor(random() * (entry.max - entry.min + 1))
  const stack = Result.getOrThrow(itemStack(entry.item, count))
  return { ...stack, durability: durabilityForItem(entry.item) }
}

/**
 * Rolls the bonus chest contents from the structure id alone. The id carries the world seed and the spawn
 * column, so the same world always rolls the same chest and different worlds or spawn points roll differently.
 */
export const rollBonusChestSlots = (structureId: BonusChestStructureId): ReadonlyArray<ContainerSlot> => {
  const random = makeLootRandom(structureId)
  const cells: ReadonlyArray<LootEntry | null> = [
    ...BONUS_CHEST_LOOT,
    ...Array.from({ length: CHEST_CONTAINER_CAPACITY - BONUS_CHEST_LOOT.length }, () => null),
  ]
  const scattered = cells
    .map((cell) => ({ cell, key: random() }))
    .sort((left, right) => left.key - right.key)
    .map(({ cell }) => cell)
  return scattered.map((cell) => cell === null ? null : slotFor(cell, random))
}
