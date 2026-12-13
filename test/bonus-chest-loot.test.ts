import { describe, expect, it } from '@effect/vitest'
import { Result } from 'effect'
import { maxStackCountForStack } from '@nerima-games/mc-kernel'
import { bonusChestStructureId, rollBonusChestSlots } from '../src/domain/bonus-chest-loot.js'
import { CHEST_CONTAINER_CAPACITY, type ContainerSlot } from '../src/domain/container-storage.js'
import { isDamageableItemType, isValidDurabilityForItem } from '../src/domain/equipment.js'

const idFor = (seed: number, x = 8, z = -5) => `bonus-chest:${String(seed)}:${String(x)}:${String(z)}`

const roll = (structureId: string): ReadonlyArray<ContainerSlot> => {
  const id = bonusChestStructureId(structureId)
  if (Result.isFailure(id)) throw new Error(`invalid structure id ${structureId}`)
  return rollBonusChestSlots(id.success)
}

const stacks = (slots: ReadonlyArray<ContainerSlot>) => slots.filter((slot) => slot !== null)

/** docs/ux/70-scope-decisions.md Q4, written out so the table under test is not its own oracle. */
const SPEC_RANGES: Readonly<Record<string, readonly [number, number]>> = {
  wooden_axe: [1, 1], wooden_pickaxe: [1, 1], stone_axe: [1, 1], stone_pickaxe: [1, 1],
  oak_log: [3, 10], oak_planks: [1, 12], stick: [1, 12], apple: [1, 5], bread: [1, 3], cod: [1, 2],
}

describe('bonus chest loot', () => {
  it('fills a 27 slot chest with one stack per listed item, each inside its range', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const slots = roll(idFor(seed))
      expect(slots).toHaveLength(CHEST_CONTAINER_CAPACITY)
      const filled = stacks(slots)
      expect(filled.map((slot) => slot.item).sort()).toStrictEqual(Object.keys(SPEC_RANGES).sort())
      for (const [item, [min, max]] of Object.entries(SPEC_RANGES)) {
        const slot = filled.find((candidate) => candidate.item === item)!
        expect(slot.count).toBeGreaterThanOrEqual(min)
        expect(slot.count).toBeLessThanOrEqual(max)
        expect(slot.count).toBeLessThanOrEqual(maxStackCountForStack(slot))
        expect(isDamageableItemType(slot.item) ? isValidDurabilityForItem(slot.item, slot.durability) : slot.durability === null).toBe(true)
      }
    }
  })

  it('reaches both ends of every count range', () => {
    const seen = new Map<string, Set<number>>()
    for (let seed = 1; seed <= 2000; seed += 1) {
      for (const slot of stacks(roll(idFor(seed)))) {
        seen.set(slot.item, (seen.get(slot.item) ?? new Set()).add(slot.count))
      }
    }
    for (const [item, [min, max]] of Object.entries(SPEC_RANGES)) {
      expect(seen.get(item)!.has(min)).toBe(true)
      expect(seen.get(item)!.has(max)).toBe(true)
    }
  })

  it('is deterministic for a structure id and pins the fixed roll', () => {
    expect(roll(idFor(20261213))).toStrictEqual(roll(idFor(20261213)))
    const summary = roll(idFor(20261213)).map((slot) => slot === null ? '-' : `${slot.item}x${String(slot.count)}`)
    expect(summary).toMatchInlineSnapshot(`
      [
        "-",
        "wooden_pickaxex1",
        "stone_axex1",
        "applex1",
        "oak_planksx5",
        "-",
        "-",
        "-",
        "oak_logx10",
        "-",
        "-",
        "-",
        "-",
        "-",
        "stone_pickaxex1",
        "-",
        "-",
        "-",
        "-",
        "-",
        "-",
        "codx1",
        "-",
        "stickx9",
        "-",
        "wooden_axex1",
        "breadx2",
      ]
    `)
  })

  it('rolls differently for another seed or another spawn column', () => {
    const base = JSON.stringify(roll(idFor(1)))
    const bySeed = new Set(Array.from({ length: 50 }, (_, index) => JSON.stringify(roll(idFor(index + 1)))))
    const byColumn = new Set(Array.from({ length: 50 }, (_, index) => JSON.stringify(roll(idFor(1, index, 0)))))
    expect(bySeed.size).toBeGreaterThan(40)
    expect(byColumn.size).toBeGreaterThan(40)
    expect(JSON.stringify(roll(idFor(2)))).not.toBe(base)
    expect(JSON.stringify(roll(idFor(1, 9, -5)))).not.toBe(base)
  })

  it('scatters the stacks over the slots', () => {
    const used = new Set<number>()
    for (let seed = 1; seed <= 200; seed += 1) {
      roll(idFor(seed)).forEach((slot, index) => { if (slot !== null) used.add(index) })
    }
    expect(used.size).toBe(CHEST_CONTAINER_CAPACITY)
  })

  it.each(['', 'village:1:0:0', 'bonus-chest:1:0', 'bonus-chest:a:0:0', 'bonus-chest:1:0:0:0', 'xbonus-chest:1:0:0', 'bonus-chest:1:0:0\n'])(
    'rejects the structure id %j',
    (structureId) => {
      expect(Result.isFailure(bonusChestStructureId(structureId))).toBe(true)
    },
  )
})
