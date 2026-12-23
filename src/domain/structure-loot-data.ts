import type { ItemType } from '@nerima-games/mc-kernel'
import { Brand } from 'effect'

/**
 * Chest loot per structure, one entry per chest name mc-worldgen writes.
 *
 * Source: Java Edition 26.3 loot tables as published by misode/mcmeta at
 * 538b2b167248c648b2198f2c0d56eced10dfc0cf. Items mc-kernel does not register keep their weight as `empty`,
 * and pools holding only such items are omitted. Values with no 26.3 counterpart are marked below.
 */

/** A weight, stack count, roll count or enchanting level written in a table. */
export type LootAmount = number & Brand.Brand<'LootAmount'>
const amount = Brand.nominal<LootAmount>()

/** The share of durability an item has left, where 1 is undamaged. */
export type DurabilityFraction = number & Brand.Brand<'DurabilityFraction'>
const fraction = Brand.nominal<DurabilityFraction>()

export type StructureLootEnchant =
  | Readonly<{ _tag: 'One' }>
  | Readonly<{ _tag: 'Only'; id: 'soul_speed' | 'swift_sneak' }>
  | Readonly<{ _tag: 'AtLevel'; min: LootAmount; max: LootAmount }>

type ItemOptions = Readonly<{
  remaining?: readonly [DurabilityFraction, DurabilityFraction]
  enchant?: StructureLootEnchant
}>

export type StructureLootEntry =
  | Readonly<{ _tag: 'Empty'; weight: LootAmount }>
  | (Readonly<{ _tag: 'Item'; item: ItemType; weight: LootAmount; min: LootAmount; max: LootAmount }> & ItemOptions)

export type StructureLootPool = Readonly<{
  minRolls: LootAmount
  maxRolls: LootAmount
  entries: ReadonlyArray<StructureLootEntry>
}>

export type StructureLootTable = ReadonlyArray<StructureLootPool>

const ONE: StructureLootEnchant = { _tag: 'One' }
const only = (id: 'soul_speed' | 'swift_sneak'): StructureLootEnchant => ({ _tag: 'Only', id })
const atLevel = (min: number, max: number): StructureLootEnchant =>
  ({ _tag: 'AtLevel', min: amount(min), max: amount(max) })
const left = (min: number, max: number): readonly [DurabilityFraction, DurabilityFraction] =>
  [fraction(min), fraction(max)]
const empty = (weight: number): StructureLootEntry => ({ _tag: 'Empty', weight: amount(weight) })
const item = (
  type: ItemType,
  weight: number,
  min: number,
  max: number,
  options: ItemOptions = {},
): StructureLootEntry =>
  ({ _tag: 'Item', item: type, weight: amount(weight), min: amount(min), max: amount(max), ...options })
const pool = (minRolls: number, maxRolls: number, entries: ReadonlyArray<StructureLootEntry>): StructureLootPool =>
  ({ minRolls: amount(minRolls), maxRolls: amount(maxRolls), entries })

const DESERT_PYRAMID: StructureLootTable = [
  pool(2, 4, [
      item('diamond', 5, 1, 3),
      item('iron_ingot', 15, 1, 5),
      item('gold_ingot', 15, 2, 7),
      item('emerald', 15, 1, 3),
      item('bone', 25, 4, 6),
      item('spider_eye', 25, 1, 3),
      item('rotten_flesh', 25, 3, 7),
      item('leather', 20, 1, 5),
      empty(15),
      empty(15),
      empty(10),
      empty(5),
      item('enchanted_book', 20, 1, 1, { enchant: ONE }),
      item('golden_apple', 20, 1, 1),
      item('enchanted_golden_apple', 2, 1, 1),
      empty(15),
  ]),
  pool(4, 4, [
      item('bone', 10, 1, 8),
      item('gunpowder', 10, 1, 8),
      item('rotten_flesh', 10, 1, 8),
      item('string', 10, 1, 8),
      item('sand', 10, 1, 8),
  ]),
]

