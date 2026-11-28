/**
 * Water movement efficiency from a depth_strider level.
 *
 * Source for the numbers: Java Edition 26.x `Enchantments` registers depth_strider with
 * `LevelBasedValue.perLevel(0.33333334F)` added to `water_movement_efficiency`, which is a
 * `RangedAttribute(0.0, 0.0, 1.0)` (`Attributes`). Level 3 is therefore 1.0 and anything
 * above is clamped.
 */
import { describe, expect, it } from '@effect/vitest'
import { enchantmentsComponent } from '@nerima-games/mc-kernel/domain/item-enchantments'
import { Result } from 'effect'
import { DEPTH_STRIDER_ENCHANTMENT_ID, waterMovementEfficiency } from '../src/domain/depth-strider'
import type { EquipmentItem } from '../src/domain/equipment'
import { itemStack } from '../src/domain/inventory'

const boots = (levels?: Readonly<Record<string, number>>): EquipmentItem => {
  const plain = Result.getOrThrow(itemStack('iron_boots', 1))
  if (levels === undefined) return { ...plain, durability: null }
  const enchantments = Result.getOrThrow(enchantmentsComponent(levels))
  const enchanted = Result.getOrThrow(itemStack('iron_boots', 1, { components: { ...plain.components, enchantments } }))
  return { ...enchanted, durability: null }
}

const efficiencyOf = (item: EquipmentItem | null): number =>
  Number(Result.getOrThrow(waterMovementEfficiency(item)))

describe('waterMovementEfficiency', () => {
  it('is 0 without boots, without enchantments, and with other enchantments only', () => {
    expect(efficiencyOf(null)).toBe(0)
    expect(efficiencyOf(boots())).toBe(0)
    expect(efficiencyOf(boots({ 'minecraft:protection': 3 }))).toBe(0)
  })

  it('grows by a third per level up to 1 at level 3', () => {
    for (const level of [1, 2, 3]) {
      expect(efficiencyOf(boots({ [DEPTH_STRIDER_ENCHANTMENT_ID]: level }))).toBeCloseTo(Math.min(1, level / 3), 6)
    }
  })

  it('clamps levels above the maximum of 3 to 1', () => {
    for (const level of [4, 10, 255]) {
      expect(efficiencyOf(boots({ [DEPTH_STRIDER_ENCHANTMENT_ID]: level }))).toBe(1)
    }
  })
})
