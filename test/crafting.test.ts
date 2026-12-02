/**
 * Crafting against the inventory: what is consumed, what is produced, and what
 * happens when the craft cannot complete.
 *
 * The load-bearing property is ALL-OR-NOTHING. Two of these tests are named
 * REGRESSION per docs/testing.md §4.5, because a partially applied craft is not
 * a wrong number on a screen — it deletes or duplicates the player's items, and
 * the deletion is silent.
 */
import { describe, expect, it } from '@effect/vitest'
import { Effect, Fiber, Result } from 'effect'
import { makeInventoryService } from '../src/application/inventory-service'
import { craftFromGrid as craftFromGridResult, ingredientCost } from '../src/domain/crafting'
import {
  addItem as addItemResult,
  countOf,
  emptyInventory,
  INVENTORY_SLOT_COUNT,
  itemStack as itemStackResult,
  maxStackCountForItem,
  type Inventory,
  type ItemStack,
} from '../src/domain/inventory'
import type { ItemType } from '@nerima-games/mc-kernel'
import {
  anyOf as anyOfResult,
  exactly as exactlyResult,
  RecipeGridDimension,
  RecipeStationTag,
  craftGrid as craftGridResult,
  shapelessRecipe as shapelessRecipeResult,
  type CraftGrid,
} from '../src/domain/recipe'
import {
  STARTER_RECIPES as starterRecipesResult,
  VANILLA_CRAFTING_RECIPES,
} from '../src/domain/recipe-data'

const requireSuccess = <A, E>(result: Result.Result<A, E>): A => {
  if (Result.isFailure(result)) throw result.failure
  return result.success
}

const itemStack = (...args: Parameters<typeof itemStackResult>): ItemStack =>
  requireSuccess(itemStackResult(...args))
const addItem = (...args: Parameters<typeof addItemResult>) => requireSuccess(addItemResult(...args))
const craftGrid = (...args: Parameters<typeof craftGridResult>): CraftGrid =>
  requireSuccess(craftGridResult(...args))
const craftFromGrid = (...args: Parameters<typeof craftFromGridResult>) =>
  requireSuccess(craftFromGridResult(...args))
const shapelessRecipe = (
  id: Parameters<typeof shapelessRecipeResult>[0],
  items: Parameters<typeof shapelessRecipeResult>[1],
  output: ItemStack,
) => requireSuccess(shapelessRecipeResult(id, items, Result.succeed(output)))
const anyOf = (...args: Parameters<typeof anyOfResult>) => requireSuccess(anyOfResult(...args))
const exactly = (...args: Parameters<typeof exactlyResult>) => requireSuccess(exactlyResult(...args))
const STARTER_RECIPES = requireSuccess(starterRecipesResult)

const LEGEND: Readonly<Record<string, ItemType>> = {
  P: 'oak_planks',
  S: 'stick',
  L: 'oak_log',
  D: 'dirt',
  C: 'cobblestone',
  I: 'iron_ingot',
  M: 'diamond',
  E: 'ender_pearl',
  Z: 'blaze_powder',
}

const gridOf = (...rows: ReadonlyArray<string>): CraftGrid => {
  const width = rows.reduce((widest, row) => Math.max(widest, row.length), 0)
  return craftGrid(
    width,
    rows.length,
    rows.flatMap((row) => Array.from({ length: width }, (_unused, x) => LEGEND[row[x] ?? ' '])),
  )
}

const stocked = (entries: ReadonlyArray<readonly [ItemType, number]>): Inventory =>
  entries.reduce((inventory, [item, count]) => addItem(inventory, item, count).inventory, emptyInventory())

const AMBIGUOUS_RECIPES = [
  ...STARTER_RECIPES,
  shapelessRecipe('test:stick-from-loose-planks', ['oak_planks', 'oak_planks'], itemStack('stick', 2)),
]

// The stick grid: two planks in a column. Costs 2 planks, yields 4 sticks.
const STICK_GRID = gridOf('P', 'P')

