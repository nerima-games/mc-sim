import type { BonusChestStructureId } from './bonus-chest-loot.js'
import type { StructureLootSeed } from './structure-loot.js'

const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193

const hashSeed = (seed: string): number => {
  let hash = FNV_OFFSET
  for (let index = 0; index < seed.length; index += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(index), FNV_PRIME) >>> 0
  }
  return hash
}

/** Returns the next value, uniform in [0, 1). */
export type LootRandom = () => number

/** mulberry32 seeded by the FNV-1a hash of `seed`: a small deterministic generator, uniform in [0, 1). */
export const makeLootRandom = (seed: BonusChestStructureId | StructureLootSeed): LootRandom => {
  let state = hashSeed(seed)
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