const JUNGLE_PYRAMID: StructureLootTable = [
  pool(2, 6, [
      item('diamond', 3, 1, 3),
      item('iron_ingot', 10, 1, 5),
      item('gold_ingot', 15, 2, 7),
      empty(15),
      item('emerald', 2, 1, 3),
      item('bone', 20, 4, 6),
      item('rotten_flesh', 16, 3, 7),
      item('leather', 3, 1, 5),
      empty(1),
      empty(1),
      empty(1),
      empty(1),
      item('enchanted_book', 1, 1, 1, { enchant: atLevel(30, 30) }),
  ]),
]

const WOODLAND_MANSION: StructureLootTable = [
  pool(1, 3, [
      empty(20),
      item('golden_apple', 15, 1, 1),
      item('enchanted_golden_apple', 2, 1, 1),
      empty(15),
      empty(15),
      empty(10),
      item('diamond_hoe', 15, 1, 1),
      item('diamond_chestplate', 5, 1, 1),
      item('enchanted_book', 10, 1, 1, { enchant: ONE }),
  ]),
  pool(1, 4, [
      item('iron_ingot', 10, 1, 4),
      item('gold_ingot', 5, 1, 4),
      item('bread', 20, 1, 1),
      item('wheat', 20, 1, 4),
      item('bucket', 10, 1, 1),
      item('redstone_dust', 15, 1, 4),
      item('coal', 15, 1, 4),
      empty(10),
      empty(10),
      empty(10),
      empty(50),
  ]),
  pool(3, 3, [
      item('bone', 10, 1, 8),
      item('gunpowder', 10, 1, 8),
      item('rotten_flesh', 10, 1, 8),
      item('string', 10, 1, 8),
  ]),
]

const SHIPWRECK_SUPPLY: StructureLootTable = [
  pool(3, 10, [
      item('paper', 8, 1, 12),
      item('potato', 7, 2, 6),
      empty(7),
      item('poisonous_potato', 7, 2, 6),
      item('carrot', 7, 4, 8),
      item('wheat', 7, 8, 21),
      empty(10),
      item('coal', 6, 2, 8),
      item('rotten_flesh', 5, 5, 24),
      empty(2),
      empty(2),
      item('gunpowder', 3, 1, 5),
      item('tnt', 1, 1, 2),
      item('leather_helmet', 3, 1, 1, { enchant: ONE }),
      item('leather_chestplate', 3, 1, 1, { enchant: ONE }),
      item('leather_leggings', 3, 1, 1, { enchant: ONE }),
      item('leather_boots', 3, 1, 1, { enchant: ONE }),
  ]),
]

const SHIPWRECK_TREASURE: StructureLootTable = [
  pool(3, 6, [
      item('iron_ingot', 90, 1, 5),
      item('gold_ingot', 10, 1, 5),
      item('emerald', 40, 1, 5),
      item('diamond', 5, 1, 1),
      empty(5),
  ]),
  pool(2, 5, [
      empty(50),
      item('gold_nugget', 10, 1, 10),
      item('lapis_lazuli', 20, 1, 10),
  ]),
]

const STRONGHOLD: StructureLootTable = [
  pool(2, 3, [
      item('ender_pearl', 10, 1, 1),
      item('diamond', 3, 1, 3),
      item('iron_ingot', 10, 1, 5),
      item('gold_ingot', 5, 1, 3),
      item('redstone_dust', 5, 4, 9),
      item('bread', 15, 1, 3),
      item('apple', 15, 1, 3),
      item('iron_pickaxe', 5, 1, 1),
      item('iron_sword', 5, 1, 1),
      item('iron_chestplate', 5, 1, 1),
      item('iron_helmet', 5, 1, 1),
      item('iron_leggings', 5, 1, 1),
      item('iron_boots', 5, 1, 1),
      item('golden_apple', 1, 1, 1),
      item('leather', 1, 1, 5),
      empty(1),
      empty(1),
      empty(1),
      empty(1),
      empty(1),
      item('enchanted_book', 1, 1, 1, { enchant: atLevel(30, 30) }),
  ]),
]