const IRON_ARMOR_CRAFTS = [
  { recipeId: 'mc-sim:iron-helmet', output: 'iron_helmet', ingots: 5, rows: ['III', 'I I'] },
  {
    recipeId: 'mc-sim:iron-chestplate',
    output: 'iron_chestplate',
    ingots: 8,
    rows: ['I I', 'III', 'III'],
  },
  {
    recipeId: 'mc-sim:iron-leggings',
    output: 'iron_leggings',
    ingots: 7,
    rows: ['III', 'I I', 'I I'],
  },
  { recipeId: 'mc-sim:iron-boots', output: 'iron_boots', ingots: 4, rows: ['I I', 'I I'] },
] as const

const SWORD_CRAFTS = [
  {
    recipeId: 'mc-sim:wooden-sword',
    output: 'wooden_sword',
    material: 'oak_planks',
    rows: ['P', 'P', 'S'],
  },
  {
    recipeId: 'mc-sim:stone-sword',
    output: 'stone_sword',
    material: 'cobblestone',
    rows: ['C', 'C', 'S'],
  },
  {
    recipeId: 'mc-sim:iron-sword',
    output: 'iron_sword',
    material: 'iron_ingot',
    rows: ['I', 'I', 'S'],
  },
  {
    recipeId: 'mc-sim:diamond-sword',
    output: 'diamond_sword',
    material: 'diamond',
    rows: ['M', 'M', 'S'],
  },
] as const

describe('ingredientCost', () => {
  it.effect('charges one item per occupied cell, whatever the stack in it holds', () =>
    Effect.sync(() => {
      // A cell holding 12 planks still costs one plank, which is the rule that
      // makes "hold a stack in the grid and craft repeatedly" work.
      const fat: CraftGrid = {
        width: RecipeGridDimension(1),
        height: RecipeGridDimension(2),
        cells: [itemStack('oak_planks', 12), itemStack('oak_planks', 3)],
      }
      expect([...ingredientCost(fat)]).toStrictEqual([['oak_planks', 2]])
      expect([...ingredientCost(gridOf('PPP', ' S ', ' S '))]).toStrictEqual([
        ['oak_planks', 3],
        ['stick', 2],
      ])
      expect([...ingredientCost(craftGrid(3, 3, []))]).toStrictEqual([])
    }),
  )
})

