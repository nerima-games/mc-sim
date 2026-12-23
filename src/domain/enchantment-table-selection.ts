import { Result } from 'effect'
import type { AnvilEnchantment } from './anvil.js'
import { anvilEnchantmentIdFromValidated } from './anvil-primitives.js'
import { SUPPORTED_VANILLA_ENCHANTMENT_IDS, type SupportedVanillaEnchantmentId } from './enchantment-data.js'
import {
  enchantmentTableRuleFor,
  type EnchantmentTableCost,
  type EnchantmentTableRuleId,
} from './enchantment-table-data.js'
import type { EnchantmentTableError, EnchantmentTableFailure, EnchantmentTableRandom } from './enchantment-table.js'
import { enchantmentsConflict } from './enchantment.js'

export type WeightedCandidate = Readonly<{ readonly weight: number }>

export const assertRandomInteger = (
  random: EnchantmentTableRandom,
  bound: number,
): Result.Result<number, EnchantmentTableFailure> => {
  const value = random.nextInt(bound)
  return Number.isSafeInteger(value) && value >= 0 && value < bound
    ? Result.succeed(value)
    : Result.fail({
        _tag: 'EnchantmentTableFailure',
        reason: 'invalid-random-integer',
        value,
        message: `Random integer is outside [0, ${bound})`,
      })
}

export const weightedCandidate = <A extends WeightedCandidate>(
  candidates: ReadonlyArray<A>,
  random: EnchantmentTableRandom,
): Result.Result<A, EnchantmentTableFailure> => {
  const totalWeight = candidates.reduce((total, candidate) => total + candidate.weight, 0)
  const selectedWeight = assertRandomInteger(random, totalWeight)
  if (Result.isFailure(selectedWeight)) return Result.fail(selectedWeight.failure)

  let remainingWeight = selectedWeight.success
  for (const candidate of candidates) {
    if (remainingWeight < candidate.weight) return Result.succeed(candidate)
    remainingWeight -= candidate.weight
  }
  return Result.fail({
    _tag: 'EnchantmentTableFailure',
    reason: 'empty-candidate-set',
    value: candidates,
    message: 'Weighted selection did not match a candidate',
  })
}

type Candidate = Readonly<{
  readonly id: EnchantmentTableRuleId
  readonly level: number
  readonly weight: number
}>

export const costAtLevelUnchecked = (cost: EnchantmentTableCost, level: number): number =>
  cost.base + cost.perLevelAboveFirst * (level - 1)

const assertRandomFloat = (random: EnchantmentTableRandom): Result.Result<number, EnchantmentTableFailure> => {
  const value = random.nextFloat()
  return Number.isFinite(value) && value >= 0 && value < 1
    ? Result.succeed(value)
    : Result.fail({
      _tag: 'EnchantmentTableFailure',
      reason: 'invalid-random-float',
      value,
      message: 'Random float must be finite and in [0, 1)',
    })
}

/** The level selection runs at: the base level raised by enchantability, then varied by up to 15 percent. */
export const modifiedEnchantmentLevel = (
  levelCost: number,
  enchantability: number,
  random: EnchantmentTableRandom,
): Result.Result<number, EnchantmentTableFailure> => {
  const firstBonus = assertRandomInteger(random, Math.floor(enchantability / 4) + 1)
  if (Result.isFailure(firstBonus)) return Result.fail(firstBonus.failure)
  const secondBonus = assertRandomInteger(random, Math.floor(enchantability / 4) + 1)
  if (Result.isFailure(secondBonus)) return Result.fail(secondBonus.failure)
  const firstFloat = assertRandomFloat(random)
  if (Result.isFailure(firstFloat)) return Result.fail(firstFloat.failure)
  const secondFloat = assertRandomFloat(random)
  if (Result.isFailure(secondFloat)) return Result.fail(secondFloat.failure)

  const bonus = 1 + firstBonus.success + secondBonus.success
  const variation = (firstFloat.success + secondFloat.success - 1) * 0.15
  return Result.succeed(Math.max(1, Math.round(levelCost + levelCost * variation + bonus)))
}

/** For each eligible enchantment, its highest level whose cost range holds `power`. */
export const candidatesAtPower = (
  power: number,
  isEligible: (id: SupportedVanillaEnchantmentId) => boolean,
): ReadonlyArray<Candidate> => {
  const candidates: Candidate[] = []

  for (const id of SUPPORTED_VANILLA_ENCHANTMENT_IDS) {
    if (!isEligible(id)) continue
    const rule = enchantmentTableRuleFor(id)

    for (let level = rule.maxLevel; level >= 1; level -= 1) {
      const minCost = costAtLevelUnchecked(rule.minCost, level)
      const maxCost = costAtLevelUnchecked(rule.maxCost, level)
      if (power < minCost || power > maxCost) continue
      candidates.push({ id, level, weight: rule.weight })
      break
    }
  }

  return candidates
}

export const selectEnchantments = (
  candidates: ReadonlyArray<Candidate>,
  power: number,
  random: EnchantmentTableRandom,
): Result.Result<ReadonlyArray<AnvilEnchantment>, EnchantmentTableError> => {
  if (candidates.length === 0) return Result.succeed([])

  const remaining = [...candidates]
  const selected: AnvilEnchantment[] = []
  let currentPower = power

  while (remaining.length > 0) {
    const selectedCandidate = weightedCandidate(remaining, random)
    if (Result.isFailure(selectedCandidate)) return Result.fail(selectedCandidate.failure)

    const candidate = selectedCandidate.success
    selected.push({ id: anvilEnchantmentIdFromValidated(candidate.id), level: candidate.level })

    const nextRemaining = remaining.filter(
      (entry) => entry.id !== candidate.id && !enchantmentsConflict(entry.id, candidate.id),
    )
    if (nextRemaining.length === 0) break

    const continuation = assertRandomInteger(random, 50)
    if (Result.isFailure(continuation)) return Result.fail(continuation.failure)
    if (continuation.success > currentPower) break

    remaining.splice(0, remaining.length, ...nextRemaining)
    currentPower = Math.floor(currentPower / 2)
  }

  return Result.succeed(selected)
}