const MINESHAFT: StructureLootTable = [
  pool(1, 1, [
      item('golden_apple', 20, 1, 1),
      item('enchanted_golden_apple', 1, 1, 1),
      item('name_tag', 30, 1, 1),
      item('enchanted_book', 10, 1, 1, { enchant: ONE }),
      item('iron_pickaxe', 5, 1, 1),
      empty(5),
  ]),
  pool(2, 4, [
      item('iron_ingot', 10, 1, 5),
      item('gold_ingot', 5, 1, 3),
      item('redstone_dust', 5, 4, 9),
      item('lapis_lazuli', 5, 4, 9),
      item('diamond', 3, 1, 2),
      item('coal', 10, 3, 8),
      item('bread', 15, 1, 3),
      item('glow_berries', 15, 3, 6),
      empty(10),
      empty(10),
      empty(10),
  ]),
  pool(3, 3, [
      item('rail', 20, 4, 8),
      item('powered_rail', 5, 1, 4),
      empty(5),
      empty(5),
      item('torch', 15, 1, 16),
      empty(10),
  ]),
]

const IGLOO: StructureLootTable = [
  pool(2, 8, [
      item('apple', 15, 1, 3),
      item('coal', 15, 1, 4),
      item('gold_nugget', 10, 1, 3),
      item('stone_axe', 2, 1, 1),
      item('rotten_flesh', 10, 1, 1),
      item('emerald', 1, 1, 1),
      item('wheat', 10, 2, 3),
  ]),
  pool(1, 1, [
      item('golden_apple', 1, 1, 1),
  ]),
]

const VILLAGE: StructureLootTable = [
  pool(3, 8, [
      item('gold_nugget', 1, 1, 3),
      item('dandelion', 2, 1, 1),
      item('poppy', 1, 1, 1),
      item('potato', 10, 1, 7),
      item('bread', 10, 1, 4),
      item('apple', 10, 1, 5),
      item('book', 1, 1, 1),
      item('feather', 1, 1, 1),
      item('emerald', 2, 1, 4),
      item('sapling', 5, 1, 2),
  ]),
]

const PILLAGER_OUTPOST: StructureLootTable = [
  pool(2, 3, [
      item('wheat', 7, 3, 5),
      item('potato', 5, 2, 5),
      item('carrot', 5, 3, 5),
  ]),
  pool(2, 3, [
      empty(7),
      item('string', 4, 1, 6),
      item('arrow', 4, 2, 7),
      empty(3),
      item('iron_ingot', 3, 1, 3),
      item('enchanted_book', 1, 1, 1, { enchant: ONE }),
  ]),
]

const BURIED_TREASURE: StructureLootTable = [
  pool(5, 8, [
      item('iron_ingot', 20, 1, 4),
      item('gold_ingot', 10, 1, 4),
      item('tnt', 5, 1, 2),
  ]),
  pool(1, 3, [
      item('emerald', 5, 4, 8),
      item('diamond', 5, 1, 2),
      empty(5),
  ]),
  pool(0, 1, [
      item('leather_chestplate', 1, 1, 1),
      item('iron_sword', 1, 1, 1),
      empty(1),
  ]),
  pool(2, 2, [
      item('cooked_cod', 1, 2, 4),
      item('cooked_salmon', 1, 2, 4),
  ]),
]

const OCEAN_RUIN: StructureLootTable = [
  pool(2, 8, [
      item('coal', 10, 1, 4),
      item('stone_axe', 2, 1, 1),
      empty(2),
      item('rotten_flesh', 5, 1, 1),
      item('emerald', 1, 1, 1),
      item('wheat', 10, 2, 3),
  ]),
  pool(1, 1, [
      item('leather_chestplate', 1, 1, 1),
      item('gold_helmet', 1, 1, 1),
      item('fishing_rod', 5, 1, 1, { enchant: ONE }),
      empty(5),
  ]),
]

