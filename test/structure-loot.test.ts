import { describe, expect, it } from '@effect/vitest'
import { Result } from 'effect'
import { maxStackCountForStack } from '@nerima-games/mc-kernel'
import { CHEST_CONTAINER_CAPACITY, type ContainerSlot } from '../src/domain/container-storage.js'
import { enchantmentAppliesTo, enchantmentRuleFor, enchantmentsConflict } from '../src/domain/enchantment.js'
import { isDamageableItemType, isValidDurabilityForItem } from '../src/domain/equipment.js'
import {
  rollStructureLootSlots,
  STRUCTURE_LOOT_NAMES,
  structureLootName,
  structureLootSeed,
  type StructureLootName,
} from '../src/domain/structure-loot.js'

/** Every `lootTable` mc-worldgen writes, plus the single-chunk mansion. */
const EXPECTED_NAMES = [
  'ancient-city', 'bastion-remnant', 'buried-treasure', 'desert-pyramid', 'end-city', 'end-ship', 'igloo',
  'jungle-pyramid', 'mineshaft', 'nether-fortress', 'ocean-monument', 'ocean-ruin', 'pillager-outpost',
  'ruined-nether-portal', 'shipwreck', 'stronghold', 'swamp-hut', 'trail-ruins', 'trial-chambers', 'village',
  'woodland-mansion', 'woodland-mansion-single-chunk',
]

const roll = (name: StructureLootName, seed: string): ReadonlyArray<ContainerSlot> => {
  const parsed = structureLootSeed(seed)
  if (Result.isFailure(parsed)) throw new Error(`invalid seed ${seed}`)
  return rollStructureLootSlots(name, parsed.success)
}

const seedAt = (name: string, index: number, x = 8, y = 40, z = -5): string =>
  `${name}:${String(index)}:2:3:${String(x)}:${String(y)}:${String(z)}`

const stacks = (slots: ReadonlyArray<ContainerSlot>) => slots.filter((slot) => slot !== null)

const DRAWS = 10_000

/** Enough chests to meet every item and enchanting path, for the checks that need no probability. */
const SAMPLE = 1_000

const drawn = new Map<StructureLootName, Array<ReadonlyArray<ContainerSlot>>>()
const draws = (name: StructureLootName, count = SAMPLE) => {
  const cached = drawn.get(name) ?? []
  drawn.set(name, cached)
  while (cached.length < count) cached.push(roll(name, seedAt(name, cached.length)))
  return cached.slice(0, count)
}

const enchantmentsOf = (stack: NonNullable<ContainerSlot>): ReadonlyArray<readonly [string, number]> => {
  const component = stack.components.storedEnchantments ?? stack.components.enchantments
  return component === undefined
    ? []
    : Object.entries(component).map(([id, level]) => [id.replace('minecraft:', ''), Number(level)] as const)
}

/**
 * Chest probability in percent, written out from the loot design tables for the items listed on exactly one
 * row, so the data under test is not its own oracle. The invented tables have no such column. A shipwreck chest
 * takes either of two tables, so each of its items appears half as often as in its own table.
 */