describe('craftFromGrid', () => {
  it('passes the station to recipe matching', () => {
    const before = stocked([['oak_planks', 3], ['stick', 2]])
    const grid = gridOf('PPP', ' S ', ' S ')
    const context = { station: RecipeStationTag('crafting_table') }

    expect(craftFromGrid(before, VANILLA_CRAFTING_RECIPES, grid)).toStrictEqual({
      inventory: before,
      result: { _tag: 'NoMatch' },
    })
    const after = craftFromGrid(before, VANILLA_CRAFTING_RECIPES, grid, context)
    expect(after.result).toMatchObject({ _tag: 'Crafted', output: { item: 'wooden_pickaxe', count: 1 } })
    expect(countOf(after.inventory, 'oak_planks')).toBe(0)
    expect(countOf(after.inventory, 'stick')).toBe(0)
    expect(countOf(after.inventory, 'wooden_pickaxe')).toBe(1)
  })

  it.effect('charges each assigned ingredient count, aggregated by its matched item', () =>
    Effect.sync(() => {
      const recipe = shapelessRecipe(
        'test:counted-ingredients',
        [
          anyOf(['oak_planks', 'stick'], 2),
          exactly('oak_planks', 3),
          exactly('stick', 1),
        ],
        itemStack('torch', 1),
      )
      const grid: CraftGrid = {
        width: RecipeGridDimension(3),
        height: RecipeGridDimension(1),
        cells: [itemStack('oak_planks', 9), itemStack('oak_planks', 8), itemStack('stick', 7)],
      }
      const before = stocked([
        ['oak_planks', 7],
        ['stick', 4],
      ])

      const after = craftFromGrid(before, [recipe], grid)

      expect(after.result).toStrictEqual({
        _tag: 'Crafted',
        recipeId: 'test:counted-ingredients',
        output: itemStack('torch', 1),
      })
      expect(countOf(after.inventory, 'oak_planks')).toBe(2)
      expect(countOf(after.inventory, 'stick')).toBe(3)
      expect(countOf(after.inventory, 'torch')).toBe(1)
    }),
  )

  it.effect('reports the aggregate count shortfall and leaves inventory untouched', () =>
    Effect.sync(() => {
      const recipe = shapelessRecipe(
        'test:counted-ingredients',
        [
          anyOf(['oak_planks', 'stick'], 2),
          exactly('oak_planks', 3),
          exactly('stick', 1),
        ],
        itemStack('torch', 1),
      )
      const grid: CraftGrid = {
        width: RecipeGridDimension(3),
        height: RecipeGridDimension(1),
        cells: [itemStack('oak_planks', 9), itemStack('oak_planks', 8), itemStack('stick', 7)],
      }
      const before = stocked([['oak_planks', 4]])

      const after = craftFromGrid(before, [recipe], grid)

      expect(after.result).toStrictEqual({
        _tag: 'MissingIngredients',
        missing: [
          { item: 'oak_planks', short: 1 },
          { item: 'stick', short: 1 },
        ],
      })
      expect(after.inventory).toBe(before)
    }),
  )

  it.effect('crafts an Eye of Ender atomically from an ender pearl and blaze powder', () =>
    Effect.sync(() => {
      const before = stocked([
        ['ender_pearl', 1],
        ['blaze_powder', 1],
      ])
      const after = craftFromGrid(before, STARTER_RECIPES, gridOf('EZ'))

      expect(after.result).toStrictEqual({
        _tag: 'Crafted',
        recipeId: 'mc-sim:eye-of-ender',
        output: itemStack('eye_of_ender', 1),
      })
      expect(countOf(after.inventory, 'ender_pearl')).toBe(0)
      expect(countOf(after.inventory, 'blaze_powder')).toBe(0)
      expect(countOf(after.inventory, 'eye_of_ender')).toBe(1)
    }),
  )

  it.effect('an Eye of Ender craft short of blaze powder leaves the inventory untouched', () =>
    Effect.sync(() => {
      const before = stocked([['ender_pearl', 1]])
      const after = craftFromGrid(before, STARTER_RECIPES, gridOf('EZ'))

      expect(after.result).toStrictEqual({
        _tag: 'MissingIngredients',
        missing: [{ item: 'blaze_powder', short: 1 }],
      })
      expect(after.inventory).toBe(before)
      expect(countOf(after.inventory, 'ender_pearl')).toBe(1)
      expect(countOf(after.inventory, 'eye_of_ender')).toBe(0)
    }),
  )

  it.effect('consumes exactly the ingredients and produces exactly the result', () =>
    Effect.sync(() => {
      const before = stocked([['oak_planks', 10]])
      const after = craftFromGrid(before, STARTER_RECIPES, STICK_GRID)

      expect(after.result).toStrictEqual({
        _tag: 'Crafted',
        recipeId: 'mc-sim:stick',
        output: itemStack('stick', 4),
      })
      expect(countOf(after.inventory, 'oak_planks')).toBe(8)
      expect(countOf(after.inventory, 'stick')).toBe(4)
      // Nothing else moved.
      expect(after.inventory.slots.filter((slot) => slot !== undefined)).toHaveLength(2)
    }),
  )

  it.effect('crafts a chest atomically from eight oak planks', () =>
    Effect.sync(() => {
      const before = stocked([['oak_planks', 10]])
      const grid = gridOf('PPP', 'P P', 'PPP')
      const after = craftFromGrid(before, STARTER_RECIPES, grid)

      expect(after.result).toStrictEqual({
        _tag: 'Crafted',
        recipeId: 'mc-sim:chest',
        output: itemStack('chest', 1),
      })
      expect(countOf(after.inventory, 'oak_planks')).toBe(2)
      expect(countOf(after.inventory, 'chest')).toBe(1)
    }),
  )

  it.effect('a chest craft short of planks leaves the inventory untouched', () =>
    Effect.sync(() => {
      const before = stocked([['oak_planks', 7]])
      const after = craftFromGrid(before, STARTER_RECIPES, gridOf('PPP', 'P P', 'PPP'))

      expect(after.result).toStrictEqual({
        _tag: 'MissingIngredients',
        missing: [{ item: 'oak_planks', short: 1 }],
      })
      expect(after.inventory).toBe(before)
      expect(countOf(after.inventory, 'oak_planks')).toBe(7)
      expect(countOf(after.inventory, 'chest')).toBe(0)
    }),
  )

  it.effect('a chest craft with a full output inventory consumes nothing', () =>
    Effect.sync(() => {
      const before = stocked([
        ['dirt', (INVENTORY_SLOT_COUNT - 1) * maxStackCountForItem('dirt')],
        ['oak_planks', maxStackCountForItem('oak_planks')],
      ])
      const after = craftFromGrid(before, STARTER_RECIPES, gridOf('PPP', 'P P', 'PPP'))

      expect(after.result).toStrictEqual({ _tag: 'NoRoom' })
      expect(after.inventory).toBe(before)
      expect(countOf(after.inventory, 'oak_planks')).toBe(maxStackCountForItem('oak_planks'))
      expect(countOf(after.inventory, 'chest')).toBe(0)
    }),
  )

  it.effect('crafts a stone pickaxe atomically from cobblestone and sticks', () =>
    Effect.sync(() => {
      const before = stocked([
        ['cobblestone', 3],
        ['stick', 2],
      ])
      const after = craftFromGrid(before, STARTER_RECIPES, gridOf('CCC', ' S ', ' S '))

      expect(after.result).toStrictEqual({
        _tag: 'Crafted',
        recipeId: 'mc-sim:stone-pickaxe',
        output: itemStack('stone_pickaxe', 1),
      })
      expect(countOf(after.inventory, 'cobblestone')).toBe(0)
      expect(countOf(after.inventory, 'stick')).toBe(0)
      expect(countOf(after.inventory, 'stone_pickaxe')).toBe(1)
    }),
  )

  it.effect('a stone pickaxe craft short of materials leaves the inventory untouched', () =>
    Effect.sync(() => {
      const before = stocked([
        ['cobblestone', 2],
        ['stick', 1],
      ])
      const after = craftFromGrid(before, STARTER_RECIPES, gridOf('CCC', ' S ', ' S '))

      expect(after.result).toStrictEqual({
        _tag: 'MissingIngredients',
        missing: [
          { item: 'cobblestone', short: 1 },
          { item: 'stick', short: 1 },
        ],
      })
      expect(after.inventory).toBe(before)
      expect(countOf(after.inventory, 'stone_pickaxe')).toBe(0)
    }),
  )

  it.effect('a stone pickaxe craft with a full output inventory consumes nothing', () =>
    Effect.sync(() => {
      const before = stocked([
        ['dirt', (INVENTORY_SLOT_COUNT - 2) * maxStackCountForItem('dirt')],
        ['cobblestone', maxStackCountForItem('cobblestone')],
        ['stick', maxStackCountForItem('stick')],
      ])
      const after = craftFromGrid(before, STARTER_RECIPES, gridOf('CCC', ' S ', ' S '))

      expect(after.result).toStrictEqual({ _tag: 'NoRoom' })
      expect(after.inventory).toBe(before)
      expect(countOf(after.inventory, 'cobblestone')).toBe(maxStackCountForItem('cobblestone'))
      expect(countOf(after.inventory, 'stick')).toBe(maxStackCountForItem('stick'))
      expect(countOf(after.inventory, 'stone_pickaxe')).toBe(0)
    }),
  )

  it.effect('crafts an iron pickaxe atomically from iron ingots and sticks', () =>
    Effect.sync(() => {
      const before = stocked([
        ['iron_ingot', 3],
        ['stick', 2],
      ])
      const after = craftFromGrid(before, STARTER_RECIPES, gridOf('III', ' S ', ' S '))

      expect(after.result).toStrictEqual({
        _tag: 'Crafted',
        recipeId: 'mc-sim:iron-pickaxe',
        output: itemStack('iron_pickaxe', 1),
      })
      expect(countOf(after.inventory, 'iron_ingot')).toBe(0)
      expect(countOf(after.inventory, 'stick')).toBe(0)
      expect(countOf(after.inventory, 'iron_pickaxe')).toBe(1)
    }),
  )

  it.effect('an iron pickaxe craft short of materials leaves the inventory untouched', () =>
    Effect.sync(() => {
      const before = stocked([
        ['iron_ingot', 2],
        ['stick', 1],
      ])
      const after = craftFromGrid(before, STARTER_RECIPES, gridOf('III', ' S ', ' S '))

      expect(after.result).toStrictEqual({
        _tag: 'MissingIngredients',
        missing: [
          { item: 'iron_ingot', short: 1 },
          { item: 'stick', short: 1 },
        ],
      })
      expect(after.inventory).toBe(before)
      expect(countOf(after.inventory, 'iron_pickaxe')).toBe(0)
    }),
  )

  it.effect('an iron pickaxe craft with a full output inventory consumes nothing', () =>
    Effect.sync(() => {
      const before = stocked([
        ['dirt', (INVENTORY_SLOT_COUNT - 2) * maxStackCountForItem('dirt')],
        ['iron_ingot', maxStackCountForItem('iron_ingot')],
        ['stick', maxStackCountForItem('stick')],
      ])
      const after = craftFromGrid(before, STARTER_RECIPES, gridOf('III', ' S ', ' S '))

      expect(after.result).toStrictEqual({ _tag: 'NoRoom' })
      expect(after.inventory).toBe(before)
      expect(countOf(after.inventory, 'iron_ingot')).toBe(maxStackCountForItem('iron_ingot'))
      expect(countOf(after.inventory, 'stick')).toBe(maxStackCountForItem('stick'))
      expect(countOf(after.inventory, 'iron_pickaxe')).toBe(0)
    }),
  )

  it.effect('crafts a diamond pickaxe atomically from diamonds and sticks', () =>
    Effect.sync(() => {
      const before = stocked([
        ['diamond', 3],
        ['stick', 2],
      ])
      const after = craftFromGrid(before, STARTER_RECIPES, gridOf('MMM', ' S ', ' S '))

      expect(after.result).toStrictEqual({
        _tag: 'Crafted',
        recipeId: 'mc-sim:diamond-pickaxe',
        output: itemStack('diamond_pickaxe', 1),
      })
      expect(countOf(after.inventory, 'diamond')).toBe(0)
      expect(countOf(after.inventory, 'stick')).toBe(0)
      expect(countOf(after.inventory, 'diamond_pickaxe')).toBe(1)
    }),
  )

  it.effect('a diamond pickaxe craft short of materials leaves the inventory untouched', () =>
    Effect.sync(() => {
      const before = stocked([
        ['diamond', 2],
        ['stick', 1],
      ])
      const after = craftFromGrid(before, STARTER_RECIPES, gridOf('MMM', ' S ', ' S '))

      expect(after.result).toStrictEqual({
        _tag: 'MissingIngredients',
        missing: [
          { item: 'diamond', short: 1 },
          { item: 'stick', short: 1 },
        ],
      })
      expect(after.inventory).toBe(before)
      expect(countOf(after.inventory, 'diamond_pickaxe')).toBe(0)
    }),
  )

  it.effect('a diamond pickaxe craft with a full output inventory consumes nothing', () =>
    Effect.sync(() => {
      const before = stocked([
        ['dirt', (INVENTORY_SLOT_COUNT - 2) * maxStackCountForItem('dirt')],
        ['diamond', maxStackCountForItem('diamond')],
        ['stick', maxStackCountForItem('stick')],
      ])
      const after = craftFromGrid(before, STARTER_RECIPES, gridOf('MMM', ' S ', ' S '))

      expect(after.result).toStrictEqual({ _tag: 'NoRoom' })
      expect(after.inventory).toBe(before)
      expect(countOf(after.inventory, 'diamond')).toBe(maxStackCountForItem('diamond'))
      expect(countOf(after.inventory, 'stick')).toBe(maxStackCountForItem('stick'))
      expect(countOf(after.inventory, 'diamond_pickaxe')).toBe(0)
    }),
  )

  it.effect('crafts every sword tier from two materials and one stick', () =>
    Effect.sync(() => {
      for (const { recipeId, output, material, rows } of SWORD_CRAFTS) {
        const before = stocked([
          [material, 2],
          ['stick', 1],
        ])
        const after = craftFromGrid(before, STARTER_RECIPES, gridOf(...rows))

        expect(after.result).toStrictEqual({
          _tag: 'Crafted',
          recipeId,
          output: itemStack(output, 1),
        })
        expect(countOf(after.inventory, material)).toBe(0)
        expect(countOf(after.inventory, 'stick')).toBe(0)
        expect(countOf(after.inventory, output)).toBe(1)
      }
    }),
  )

  it.effect('crafts each iron armor piece atomically', () =>
    Effect.sync(() => {
      for (const { recipeId, output, ingots, rows } of IRON_ARMOR_CRAFTS) {
        const before = stocked([['iron_ingot', ingots]])
        const after = craftFromGrid(before, STARTER_RECIPES, gridOf(...rows))

        expect(after.result).toStrictEqual({
          _tag: 'Crafted',
          recipeId,
          output: itemStack(output, 1),
        })
        expect(countOf(after.inventory, 'iron_ingot')).toBe(0)
        expect(countOf(after.inventory, output)).toBe(1)
      }
    }),
  )

  it.effect('iron armor crafts short by one ingot leave the inventory untouched', () =>
    Effect.sync(() => {
      for (const { output, ingots, rows } of IRON_ARMOR_CRAFTS) {
        const before = stocked([['iron_ingot', ingots - 1]])
        const after = craftFromGrid(before, STARTER_RECIPES, gridOf(...rows))

        expect(after.result).toStrictEqual({
          _tag: 'MissingIngredients',
          missing: [{ item: 'iron_ingot', short: 1 }],
        })
        expect(after.inventory).toBe(before)
        expect(countOf(after.inventory, output)).toBe(0)
      }
    }),
  )

  it.effect('iron armor crafts with a full output inventory consume nothing', () =>
    Effect.sync(() => {
      for (const { output, rows } of IRON_ARMOR_CRAFTS) {
        const before = stocked([
          ['dirt', (INVENTORY_SLOT_COUNT - 1) * maxStackCountForItem('dirt')],
          ['iron_ingot', maxStackCountForItem('iron_ingot')],
        ])
        const after = craftFromGrid(before, STARTER_RECIPES, gridOf(...rows))

        expect(after.result).toStrictEqual({ _tag: 'NoRoom' })
        expect(after.inventory).toBe(before)
        expect(countOf(after.inventory, 'iron_ingot')).toBe(maxStackCountForItem('iron_ingot'))
        expect(countOf(after.inventory, output)).toBe(0)
      }
    }),
  )

  it.effect('charges one craft, not one per item in the grid cells', () =>
    Effect.sync(() => {
      const before = stocked([['oak_planks', 64]])
      const fat: CraftGrid = {
        width: RecipeGridDimension(1),
        height: RecipeGridDimension(2),
        cells: [itemStack('oak_planks', 32), itemStack('oak_planks', 32)],
      }
      const after = craftFromGrid(before, STARTER_RECIPES, fat)

      expect(countOf(after.inventory, 'oak_planks')).toBe(62)
      expect(countOf(after.inventory, 'stick')).toBe(4)
    }),
  )

  it.effect('REGRESSION: a craft short of an ingredient leaves the inventory untouched', () =>
    Effect.sync(() => {
      const before = stocked([['oak_planks', 1]])
      const after = craftFromGrid(before, STARTER_RECIPES, STICK_GRID)

      expect(after.result).toStrictEqual({
        _tag: 'MissingIngredients',
        missing: [{ item: 'oak_planks', short: 1 }],
      })
      // Identity, not equality: there is no path that rebuilds the inventory.
      expect(after.inventory).toBe(before)
      expect(countOf(after.inventory, 'stick')).toBe(0)
    }),
  )

  it.effect('REGRESSION: a craft with nowhere to put the result leaves the inventory untouched', () =>
    Effect.sync(() => {
      // 35 slots of dirt plus one FULL stack of planks. Spending two planks does
      // not free the slot, and four sticks have nowhere to go. Consuming here
      // and failing to produce would delete two planks.
      const before = stocked([
        ['dirt', (INVENTORY_SLOT_COUNT - 1) * maxStackCountForItem('dirt')],
        ['oak_planks', maxStackCountForItem('oak_planks')],
      ])
      const after = craftFromGrid(before, STARTER_RECIPES, STICK_GRID)

      expect(after.result).toStrictEqual({ _tag: 'NoRoom' })
      expect(after.inventory).toBe(before)
      expect(countOf(after.inventory, 'oak_planks')).toBe(maxStackCountForItem('oak_planks'))
      expect(countOf(after.inventory, 'stick')).toBe(0)
    }),
  )

  it.effect('removes the ingredients BEFORE offering the result, so the last craft still fits', () =>
    Effect.sync(() => {
      // The same 36 full slots, except the planks slot holds exactly the two the
      // craft spends. Checking for room first would refuse this — which is
      // precisely when a player crafts: to make room.
      const before = stocked([
        ['dirt', (INVENTORY_SLOT_COUNT - 1) * maxStackCountForItem('dirt')],
        ['oak_planks', 2],
      ])
      const after = craftFromGrid(before, STARTER_RECIPES, STICK_GRID)

      expect(after.result._tag).toBe('Crafted')
      expect(countOf(after.inventory, 'stick')).toBe(4)
      expect(countOf(after.inventory, 'oak_planks')).toBe(0)
    }),
  )

  it.effect('a grid that makes nothing leaves the inventory untouched', () =>
    Effect.sync(() => {
      const before = stocked([['oak_planks', 10]])
      const after = craftFromGrid(before, STARTER_RECIPES, gridOf('PPP', 'P P'))

      expect(after.result).toStrictEqual({ _tag: 'NoMatch' })
      expect(after.inventory).toBe(before)
    }),
  )

  it.effect('reports every missing ingredient, not just the first', () =>
    Effect.sync(() => {
      const after = craftFromGrid(emptyInventory(), STARTER_RECIPES, gridOf('PPP', ' S ', ' S '))

      expect(after.result).toStrictEqual({
        _tag: 'MissingIngredients',
        missing: [
          { item: 'oak_planks', short: 3 },
          { item: 'stick', short: 2 },
        ],
      })
    }),
  )

  it.effect('the ambiguity rule reaches the inventory: the shaped output is the one produced', () =>
    Effect.sync(() => {
      const before = stocked([['oak_planks', 4]])

      // Column -> shaped mc-sim:stick -> 4 sticks for 2 planks.
      const column = craftFromGrid(before, AMBIGUOUS_RECIPES, gridOf('P', 'P'))
      expect(countOf(column.inventory, 'stick')).toBe(4)

      // Diagonal layout -> the shapeless fallback -> 2 sticks for the same 2 planks.
      const row = craftFromGrid(before, AMBIGUOUS_RECIPES, gridOf('P ', ' P'))
      expect(countOf(row.inventory, 'stick')).toBe(2)
    }),
  )
})

