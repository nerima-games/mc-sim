import { Brand, Result, Schema } from 'effect'
import { SUPPORTED_VANILLA_ENCHANTMENT_RULES, type ItemType } from '@nerima-games/mc-kernel'
import { itemComponents } from '@nerima-games/mc-kernel/domain/item-components'
import { enchantmentsComponent, storedEnchantmentsComponent } from '@nerima-games/mc-kernel/domain/item-enchantments'
import { CHEST_CONTAINER_CAPACITY, type ContainerSlot } from './container-storage.js'
import { SUPPORTED_VANILLA_ENCHANTMENT_IDS, type SupportedVanillaEnchantmentId } from './enchantment-data.js'
import { enchantmentTableRuleFor, itemEnchantabilityOf } from './enchantment-table-data.js'
import {
  candidatesAtPower,
  enchantability as toEnchantability,
  enchantmentPower,
  modifiedEnchantmentLevel,
  selectEnchantments,
  weightedCandidate,
} from './enchantment-table-selection.js'
import type { EnchantmentTableRandom } from './enchantment-table.js'
import { enchantmentAppliesTo } from './enchantment.js'
import { durabilityForItem } from './equipment.js'
import { itemStack } from './inventory.js'
import { makeLootRandom } from './loot-random.js'
import {
  STRUCTURE_LOOT_NAMES,
  STRUCTURE_LOOT_TABLES,
  type StructureLootEnchant,
  type StructureLootEntry,
  type StructureLootName,
} from './structure-loot-data.js'

export { STRUCTURE_LOOT_NAMES, type StructureLootName }

export const StructureLootNameSchema: Schema.Codec<StructureLootName, string> = Schema.Literals(STRUCTURE_LOOT_NAMES)

export const structureLootName = (value: unknown): Result.Result<StructureLootName, Schema.SchemaError> =>
  Schema.decodeUnknownResult(StructureLootNameSchema)(value)

export type StructureLootSeed = string & Brand.Brand<'StructureLootSeed'>

/** `<structureId>:<x>:<y>:<z>`: the structure id followed by the chest position. */
export const StructureLootSeedSchema: Schema.Codec<StructureLootSeed, string> = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^.+(:-?\d+){3}$/)),
  Schema.brand('StructureLootSeed'),
)

export const structureLootSeed = (value: unknown): Result.Result<StructureLootSeed, Schema.SchemaError> =>
  Schema.decodeUnknownResult(StructureLootSeedSchema)(value)

type LootItem = Extract<StructureLootEntry, { _tag: 'Item' }>

/** The 26.3 `#minecraft:on_random_loot` tag is every enchantment except these three. */
const NOT_ON_RANDOM_LOOT: ReadonlySet<SupportedVanillaEnchantmentId> = new Set([
  'soul_speed',
  'swift_sneak',
  'wind_burst',
])

/** 26.3 item enchantability for the loot gear the enchanting table of this package does not take. */
const LOOT_ONLY_ENCHANTABILITY: Partial<Record<ItemType, number>> = {
  diamond_boots: 10,
  diamond_chestplate: 10,
  diamond_helmet: 10,
  diamond_leggings: 10,
  diamond_shovel: 10,
  iron_shovel: 14,
}

/** `enchant_with_levels` uses an item's primary items, `enchant_randomly` every item it supports. */
const PRIMARY_ITEMS: ReadonlyMap<string, ReadonlyArray<ItemType>> = new Map(
  SUPPORTED_VANILLA_ENCHANTMENT_RULES.map((rule) => [rule.id, rule.primaryItems] as const),
)

const between = (min: number, max: number, random: () => number): number =>
  min + Math.floor(random() * (max - min + 1))

/** One uniformly chosen value, or none from an empty list. */
const picked = <A>(values: ReadonlyArray<A>, random: () => number): ReadonlyArray<A> => {
  const index = Math.floor(random() * values.length)
  return values.slice(index, index + 1)
}

const enchantmentRandomOf = (random: () => number): EnchantmentTableRandom => ({
  nextInt: (bound) => Math.floor(random() * bound),
  nextFloat: random,
})

