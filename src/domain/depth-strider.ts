import { Brand, Result } from 'effect'
import { MovementFactor } from '@nerima-games/mc-physics'

/** Key of the `enchantments` item component (1.21.5+ format: namespaced id to level). */
export const DEPTH_STRIDER_ENCHANTMENT_ID = 'minecraft:depth_strider'

/**
 * Java Edition 26.x, `Enchantments`: depth_strider adds
 * `LevelBasedValue.perLevel(0.33333334F)` to the `water_movement_efficiency` attribute
 * (`ADD_VALUE`), a `RangedAttribute(default 0.0, min 0.0, max 1.0)`. So level 3 reaches 1.0
 * and a level above 3 is clamped to it.
 */
const EFFICIENCY_PER_LEVEL = 0.33333334
const MAX_WATER_MOVEMENT_EFFICIENCY = 1

/**
 * How far the item's depth_strider level moves water movement toward ground movement,
 * from 0 (no enchantment, no item, or another enchantment) to 1.
 */
export const waterMovementEfficiency = (
  item: { readonly components?: unknown } | null,
): Result.Result<MovementFactor, Brand.BrandError> => {
  const components = item?.components
  const enchantments = typeof components === 'object' && components !== null && 'enchantments' in components
    ? components.enchantments
    : undefined
  const level = typeof enchantments === 'object' && enchantments !== null && DEPTH_STRIDER_ENCHANTMENT_ID in enchantments
    ? enchantments[DEPTH_STRIDER_ENCHANTMENT_ID]
    : 0
  return MovementFactor.result(
    typeof level === 'number' && Number.isFinite(level) ? Math.min(MAX_WATER_MOVEMENT_EFFICIENCY, level * EFFICIENCY_PER_LEVEL) : Number.NaN,
  )
}
