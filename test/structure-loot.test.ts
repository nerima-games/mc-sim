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
 * row, so the data under test is not its own oracle. Shipwreck and the invented tables have no such column.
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
}

/** Smallest and largest count one stack may hold, where a table invented for this repo states them. */
const INVENTED_COUNTS: Partial<Record<StructureLootName, Readonly<Record<string, readonly [number, number]>>>> = {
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

  it.each(STRUCTURE_LOOT_NAMES)('%s keeps counts and durability valid', (name) => {
    const counts = INVENTED_COUNTS[name]
    const all = draws(name).flatMap(stacks)
    expect(all.length).toBeGreaterThan(0)
    for (const stack of all) {
      expect(stack.count).toBeGreaterThanOrEqual(1)
      expect(stack.count).toBeLessThanOrEqual(maxStackCountForStack(stack))
      expect(isDamageableItemType(stack.item)
        ? isValidDurabilityForItem(stack.item, stack.durability)
        : stack.durability === null).toBe(true)
      if (counts === undefined) continue
      const range = counts[stack.item]
      expect(range, stack.item).toBeDefined()
      expect(stack.count).toBeGreaterThanOrEqual(range![0])
      expect(stack.count).toBeLessThanOrEqual(range![1])
    }
  })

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
      ['end-city', 'iron_shovel'], ['bastion-remnant', 'diamond_pickaxe'], ['woodland-mansion', 'diamond_chestplate'],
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