const withRandomLevel = (id: SupportedVanillaEnchantmentId, random: () => number) =>
  ({ id, level: between(1, enchantmentTableRuleFor(id).maxLevel, random) })

const enchantmentsFor = (
  item: ItemType,
  enchant: StructureLootEnchant,
  random: () => number,
): ReadonlyArray<Readonly<{ id: string; level: number }>> => {
  const isBook = item === 'enchanted_book'
  if (enchant._tag === 'Only') return [withRandomLevel(enchant.id, random)]
  if (enchant._tag === 'One') {
    const accepted = SUPPORTED_VANILLA_ENCHANTMENT_IDS.filter(
      (id) => !NOT_ON_RANDOM_LOOT.has(id) && (isBook || enchantmentAppliesTo(id, item)),
    )
    return picked(accepted, random).map((id) => withRandomLevel(id, random))
  }
  const tableRandom = enchantmentRandomOf(random)
  const itemEnchantability = isBook
    ? itemEnchantabilityOf('book')
    : LOOT_ONLY_ENCHANTABILITY[item] ?? itemEnchantabilityOf(item)
  const power = Result.getOrThrow(
    modifiedEnchantmentLevel(
      enchantmentPower(between(enchant.min, enchant.max, random)),
      toEnchantability(itemEnchantability),
      tableRandom,
    ),
  )
  const candidates = candidatesAtPower(
    power,
    (id) => !NOT_ON_RANDOM_LOOT.has(id) && (isBook || (PRIMARY_ITEMS.get(id)?.includes(item) === true)),
  )
  return Result.getOrThrow(selectEnchantments(candidates, power, tableRandom))
}

const componentsFor = (entry: LootItem, random: () => number) => {
  if (entry.enchant === undefined) return undefined
  const levels = Object.fromEntries(
    enchantmentsFor(entry.item, entry.enchant, random).map(({ id, level }) => [`minecraft:${id}`, level]),
  )
  return Result.getOrThrow(itemComponents(entry.item, entry.item === 'enchanted_book'
    ? { storedEnchantments: Result.getOrThrow(storedEnchantmentsComponent(levels)) }
    : { enchantments: Result.getOrThrow(enchantmentsComponent(levels)) }))
}

/** Like vanilla `set_damage`, the fraction is the durability left, so 1 is an undamaged item. */
const durabilityFor = (entry: LootItem, random: () => number) => {
  const full = durabilityForItem(entry.item)
  if (full === null || entry.remaining === undefined) return full
  const [min, max] = entry.remaining
  const fraction = min + random() * (max - min)
  return { current: full.max - Math.floor((1 - fraction) * full.max), max: full.max }
}

const slotFor = (entry: LootItem, random: () => number): ContainerSlot => {
  const count = between(entry.min, entry.max, random)
  const components = componentsFor(entry, random)
  const stack = Result.getOrThrow(itemStack(entry.item, count, components === undefined ? {} : { components }))
  return { ...stack, durability: durabilityFor(entry, random) }
}

/**
 * Rolls one structure chest from its table name and seed alone. Every roll fills its own random slot, so
 * stacks of one item are not merged, and a chest whose rolls all come up empty stays empty.
 */
export const rollStructureLootSlots = (
  name: StructureLootName,
  seed: StructureLootSeed,
): ReadonlyArray<ContainerSlot> => {
  const random = makeLootRandom(seed)
  const slots: Array<ContainerSlot> = Array.from({ length: CHEST_CONTAINER_CAPACITY }, () => null)
  const free = slots.map((_, index) => index)
  for (const pool of picked(STRUCTURE_LOOT_TABLES[name], random).flat()) {
    for (let roll = between(pool.minRolls, pool.maxRolls, random); roll > 0; roll -= 1) {
      const entry = Result.getOrThrow(weightedCandidate(pool.entries, enchantmentRandomOf(random)))
      if (entry._tag === 'Empty') continue
      for (const slot of free.splice(Math.floor(random() * free.length), 1)) slots[slot] = slotFor(entry, random)
    }
  }
  return slots
}