const MANSION = {
  golden_apple: 25.5, enchanted_golden_apple: 3.7, diamond_hoe: 25.5, diamond_chestplate: 9.1,
  enchanted_book: 17.6, iron_ingot: 13.5, gold_ingot: 6.9, bread: 25.5, wheat: 25.5, bucket: 13.5,
  redstone_dust: 19.7, coal: 19.7, bone: 57.8, gunpowder: 57.8, rotten_flesh: 57.8, string: 57.8,
}
const END_CITY = {
  diamond: 20.4, iron_ingot: 37, gold_ingot: 50.6, emerald: 8.6, saddle: 12.7, diamond_sword: 12.7,
  diamond_boots: 12.7, diamond_chestplate: 12.7, diamond_leggings: 12.7, diamond_helmet: 12.7,
  diamond_pickaxe: 12.7, diamond_shovel: 12.7, iron_sword: 12.7, iron_boots: 12.7, iron_chestplate: 12.7,
  iron_leggings: 12.7, iron_helmet: 12.7, iron_pickaxe: 12.7, iron_shovel: 12.7,
}
const SUPPLY_PERCENT = {
  paper: 46.4, potato: 42.1, poisonous_potato: 42.1, carrot: 42.1, wheat: 42.1, coal: 37.3, rotten_flesh: 32.2,
  gunpowder: 20.8, tnt: 7.5, leather_helmet: 20.8, leather_chestplate: 20.8, leather_leggings: 20.8,
  leather_boots: 20.8,
}
const TREASURE_PERCENT = {
  iron_ingot: 97.4, gold_ingot: 26.5, emerald: 73.7, diamond: 14.1, gold_nugget: 36.6, lapis_lazuli: 61.5,
}
const CHEST_PERCENT: Partial<Record<StructureLootName, Readonly<Record<string, number>>>> = {
  'desert-pyramid': {
    diamond: 5.9, iron_ingot: 17, gold_ingot: 17, emerald: 17, spider_eye: 27.1, leather: 22.2,
    enchanted_book: 22.2, golden_apple: 22.2, enchanted_golden_apple: 2.4, gunpowder: 59, string: 59, sand: 59,
  },
  'jungle-pyramid': {
    diamond: 12.7, iron_ingot: 37, gold_ingot: 50.6, emerald: 8.6, bone: 61.5, rotten_flesh: 52.9,
    leather: 12.7, enchanted_book: 4.4,
  },
  'woodland-mansion': MANSION,
  'woodland-mansion-single-chunk': MANSION,
  stronghold: {
    ender_pearl: 22.8, diamond: 7.3, iron_ingot: 22.8, gold_ingot: 11.9, redstone_dust: 11.9, bread: 32.9,
    apple: 32.9, iron_pickaxe: 11.9, iron_sword: 11.9, iron_chestplate: 11.9, iron_helmet: 11.9,
    iron_leggings: 11.9, iron_boots: 11.9, golden_apple: 2.5, leather: 2.5, enchanted_book: 2.5,
  },
  mineshaft: {
    golden_apple: 28.2, enchanted_golden_apple: 1.4, name_tag: 42.3, enchanted_book: 14.1, iron_pickaxe: 7,
    iron_ingot: 27.3, gold_ingot: 14.5, redstone_dust: 14.5, lapis_lazuli: 14.5, diamond: 8.9, coal: 27.3,
    bread: 38.7, glow_berries: 38.7, rail: 70.4, powered_rail: 23, torch: 57.8,
  },
  igloo: {
    apple: 70.4, coal: 70.4, gold_nugget: 55.3, stone_axe: 14.7, rotten_flesh: 55.3, emerald: 7.6,
    wheat: 55.3, golden_apple: 100,
  },
  village: {
    gold_nugget: 12.1, dandelion: 22.8, poppy: 12.1, potato: 74.2, bread: 74.2, apple: 74.2, book: 12.1,
    feather: 12.1, emerald: 22.8, sapling: 48.2,
  },
  'pillager-outpost': {
    wheat: 72.5, potato: 57.5, carrot: 57.5, string: 39.1, arrow: 39.1, iron_ingot: 30.5, enchanted_book: 11,
  },
  'buried-treasure': {
    iron_ingot: 99.4, gold_ingot: 88, tnt: 62.7, emerald: 53.1, diamond: 53.1, leather_chestplate: 16.7,
    iron_sword: 16.7, cooked_cod: 75, cooked_salmon: 75,
  },
  'ocean-ruin': {
    coal: 82.1, stone_axe: 28.5, rotten_flesh: 57.1, emerald: 15.4, wheat: 82.1, leather_chestplate: 8.3,
    gold_helmet: 8.3, fishing_rod: 41.7,
  },
  'ancient-city': {
    enchanted_golden_apple: 8.6, compass: 16.5, diamond_hoe: 16.5, leather: 16.5, diamond_leggings: 16.5,
    amethyst_shard: 23.7, glow_berries: 23.7, iron_leggings: 23.7, book: 36.5, bone: 36.5, coal: 47.4,
  },
  'trial-chambers': {
    diamond_block: 2.3, emerald_block: 11.2, diamond_axe: 11.2, diamond_pickaxe: 11.2, diamond: 21.5,
    amethyst_shard: 39.7, iron_block: 39.7,
  },
  'ruined-nether-portal': {
    obsidian: 46.4, flint: 46.4, flint_and_steel: 46.4, fire_charge: 46.4, golden_apple: 20.5,
    gold_nugget: 20.5, gold_sword: 20.5, gold_axe: 20.5, gold_hoe: 20.5, gold_shovel: 20.5,
    gold_pickaxe: 20.5, gold_boots: 20.5, gold_chestplate: 20.5, gold_helmet: 20.5, gold_leggings: 20.5,
    glistering_melon_slice: 7.3, golden_carrot: 7.3, clock: 7.3, gold_ingot: 7.3,
    enchanted_golden_apple: 1.5, gold_block: 1.5,
  },
  'nether-fortress': {
    diamond: 17.9, iron_ingot: 17.9, gold_ingot: 46.5, gold_sword: 17.9, gold_chestplate: 17.9,
    flint_and_steel: 17.9, nether_wart: 17.9, saddle: 33.3, obsidian: 7.5,
  },
  'bastion-remnant': {
    diamond_pickaxe: 6.7, diamond_shovel: 6.7, netherite_scrap: 4.5, golden_carrot: 13.5,
    golden_apple: 10.1, enchanted_book: 11.2, iron_sword: 19, iron_block: 19, gold_axe: 9.8, gold_block: 19,
    gold_ingot: 19, iron_ingot: 19, gold_sword: 9.8, gold_chestplate: 9.8, gold_helmet: 9.8,
    gold_leggings: 9.8, obsidian: 24.4, gold_nugget: 24.4, string: 24.4, arrow: 44.1, cooked_porkchop: 24.4,
    netherite_upgrade_smithing_template: 10,
  },
  'end-city': END_CITY,
  'end-ship': { ...END_CITY, elytra: 100 },
  shipwreck: Object.fromEntries(
    Object.entries({ ...SUPPLY_PERCENT, ...TREASURE_PERCENT }).map(([item, percent]) => [item, percent / 2]),
  ),
}