describe('InventoryService.craft', () => {
  it.effect('crafts through the service and reports what it made', () =>
    Effect.gen(function* () {
      const service = yield* makeInventoryService()
      yield* service.add('oak_log', 1)

      expect(yield* service.craft(gridOf('L'))).toMatchObject({
        _tag: 'Crafted',
        recipeId: 'minecraft:oak-planks',
        output: { item: 'oak_planks', count: 4 },
      })
      expect(yield* service.countOf('oak_log')).toBe(0)
      expect(yield* service.countOf('oak_planks')).toBe(4)
    }),
  )

  it.effect('previewCraft answers the same question without changing anything', () =>
    Effect.gen(function* () {
      const service = yield* makeInventoryService()
      const before = yield* service.snapshot

      const match = yield* service.previewCraft(STICK_GRID)
      expect(match._tag === 'Match' ? match.recipe.id : 'NoMatch').toBe('minecraft:stick')

      // Preview says what the grid MAKES; it does not say the player can afford
      // it, and the empty inventory below is the proof that it must not.
      expect(yield* service.snapshot).toStrictEqual(before)
      expect((yield* service.craft(STICK_GRID))._tag).toBe('MissingIngredients')
    }),
  )

  it.effect('uses the supplied station for preview and crafting', () =>
    Effect.gen(function* () {
      const service = yield* makeInventoryService(stocked([['oak_planks', 5], ['stick', 2]]))
      const grid = gridOf('PPP', ' S ', ' S ')
      const context = { station: RecipeStationTag('crafting_table') }
      const before = yield* service.snapshot

      expect(yield* service.previewCraft(grid)).toStrictEqual({ _tag: 'NoMatch' })
      expect(yield* service.craft(grid)).toStrictEqual({ _tag: 'NoMatch' })
      expect(yield* service.snapshot).toStrictEqual(before)

      const preview = yield* service.previewCraft(grid, context)
      expect(preview).toMatchObject({ _tag: 'Match', output: { item: 'wooden_pickaxe', count: 1 } })
      expect(yield* service.snapshot).toStrictEqual(before)
      const crafted = yield* service.craft(grid, context)
      expect(crafted).toMatchObject({ _tag: 'Crafted', output: { item: 'wooden_pickaxe', count: 1 } })
      if (preview._tag === 'Match' && crafted._tag === 'Crafted') {
        expect(crafted.recipeId).toBe(preview.recipe.id)
        expect(crafted.output).toStrictEqual(preview.output)
      }
      expect(yield* service.countOf('oak_planks')).toBe(2)
      expect(yield* service.countOf('stick')).toBe(0)
      expect(yield* service.countOf('wooden_pickaxe')).toBe(1)

      expect((yield* service.previewCraft(STICK_GRID))._tag).toBe('Match')
      expect((yield* service.craft(STICK_GRID))._tag).toBe('Crafted')
      expect(yield* service.countOf('stick')).toBe(4)
    }),
  )

  it.effect('REGRESSION: concurrent crafts cannot overdraw — Ref.modify, not get-then-set', () =>
    Effect.gen(function* () {
      // 20 planks is exactly 10 sticks' worth. A get-then-set craft lets fibers
      // read the same stock and each conclude it can afford one, which mints
      // sticks out of nothing. This is DN-07 with a two-sided payload.
      const service = yield* makeInventoryService()
      yield* service.add('oak_planks', 20)

      const fibers = yield* Effect.forEach(
        Array.from({ length: 50 }, (_unused, index) => index),
        () => Effect.forkDetach(service.craft(STICK_GRID)),
        { concurrency: 'unbounded' },
      )
      const results = yield* Effect.forEach(fibers, Fiber.join)

      expect(results.filter((result) => result._tag === 'Crafted')).toHaveLength(10)
      expect(results.filter((result) => result._tag === 'MissingIngredients')).toHaveLength(40)
      expect(yield* service.countOf('oak_planks')).toBe(0)
      expect(yield* service.countOf('stick')).toBe(40)
    }),
  )

  it.effect('the recipe table is world-scoped, so two worlds can know different recipes', () =>
    Effect.gen(function* () {
      // NOTE WHAT A MOD CAN AND CANNOT DO, now that `ItemType` is closed.
      // `RecipeId` is still a string, so the world below knows a recipe the
      // vanilla table has never heard of. Its OUTPUT, though, has to be an item
      // that already exists: `itemStack('mud', 1)` — which is what this test
      // used to say — no longer compiles, and adding `mud` is a kernel release,
      // not a mod's decision. See `domain/recipe.ts` on `RecipeId`.
      const modded = [
        ...STARTER_RECIPES,
        shapelessRecipe('test:dirt-to-gravel', ['dirt'], itemStack('gravel', 1)),
      ]
      const vanilla = yield* makeInventoryService()
      const world = yield* makeInventoryService(stocked([['dirt', 1]]), modded)

      expect(yield* vanilla.recipes).toBe(VANILLA_CRAFTING_RECIPES)
      expect(yield* vanilla.previewCraft(gridOf('D'))).toStrictEqual({ _tag: 'NoMatch' })

      expect((yield* world.craft(gridOf('D')))._tag).toBe('Crafted')
      expect(yield* world.countOf('gravel')).toBe(1)
    }),
  )
})