const ANCIENT_CITY: StructureLootTable = [
  pool(5, 10, [
      item('enchanted_golden_apple', 1, 1, 2),
      empty(1),
      item('compass', 2, 1, 1),
      empty(2),
      item('diamond_hoe', 2, 1, 1, { remaining: left(0.8, 1.0), enchant: atLevel(30, 50) }),
      empty(2),
      empty(2),
      item('leather', 2, 1, 5),
      empty(2),
      empty(2),
      item('diamond_leggings', 2, 1, 1, { enchant: atLevel(30, 50) }),
      item('enchanted_book', 3, 1, 1, { enchant: only('swift_sneak') }),
      empty(3),
      empty(3),
      empty(3),
      item('amethyst_shard', 3, 1, 15),
      empty(3),
      item('glow_berries', 3, 1, 15),
      item('iron_leggings', 3, 1, 1, { enchant: atLevel(20, 39) }),
      empty(4),
      empty(4),
      item('potion_of_regeneration', 5, 1, 1),
      item('enchanted_book', 5, 1, 1, { enchant: ONE }),
      item('book', 5, 3, 10),
      item('bone', 5, 1, 15),
      empty(5),
      item('coal', 7, 6, 15),
  ]),
]

const TRIAL_CHAMBERS: StructureLootTable = [
  pool(1, 3, [
      item('diamond_block', 1, 1, 1),
      item('emerald_block', 5, 1, 3),
      item('diamond_axe', 5, 1, 1, { remaining: left(0.1, 0.5) }),
      item('diamond_pickaxe', 5, 1, 1, { remaining: left(0.1, 0.5) }),
      item('diamond', 10, 1, 2),
      empty(20),
      item('amethyst_shard', 20, 8, 20),
      item('iron_block', 20, 1, 2),
  ]),
]

const RUINED_NETHER_PORTAL: StructureLootTable = [
  pool(4, 8, [
      item('obsidian', 40, 1, 2),
      item('flint', 40, 1, 4),
      empty(40),
      item('flint_and_steel', 40, 1, 1),
      item('fire_charge', 40, 1, 1),
      item('golden_apple', 15, 1, 1),
      item('gold_nugget', 15, 4, 24),
      item('gold_sword', 15, 1, 1, { enchant: ONE }),
      item('gold_axe', 15, 1, 1, { enchant: ONE }),
      item('gold_hoe', 15, 1, 1, { enchant: ONE }),
      item('gold_shovel', 15, 1, 1, { enchant: ONE }),
      item('gold_pickaxe', 15, 1, 1, { enchant: ONE }),
      item('gold_boots', 15, 1, 1, { enchant: ONE }),
      item('gold_chestplate', 15, 1, 1, { enchant: ONE }),
      item('gold_helmet', 15, 1, 1, { enchant: ONE }),
      item('gold_leggings', 15, 1, 1, { enchant: ONE }),
      item('glistering_melon_slice', 5, 4, 12),
      empty(5),
      empty(5),
      item('golden_carrot', 5, 4, 12),
      item('clock', 5, 1, 1),
      item('gold_ingot', 5, 2, 8),
      empty(1),
      item('enchanted_golden_apple', 1, 1, 1),
      item('gold_block', 1, 1, 2),
  ]),
]

const NETHER_FORTRESS: StructureLootTable = [
  pool(2, 4, [
      item('diamond', 5, 1, 3),
      item('iron_ingot', 5, 1, 5),
      item('gold_ingot', 15, 1, 3),
      item('gold_sword', 5, 1, 1),
      item('gold_chestplate', 5, 1, 1),
      item('flint_and_steel', 5, 1, 1),
      item('nether_wart', 5, 3, 7),
      item('saddle', 10, 1, 1),
      empty(8),
      empty(5),
      empty(5),
      empty(3),
      item('obsidian', 2, 2, 4),
  ]),
]