type Ranges = Readonly<Record<string, readonly [number, number]>>

/**
 * Smallest and largest count of one stack for every item a chest may hold, written out from the loot design
 * tables. A shipwreck chest draws one of two tables that share no item.
 */
const MANSION_COUNTS: Ranges = {
  golden_apple: [1, 1], enchanted_golden_apple: [1, 1], diamond_hoe: [1, 1], diamond_chestplate: [1, 1],
  enchanted_book: [1, 1], iron_ingot: [1, 4], gold_ingot: [1, 4], bread: [1, 1], wheat: [1, 4],
  bucket: [1, 1], redstone_dust: [1, 4], coal: [1, 4], bone: [1, 8], gunpowder: [1, 8], rotten_flesh: [1, 8],
  string: [1, 8],
}
const END_CITY_COUNTS: Ranges = {
  diamond: [2, 7], iron_ingot: [4, 8], gold_ingot: [2, 7], emerald: [2, 6], saddle: [1, 1],
  diamond_sword: [1, 1], diamond_boots: [1, 1], diamond_chestplate: [1, 1], diamond_leggings: [1, 1],
  diamond_helmet: [1, 1], diamond_pickaxe: [1, 1], diamond_shovel: [1, 1], iron_sword: [1, 1],
  iron_boots: [1, 1], iron_chestplate: [1, 1], iron_leggings: [1, 1], iron_helmet: [1, 1],
  iron_pickaxe: [1, 1], iron_shovel: [1, 1],
}
const TABLE_COUNTS: Readonly<Record<StructureLootName, Ranges>> = {
  'desert-pyramid': {
    diamond: [1, 3], iron_ingot: [1, 5], gold_ingot: [2, 7], emerald: [1, 3], bone: [1, 8], spider_eye: [1, 3],
    rotten_flesh: [1, 8], leather: [1, 5], enchanted_book: [1, 1], golden_apple: [1, 1],
    enchanted_golden_apple: [1, 1], gunpowder: [1, 8], string: [1, 8], sand: [1, 8],
  },
  'jungle-pyramid': {
    diamond: [1, 3], iron_ingot: [1, 5], gold_ingot: [2, 7], emerald: [1, 3], bone: [4, 6],
    rotten_flesh: [3, 7], leather: [1, 5], enchanted_book: [1, 1],
  },
  shipwreck: {
    paper: [1, 12], potato: [2, 6], poisonous_potato: [2, 6], carrot: [4, 8], wheat: [8, 21], coal: [2, 8],
    rotten_flesh: [5, 24], gunpowder: [1, 5], tnt: [1, 2], leather_helmet: [1, 1], leather_chestplate: [1, 1],
    leather_leggings: [1, 1], leather_boots: [1, 1], iron_ingot: [1, 5], gold_ingot: [1, 5], emerald: [1, 5],
    diamond: [1, 1], gold_nugget: [1, 10], lapis_lazuli: [1, 10],
  },
  stronghold: {
    ender_pearl: [1, 1], diamond: [1, 3], iron_ingot: [1, 5], gold_ingot: [1, 3], redstone_dust: [4, 9],
    bread: [1, 3], apple: [1, 3], iron_pickaxe: [1, 1], iron_sword: [1, 1], iron_chestplate: [1, 1],
    iron_helmet: [1, 1], iron_leggings: [1, 1], iron_boots: [1, 1], golden_apple: [1, 1], leather: [1, 5],
    enchanted_book: [1, 1],
  },
  mineshaft: {
    golden_apple: [1, 1], enchanted_golden_apple: [1, 1], name_tag: [1, 1], enchanted_book: [1, 1],
    iron_pickaxe: [1, 1], iron_ingot: [1, 5], gold_ingot: [1, 3], redstone_dust: [4, 9], lapis_lazuli: [4, 9],
    diamond: [1, 2], coal: [3, 8], bread: [1, 3], glow_berries: [3, 6], rail: [4, 8], powered_rail: [1, 4],
    torch: [1, 16],
  },
  igloo: {
    apple: [1, 3], coal: [1, 4], gold_nugget: [1, 3], stone_axe: [1, 1], rotten_flesh: [1, 1], emerald: [1, 1],
    wheat: [2, 3], golden_apple: [1, 1],
  },
  village: {
    gold_nugget: [1, 3], dandelion: [1, 1], poppy: [1, 1], potato: [1, 7], bread: [1, 4], apple: [1, 5],
    book: [1, 1], feather: [1, 1], emerald: [1, 4], sapling: [1, 2],
  },
  'pillager-outpost': {
    wheat: [3, 5], potato: [2, 5], carrot: [3, 5], string: [1, 6], arrow: [2, 7], iron_ingot: [1, 3],
    enchanted_book: [1, 1],
  },
  'buried-treasure': {
    iron_ingot: [1, 4], gold_ingot: [1, 4], tnt: [1, 2], emerald: [4, 8], diamond: [1, 2],
    leather_chestplate: [1, 1], iron_sword: [1, 1], cooked_cod: [2, 4], cooked_salmon: [2, 4],
  },
  'ocean-ruin': {
    coal: [1, 4], stone_axe: [1, 1], rotten_flesh: [1, 1], emerald: [1, 1], wheat: [2, 3],
    leather_chestplate: [1, 1], gold_helmet: [1, 1], fishing_rod: [1, 1],
  },
  'ancient-city': {
    enchanted_golden_apple: [1, 2], compass: [1, 1], diamond_hoe: [1, 1], leather: [1, 5],
    diamond_leggings: [1, 1], enchanted_book: [1, 1], amethyst_shard: [1, 15], glow_berries: [1, 15],
    iron_leggings: [1, 1], book: [3, 10], bone: [1, 15], coal: [6, 15], potion_of_regeneration: [1, 1],
  },
  'trial-chambers': {
    diamond_block: [1, 1], emerald_block: [1, 3], diamond_axe: [1, 1], diamond_pickaxe: [1, 1],
    diamond: [1, 2], amethyst_shard: [8, 20], iron_block: [1, 2],
  },
  'ruined-nether-portal': {
    obsidian: [1, 2], flint: [1, 4], flint_and_steel: [1, 1], fire_charge: [1, 1], golden_apple: [1, 1],
    gold_nugget: [4, 24], gold_sword: [1, 1], gold_axe: [1, 1], gold_hoe: [1, 1], gold_shovel: [1, 1],
    gold_pickaxe: [1, 1], gold_boots: [1, 1], gold_chestplate: [1, 1], gold_helmet: [1, 1],
    gold_leggings: [1, 1], glistering_melon_slice: [4, 12], golden_carrot: [4, 12], clock: [1, 1],
    gold_ingot: [2, 8], enchanted_golden_apple: [1, 1], gold_block: [1, 2],
  },
  'nether-fortress': {
    diamond: [1, 3], iron_ingot: [1, 5], gold_ingot: [1, 3], gold_sword: [1, 1], gold_chestplate: [1, 1],
    flint_and_steel: [1, 1], nether_wart: [3, 7], saddle: [1, 1], obsidian: [2, 4],
  },
  'bastion-remnant': {
    diamond_pickaxe: [1, 1], diamond_shovel: [1, 1], netherite_scrap: [1, 1], golden_carrot: [6, 17],
    golden_apple: [1, 1], enchanted_book: [1, 1], iron_sword: [1, 1], iron_block: [1, 1], gold_boots: [1, 1],
    gold_axe: [1, 1], gold_block: [1, 1], gold_ingot: [1, 6], iron_ingot: [1, 6], gold_sword: [1, 1],
    gold_chestplate: [1, 1], gold_helmet: [1, 1], gold_leggings: [1, 1], obsidian: [4, 6], gold_nugget: [2, 8],
    string: [4, 6], arrow: [5, 17], cooked_porkchop: [1, 1], netherite_upgrade_smithing_template: [1, 1],
  },
  'end-city': END_CITY_COUNTS,
  'end-ship': { ...END_CITY_COUNTS, elytra: [1, 1] },
  'woodland-mansion': MANSION_COUNTS,
  'woodland-mansion-single-chunk': MANSION_COUNTS,
  'ocean-monument': {
    gold_ingot: [1, 5], prismarine_shard: [1, 4], cod: [1, 3], salmon: [1, 3], ink_sac: [1, 4],
    lapis_lazuli: [1, 10],
  },
  'swamp-hut': {
    glowstone_dust: [1, 2], sugar: [1, 2], spider_eye: [1, 2], glass_bottle: [1, 2], gunpowder: [1, 2],
    stick: [1, 2], redstone_dust: [4, 8],
  },
  'trail-ruins': Object.fromEntries([
    'emerald', 'wheat', 'wooden_hoe', 'brick', 'yellow_dye', 'blue_dye', 'light_blue_dye', 'white_dye',
    'orange_dye', 'gold_nugget', 'coal', 'wheat_seeds', 'string',
  ].map((item) => [item, [1, 1] as const])),
}

describe('structure loot', () => {
  it('knows exactly the chest names mc-worldgen writes', () => {
    expect([...STRUCTURE_LOOT_NAMES].sort()).toStrictEqual(EXPECTED_NAMES)
    for (const name of EXPECTED_NAMES) expect(Result.isSuccess(structureLootName(name))).toBe(true)
  })

  it.each(STRUCTURE_LOOT_NAMES)('%s fills 27 slots the same way for the same seed', (name) => {
    for (let index = 0; index < 20; index += 1) {
      const slots = roll(name, seedAt(name, index))
      expect(slots).toHaveLength(CHEST_CONTAINER_CAPACITY)
      expect(roll(name, seedAt(name, index))).toStrictEqual(slots)
    }
  })

  it('rolls differently for two chests that differ only in position', () => {
    expect(roll('desert-pyramid', seedAt('desert-pyramid', 1, 8, 40, -5)))
      .not.toStrictEqual(roll('desert-pyramid', seedAt('desert-pyramid', 1, 9, 40, -5)))
  })

  it.each(Object.entries(CHEST_PERCENT))('%s puts each item in a chest as often as designed', (name, expected) => {
    const parsed = structureLootName(name)
    if (Result.isFailure(parsed)) throw new Error(`unknown name ${name}`)
    const chests = draws(parsed.success, DRAWS).map((slots) => new Set<string>(stacks(slots).map((slot) => slot.item)))
    for (const [item, percent] of Object.entries(expected)) {
      const actual = chests.filter((items) => items.has(item)).length / DRAWS * 100
      expect(Math.abs(actual - percent), `${item}: ${String(actual)}% for ${String(percent)}%`).toBeLessThanOrEqual(2)
    }
  }, 60_000)

  it.each(STRUCTURE_LOOT_NAMES)('%s holds exactly its items, in counts spanning their ranges', (name) => {
    const seen: Record<string, [number, number]> = {}
    for (const stack of draws(name, DRAWS).flatMap(stacks)) {
      const [min, max] = seen[stack.item] ?? [stack.count, stack.count]
      seen[stack.item] = [Math.min(min, stack.count), Math.max(max, stack.count)]
      expect(stack.count).toBeLessThanOrEqual(maxStackCountForStack(stack))
      expect(isDamageableItemType(stack.item)
        ? isValidDurabilityForItem(stack.item, stack.durability)
        : stack.durability === null).toBe(true)
    }
    expect(seen).toStrictEqual(TABLE_COUNTS[name])
  }, 60_000)

  it('fills each shipwreck chest from one of its two tables, about half from each', () => {
    const chests = draws('shipwreck', DRAWS).map((slots) => stacks(slots).map((slot) => slot.item))
    const from = (table: Readonly<Record<string, number>>) =>
      chests.filter((items) => items.length > 0 && items.every((item) => item in table)).length / DRAWS * 100
    const supply = from(SUPPLY_PERCENT)
    const treasure = from(TREASURE_PERCENT)
    expect(chests.every((items) =>
      items.every((item) => item in SUPPLY_PERCENT) || items.every((item) => item in TREASURE_PERCENT))).toBe(true)
    expect(Math.abs(supply - 50)).toBeLessThanOrEqual(2)
    expect(Math.abs(treasure - 50)).toBeLessThanOrEqual(2)
  }, 60_000)

  it.each([
    ['ancient-city', 'diamond_hoe', 0.8, 1],
    ['bastion-remnant', 'iron_sword', 0.1, 0.9],
    ['trial-chambers', 'diamond_axe', 0.1, 0.5],
  ] as const)('%s hands out a worn %s', (name, item, min, max) => {
    const remaining = draws(name).flatMap(stacks).filter((stack) => stack.item === item)
      .map((stack) => stack.durability!.current / stack.durability!.max)
    expect(Math.min(...remaining)).toBeGreaterThanOrEqual(min)
    expect(Math.min(...remaining)).toBeLessThan(min + 0.05)
    expect(Math.max(...remaining)).toBeLessThanOrEqual(max + 0.001)
    expect(Math.max(...remaining)).toBeGreaterThan(max - 0.05)
  })

  it.each(STRUCTURE_LOOT_NAMES)('%s only enchants with compatible enchantments the item accepts', (name) => {
    for (const stack of draws(name).flatMap(stacks)) {
      const enchantments = enchantmentsOf(stack)
      if (stack.item === 'enchanted_book') expect(enchantments.length).toBeGreaterThanOrEqual(1)
      for (const [index, [id, level]] of enchantments.entries()) {
        expect(level).toBeGreaterThanOrEqual(1)
        expect(level).toBeLessThanOrEqual(Number(enchantmentRuleFor(id)!.maxLevel))
        if (stack.item !== 'enchanted_book') expect(enchantmentAppliesTo(id, stack.item), `${id} on ${stack.item}`).toBe(true)
        expect(enchantments.slice(index + 1).some(([other]) => other === id || enchantmentsConflict(id, other))).toBe(false)
      }
    }
  })

  it('enchants the gear the tables mark, including the rows above table level 30', () => {
    for (const [name, item] of [
      ['ancient-city', 'diamond_hoe'], ['ancient-city', 'diamond_leggings'], ['end-city', 'diamond_boots'],
      ['end-city', 'iron_shovel'], ['bastion-remnant', 'diamond_pickaxe'],
    ] as const) {
      const found = draws(name).flatMap(stacks).filter((stack) => stack.item === item)
      expect(found.some((stack) => enchantmentsOf(stack).length > 0), `${name} ${item}`).toBe(true)
    }
  })

  it('keeps single-enchantment books to their enchantment', () => {
    const ids = new Set(draws('ancient-city').flatMap(stacks).flatMap(enchantmentsOf).map(([id]) => id))
    expect(ids.has('swift_sneak')).toBe(true)
    const bastion = new Set(draws('bastion-remnant').flatMap(stacks).flatMap(enchantmentsOf).map(([id]) => id))
    expect(bastion.has('soul_speed')).toBe(true)
    const treasure = new Set(draws('buried-treasure').flatMap(stacks).flatMap(enchantmentsOf).map(([id]) => id))
    expect(treasure.has('swift_sneak') || treasure.has('soul_speed') || treasure.has('wind_burst')).toBe(false)
  })

  it('rejects names and seeds it does not know', () => {
    expect(Result.isFailure(structureLootName('bonus-chest'))).toBe(true)
    expect(Result.isFailure(structureLootName('toString'))).toBe(true)
    expect(Result.isFailure(structureLootName(1))).toBe(true)
    expect(Result.isFailure(structureLootSeed('igloo:1:2'))).toBe(true)
    expect(Result.isFailure(structureLootSeed(undefined))).toBe(true)
  })
})