const BASTION_REMNANT: StructureLootTable = [
  pool(1, 1, [
      item('diamond_pickaxe', 6, 1, 1, { enchant: ONE }),
      item('diamond_shovel', 6, 1, 1),
      empty(6),
      empty(12),
      item('netherite_scrap', 4, 1, 1),
      empty(10),
      empty(9),
      empty(5),
      item('golden_carrot', 12, 6, 17),
      item('golden_apple', 9, 1, 1),
      item('enchanted_book', 10, 1, 1, { enchant: only('soul_speed') }),
  ]),
  pool(2, 2, [
      item('iron_sword', 2, 1, 1, { remaining: left(0.1, 0.9), enchant: ONE }),
      item('iron_block', 2, 1, 1),
      item('gold_boots', 1, 1, 1, { enchant: only('soul_speed') }),
      item('gold_axe', 1, 1, 1, { enchant: ONE }),
      item('gold_block', 2, 1, 1),
      empty(1),
      item('gold_ingot', 2, 1, 6),
      item('iron_ingot', 2, 1, 6),
      item('gold_sword', 1, 1, 1),
      item('gold_chestplate', 1, 1, 1),
      item('gold_helmet', 1, 1, 1),
      item('gold_leggings', 1, 1, 1),
      item('gold_boots', 1, 1, 1),
      empty(2),
  ]),
  pool(3, 4, [
      empty(2),
      empty(1),
      empty(2),
      empty(1),
      empty(1),
      item('obsidian', 1, 4, 6),
      item('gold_nugget', 1, 2, 8),
      item('string', 1, 4, 6),
      item('arrow', 2, 5, 17),
      item('cooked_porkchop', 1, 1, 1),
  ]),
  pool(1, 1, [
      empty(9),
      item('netherite_upgrade_smithing_template', 1, 1, 1),
  ]),
]

const END_CITY: StructureLootTable = [
  pool(2, 6, [
      item('diamond', 5, 2, 7),
      item('iron_ingot', 10, 4, 8),
      item('gold_ingot', 15, 2, 7),
      item('emerald', 2, 2, 6),
      empty(5),
      item('saddle', 3, 1, 1),
      empty(1),
      empty(1),
      empty(1),
      empty(1),
      item('diamond_sword', 3, 1, 1, { enchant: atLevel(20, 39) }),
      empty(3),
      item('diamond_boots', 3, 1, 1, { enchant: atLevel(20, 39) }),
      item('diamond_chestplate', 3, 1, 1, { enchant: atLevel(20, 39) }),
      item('diamond_leggings', 3, 1, 1, { enchant: atLevel(20, 39) }),
      item('diamond_helmet', 3, 1, 1, { enchant: atLevel(20, 39) }),
      item('diamond_pickaxe', 3, 1, 1, { enchant: atLevel(20, 39) }),
      item('diamond_shovel', 3, 1, 1, { enchant: atLevel(20, 39) }),
      item('iron_sword', 3, 1, 1, { enchant: atLevel(20, 39) }),
      item('iron_boots', 3, 1, 1, { enchant: atLevel(20, 39) }),
      item('iron_chestplate', 3, 1, 1, { enchant: atLevel(20, 39) }),
      item('iron_leggings', 3, 1, 1, { enchant: atLevel(20, 39) }),
      item('iron_helmet', 3, 1, 1, { enchant: atLevel(20, 39) }),
      item('iron_pickaxe', 3, 1, 1, { enchant: atLevel(20, 39) }),
      item('iron_shovel', 3, 1, 1, { enchant: atLevel(20, 39) }),
  ]),
]

/** 26.3 has no monument chest. These weights, counts and roll counts have no external source. */
const OCEAN_MONUMENT: StructureLootTable = [
  pool(1, 1, [
      item('gold_ingot', 1, 1, 5),
  ]),
  pool(3, 5, [
      item('prismarine_shard', 10, 1, 4),
      item('cod', 5, 1, 3),
      item('salmon', 5, 1, 3),
      item('ink_sac', 5, 1, 4),
      item('lapis_lazuli', 5, 1, 10),
  ]),
]

/** 26.3 has no hut chest: items and weights are the witch's drops. The roll count 3-5 has no external source. */
const SWAMP_HUT: StructureLootTable = [
  pool(3, 5, [
      item('glowstone_dust', 1, 1, 2),
      item('sugar', 1, 1, 2),
      item('spider_eye', 1, 1, 2),
      item('glass_bottle', 1, 1, 2),
      item('gunpowder', 1, 1, 2),
      item('stick', 2, 1, 2),
  ]),
  pool(1, 1, [
      item('redstone_dust', 1, 4, 8),
  ]),
]

/** 26.3 excavates these instead: archaeology/trail_ruins_common weights. The roll count 3-6 has no external source. */
const TRAIL_RUINS: StructureLootTable = [
  pool(3, 6, [
      item('emerald', 2, 1, 1),
      item('wheat', 2, 1, 1),
      item('wooden_hoe', 2, 1, 1),
      item('brick', 2, 1, 1),
      item('yellow_dye', 2, 1, 1),
      item('blue_dye', 2, 1, 1),
      item('light_blue_dye', 2, 1, 1),
      item('white_dye', 2, 1, 1),
      item('orange_dye', 2, 1, 1),
      item('gold_nugget', 1, 1, 1),
      item('coal', 1, 1, 1),
      item('wheat_seeds', 1, 1, 1),
      item('string', 1, 1, 1),
  ]),
]

const ELYTRA: StructureLootTable = [
  pool(1, 1, [
      item('elytra', 1, 1, 1),
  ]),
]

export const STRUCTURE_LOOT_NAMES = [
  'ancient-city',
  'bastion-remnant',
  'buried-treasure',
  'desert-pyramid',
  'end-city',
  'end-ship',
  'igloo',
  'jungle-pyramid',
  'mineshaft',
  'nether-fortress',
  'ocean-monument',
  'ocean-ruin',
  'pillager-outpost',
  'ruined-nether-portal',
  'shipwreck',
  'stronghold',
  'swamp-hut',
  'trail-ruins',
  'trial-chambers',
  'village',
  'woodland-mansion',
  'woodland-mansion-single-chunk',
] as const

export type StructureLootName = typeof STRUCTURE_LOOT_NAMES[number]

/** A chest draws one of the listed tables with equal probability. Two shipwreck chests share one name. */
export const STRUCTURE_LOOT_TABLES: Readonly<Record<StructureLootName, ReadonlyArray<StructureLootTable>>> = {
  'ancient-city': [ANCIENT_CITY],
  'bastion-remnant': [BASTION_REMNANT],
  'buried-treasure': [BURIED_TREASURE],
  'desert-pyramid': [DESERT_PYRAMID],
  'end-city': [END_CITY],
  'end-ship': [[...END_CITY, ...ELYTRA]],
  igloo: [IGLOO],
  'jungle-pyramid': [JUNGLE_PYRAMID],
  mineshaft: [MINESHAFT],
  'nether-fortress': [NETHER_FORTRESS],
  'ocean-monument': [OCEAN_MONUMENT],
  'ocean-ruin': [OCEAN_RUIN],
  'pillager-outpost': [PILLAGER_OUTPOST],
  'ruined-nether-portal': [RUINED_NETHER_PORTAL],
  shipwreck: [SHIPWRECK_SUPPLY, SHIPWRECK_TREASURE],
  stronghold: [STRONGHOLD],
  'swamp-hut': [SWAMP_HUT],
  'trail-ruins': [TRAIL_RUINS],
  'trial-chambers': [TRIAL_CHAMBERS],
  village: [VILLAGE],
  'woodland-mansion': [WOODLAND_MANSION],
  'woodland-mansion-single-chunk': [WOODLAND_MANSION],
}
