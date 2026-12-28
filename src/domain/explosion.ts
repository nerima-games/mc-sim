import { EntityIdSchema, PositionAxis, position, resolvedBlockOfId, type BlockId, type BlockRegistryResolutionFailure, type Position } from '@nerima-games/mc-kernel'
import { Brand, Result, Schema } from 'effect'
import { isEntityId, type EntityId } from './entity-types.js'

export type ExplosionBlockPosition = {
  readonly x: number
  readonly y: number
  readonly z: number
}

export type ExplosionBlock =
  | { readonly kind: 'air' }
  | { readonly kind: 'block'; readonly resistance: number; readonly destructible: boolean }

/** `undefined` means that the cell is not loaded and must not be crossed or changed. */
export type ExplosionBlockReader = (position: ExplosionBlockPosition) => ExplosionBlock | undefined

export type ExplosionEntity = {
  readonly id: EntityId
  readonly feetPosition: Position
}

export type ExplosionEntityEffect = {
  readonly id: EntityId
  readonly damage: number
  readonly knockback: Position
  readonly exposure: number
}

export type ExplosionLimits = {
  readonly maxVisitedBlocks: number
  readonly maxRaySteps: number
  readonly maxAffectedEntities: number
}

export const DEFAULT_EXPLOSION_LIMITS: ExplosionLimits = {
  maxVisitedBlocks: 16_384,
  maxRaySteps: 128,
  maxAffectedEntities: 1_024,
}

export type ExplosionRequest = {
  readonly center: Position
  readonly radius: number
  readonly seed: number
  readonly blocks: ExplosionBlockReader
  readonly entities: ReadonlyArray<ExplosionEntity>
  readonly limits?: Partial<ExplosionLimits>
}

export type ExplosionValidationFailure = Readonly<{
  readonly _tag: 'ExplosionValidationFailure'
  readonly path: string
  readonly reason: string
}>

export const MAX_EXPLOSION_RADIUS = 64

export type ExplosionPlan = {
  readonly center: Position
  readonly radius: number
  readonly seed: number
  readonly destroyedBlocks: ReadonlyArray<ExplosionBlockPosition>
  readonly entityEffects: ReadonlyArray<ExplosionEntityEffect>
  readonly visitedBlocks: number
  readonly limits: ExplosionLimits
  readonly truncated: boolean
}

const PositionSchema: Schema.Schema<Position> = Schema.Struct({
  x: Schema.Finite.pipe(Schema.brand('PositionAxis')),
  y: Schema.Finite.pipe(Schema.brand('PositionAxis')),
  z: Schema.Finite.pipe(Schema.brand('PositionAxis')),
})
const SafeIntegerSchema = Schema.Int.check(Schema.makeFilter((value) => Number.isSafeInteger(value)))
const NonNegativeSafeIntegerSchema = Schema.Int.check(
  Schema.makeFilter((value) => Number.isSafeInteger(value) && value >= 0),
)
export const ExplosionBlockPositionSchema: Schema.Schema<ExplosionBlockPosition> = Schema.Struct({
  x: SafeIntegerSchema,
  y: SafeIntegerSchema,
  z: SafeIntegerSchema,
})
export const ExplosionLimitsSchema: Schema.Schema<ExplosionLimits> = Schema.Struct({
  maxVisitedBlocks: NonNegativeSafeIntegerSchema,
  maxRaySteps: NonNegativeSafeIntegerSchema,
  maxAffectedEntities: NonNegativeSafeIntegerSchema,
})
const NonNegativeFiniteSchema = Schema.Finite.check(Schema.makeFilter((value) => value >= 0))
const ExplosionEntityEffectSchema: Schema.Schema<ExplosionEntityEffect> = Schema.Struct({
  id: EntityIdSchema,
  damage: NonNegativeFiniteSchema,
  knockback: PositionSchema,
  exposure: Schema.Finite.check(Schema.makeFilter((value) => value >= 0 && value <= 1)),
})
export const ExplosionValidationFailureSchema: Schema.Schema<ExplosionValidationFailure> =
  Schema.TaggedStruct('ExplosionValidationFailure', { path: Schema.String, reason: Schema.String })
export const ExplosionPlanSchema: Schema.Schema<ExplosionPlan> = Schema.Struct({
  center: PositionSchema,
  radius: Schema.Finite.check(Schema.makeFilter((value) => value >= 0 && value <= MAX_EXPLOSION_RADIUS)),
  seed: Schema.Finite.check(Schema.makeFilter((value) => Math.abs(value) <= Number.MAX_SAFE_INTEGER)),
  destroyedBlocks: Schema.Array(ExplosionBlockPositionSchema),
  entityEffects: Schema.Array(ExplosionEntityEffectSchema),
  visitedBlocks: NonNegativeSafeIntegerSchema,
  limits: ExplosionLimitsSchema,
  truncated: Schema.Boolean,
})

export type ExplosionMutation = Pick<ExplosionPlan, 'destroyedBlocks' | 'entityEffects'>

/**
 * A host implements this as one world transaction. The API deliberately has no
 * per-block callback: either the complete mutation commits, or none of it does.
 */
export type ExplosionCommit = (mutation: ExplosionMutation) => void

const validationFailure = (path: string, reason: string): ExplosionValidationFailure => ({
  _tag: 'ExplosionValidationFailure',
  path,
  reason,
})

export const explosionBlockOf = (
  blockId: BlockId,
  options: { readonly blueSkull: boolean },
): Result.Result<ExplosionBlock, BlockRegistryResolutionFailure | ExplosionValidationFailure> =>
  Result.flatMap(resolvedBlockOfId(blockId), (resolved) => {
    if (resolved === undefined) return Result.fail(validationFailure('blockId', 'unknown block id'))
    if (resolved.type === 'air') return Result.succeed<ExplosionBlock>({ kind: 'air' })
    const immune = resolved.type === 'bedrock' || resolved.type === 'end_portal' ||
      resolved.type === 'end_portal_frame' || resolved.type === 'end_portal_frame_filled' ||
      resolved.type === 'end_gateway'
    const resistance = resolved.properties.blastResistance
    return Result.succeed<ExplosionBlock>({
      kind: 'block',
      resistance: options.blueSkull && !immune ? Math.min(0.8, resistance) : resistance,
      destructible: !immune,
    })
  })

export type ExplosionPower = number & Brand.Brand<'ExplosionPower'>
export const ExplosionPower: Brand.Constructor<ExplosionPower> = Brand.nominal<ExplosionPower>()
export type ExplosionBlockReach = number & Brand.Brand<'ExplosionBlockReach'>
export const ExplosionBlockReach: Brand.Constructor<ExplosionBlockReach> = Brand.nominal<ExplosionBlockReach>()

export const explosionBlockReach = (power: ExplosionPower): ExplosionBlockReach =>
  ExplosionBlockReach(0.3 * (Math.ceil(1.3 * power / 0.22500001) - 1))

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const keyOf = ({ x, y, z }: ExplosionBlockPosition): string => `${x},${y},${z}`

const checkedBlockReader = (reader: ExplosionBlockReader, maxVisitedBlocks: number) => {
  let failure: ExplosionValidationFailure | undefined
  let truncated = false
  const cache = new Map<string, ExplosionBlock | undefined>()
  const read: ExplosionBlockReader = (blockPosition) => {
    const key = keyOf(blockPosition)
    if (cache.has(key)) return cache.get(key)
    if (cache.size >= maxVisitedBlocks) {
      truncated = true
      return undefined
    }
    cache.set(key, undefined)
    const attemptedRead = Result.try({
      try: (): unknown => reader(blockPosition),
      catch: () => {
        failure ??= validationFailure(`blocks[${keyOf(blockPosition)}]`, 'block reader threw')
        return undefined
      },
    })
    if (Result.isFailure(attemptedRead)) return undefined
    const value = attemptedRead.success
    if (value === undefined) {
      cache.set(key, undefined)
      return undefined
    }
    if (!isRecord(value)) {
      failure ??= validationFailure(`blocks[${keyOf(blockPosition)}]`, 'expected a block snapshot')
      return undefined
    }
    if (value['kind'] === 'air') {
      const air: ExplosionBlock = { kind: 'air' }
      cache.set(key, air)
      return air
    }
    if (value['kind'] !== 'block') {
      failure ??= validationFailure(`blocks[${key}]`, 'expected air or block')
      return undefined
    }
    const resistance = value['resistance']
    const destructible = value['destructible']
    if (
      typeof resistance !== 'number' || !Number.isFinite(resistance) ||
      resistance < 0 || resistance > Number.MAX_SAFE_INTEGER
    ) {
      failure ??= validationFailure(
        `blocks[${keyOf(blockPosition)}].resistance`,
        'must be finite, non-negative and within the safe numeric range',
      )
      return undefined
    }
    if (typeof destructible !== 'boolean') {
      failure ??= validationFailure(`blocks[${keyOf(blockPosition)}].destructible`, 'must be a boolean')
      return undefined
    }
    const block: ExplosionBlock = { kind: 'block', resistance, destructible }
    cache.set(key, block)
    return block
  }
  return { read, failure: () => failure, visitedBlocks: () => cache.size, truncated: () => truncated }
}

const normaliseLimit = (
  value: unknown,
  path: string,
  fallback: number,
): Result.Result<number, ExplosionValidationFailure> => {
  if (value === undefined) return Result.succeed(fallback)
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    return Result.fail(validationFailure(path, 'must be a non-negative safe integer'))
  }
  return Result.succeed(value)
}

const normaliseLimits = (
  limits: unknown,
): Result.Result<ExplosionLimits, ExplosionValidationFailure> => {
  if (limits === undefined) return Result.succeed({ ...DEFAULT_EXPLOSION_LIMITS })
  if (!isRecord(limits)) return Result.fail(validationFailure('limits', 'expected an object'))
  return Result.map(Result.all([
    normaliseLimit(limits['maxVisitedBlocks'], 'limits.maxVisitedBlocks', DEFAULT_EXPLOSION_LIMITS.maxVisitedBlocks),
    normaliseLimit(limits['maxRaySteps'], 'limits.maxRaySteps', DEFAULT_EXPLOSION_LIMITS.maxRaySteps),
    normaliseLimit(
      limits['maxAffectedEntities'],
      'limits.maxAffectedEntities',
      DEFAULT_EXPLOSION_LIMITS.maxAffectedEntities,
    ),
  ]), ([maxVisitedBlocks, maxRaySteps, maxAffectedEntities]) => ({
    maxVisitedBlocks,
    maxRaySteps,
    maxAffectedEntities,
  }))
}

export const validateExplosionRequest = (
  request: ExplosionRequest,
): Result.Result<void, ExplosionValidationFailure> => {
  if (!isRecord(request)) return Result.fail(validationFailure('request', 'expected an object'))
  if (!Number.isFinite(request.radius) || request.radius < 0 || request.radius > MAX_EXPLOSION_RADIUS) {
    return Result.fail(validationFailure('radius', `must be finite and between 0 and ${MAX_EXPLOSION_RADIUS}`))
  }
  if (!Number.isFinite(request.seed) || Math.abs(request.seed) > Number.MAX_SAFE_INTEGER) {
    return Result.fail(validationFailure('seed', 'must be finite and within the safe numeric range'))
  }
  if (!isRecord(request.center)) return Result.fail(validationFailure('center', 'expected a position'))
  const coordinates = [
    ['center.x', request.center.x],
    ['center.y', request.center.y],
    ['center.z', request.center.z],
  ] as const
  for (const [path, value] of coordinates) {
    if (!Number.isFinite(value)) return Result.fail(validationFailure(path, 'must be finite'))
    if (Math.abs(value) + explosionBlockReach(ExplosionPower(request.radius)) + 1 > Number.MAX_SAFE_INTEGER) {
      return Result.fail(validationFailure(path, 'must remain within safe block coordinates'))
    }
  }
  if (typeof request.blocks !== 'function') return Result.fail(validationFailure('blocks', 'expected a block reader'))
  if (!Array.isArray(request.entities)) return Result.fail(validationFailure('entities', 'expected an array'))
  for (let index = 0; index < request.entities.length; index += 1) {
    const entity: unknown = request.entities[index]
    if (!isRecord(entity) || !isEntityId(entity['id'])) {
      return Result.fail(validationFailure(`entities[${index}]`, 'expected an entity with an id'))
    }
    const feetPosition = entity['feetPosition']
    if (!isRecord(feetPosition)) {
      return Result.fail(validationFailure(`entities[${index}].feetPosition`, 'expected a position'))
    }
    for (const axis of ['x', 'y', 'z'] as const) {
      const value = feetPosition[axis]
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return Result.fail(validationFailure(`entities[${index}].feetPosition.${axis}`, 'must be finite'))
      }
    }
  }
  return Result.map(normaliseLimits(request.limits), () => undefined)
}

const HASH_SEED_FACTOR = 19.19
const HASH_X_FACTOR = 12.9898
const HASH_Y_FACTOR = 78.233
const HASH_Z_FACTOR = 37.719
const HASH_SCALE = 43_758.5453

const hashUnit = (seed: number, x: number, y: number, z: number): number => {
  const value =
    Math.sin(
      seed * HASH_SEED_FACTOR +
        x * HASH_X_FACTOR +
        y * HASH_Y_FACTOR +
        z * HASH_Z_FACTOR,
    ) * HASH_SCALE
  return value - Math.floor(value)
}

const positionOf = (x: number, y: number, z: number): Position =>
  position(PositionAxis(x), PositionAxis(y), PositionAxis(z))

type Trace = { readonly loaded: boolean; readonly attenuation: number; readonly truncated: boolean }

const trace = (
  center: Position,
  destination: Position,
  blocks: ExplosionBlockReader,
  maxSteps: number,
): Trace => {
  const dx = destination.x - center.x
  const dy = destination.y - center.y
  const dz = destination.z - center.z
  const distance = Math.hypot(dx, dy, dz)
  if (distance === 0) return { loaded: true, attenuation: 0, truncated: false }

  // Four samples per block make thin walls reliable without an unbounded ray.
  const required = Math.max(1, Math.ceil(distance * 4))
  const samples = Math.min(required, maxSteps)
  if (samples < required) return { loaded: false, attenuation: 0, truncated: true }

  let attenuation = 0
  let previousKey = ''
  for (let step = 1; step <= samples; step += 1) {
    const ratio = step / samples
    const cell = {
      x: Math.floor(center.x + dx * ratio),
      y: Math.floor(center.y + dy * ratio),
      z: Math.floor(center.z + dz * ratio),
    }
    const key = keyOf(cell)
    if (key === previousKey) continue
    previousKey = key
    const block = blocks(cell)
    if (block === undefined) return { loaded: false, attenuation, truncated: false }
    attenuation += block.kind === 'air' ? 0.3 : block.resistance + 0.3
  }
  return { loaded: true, attenuation, truncated: false }
}

const entityExposure = (
  center: Position,
  entity: ExplosionEntity,
  blocks: ExplosionBlockReader,
  maxSteps: number,
): { readonly exposure: number; readonly truncated: boolean } => {
  // Feet, torso, and head prevent a one-cell ledge from acting like a full-height wall.
  const heights = [0.1, 0.9, 1.7]
  let visible = 0
  let truncated = false
  for (const height of heights) {
    const result = trace(center, positionOf(entity.feetPosition.x, entity.feetPosition.y + height, entity.feetPosition.z), blocks, maxSteps)
    truncated ||= result.truncated
    if (result.loaded && result.attenuation < 1) visible += 1
  }
  return { exposure: visible / heights.length, truncated }
}

/** Build a deterministic, bounded explosion without mutating either owner. */
type DestroyedBlockPlan = {
  readonly destroyedBlocks: Array<ExplosionBlockPosition>
  readonly visitedBlocks: number
  readonly truncated: boolean
}

const planDestroyedBlocks = (
  request: ExplosionRequest,
  center: Position,
  radius: number,
  seed: number,
  limits: ExplosionLimits,
): DestroyedBlockPlan => {
  const destroyed = new Map<string, ExplosionBlockPosition>()
  const visited = new Set<string>()
  let truncated = false
  let rayIndex = 0

  outer: for (let x = 0; x < 16; x += 1) {
    for (let y = 0; y < 16; y += 1) {
      for (let z = 0; z < 16; z += 1) {
        if (x !== 0 && x !== 15 && y !== 0 && y !== 15 && z !== 0 && z !== 15) continue
        const dx = x / 15 * 2 - 1
        const dy = y / 15 * 2 - 1
        const dz = z / 15 * 2 - 1
        const length = Math.hypot(dx, dy, dz)
        const stepX = dx / length * 0.3
        const stepY = dy / length * 0.3
        const stepZ = dz / length * 0.3
        let strength = radius * (0.7 + hashUnit(seed, rayIndex, 0, 0) * 0.6)
        rayIndex += 1
        let px: number = center.x
        let py: number = center.y
        let pz: number = center.z
        let steps = 0
        while (strength > 0) {
          if (steps >= limits.maxRaySteps) {
            truncated = true
            break
          }
          const cell = { x: Math.floor(px), y: Math.floor(py), z: Math.floor(pz) }
          const key = keyOf(cell)
          if (!visited.has(key)) {
            if (visited.size >= limits.maxVisitedBlocks) {
              truncated = true
              break outer
            }
            visited.add(key)
          }
          const block = request.blocks(cell)
          if (block === undefined) break
          if (block.kind === 'block') {
            strength -= (block.resistance + 0.3) * 0.3
            if (strength > 0 && block.destructible) destroyed.set(key, cell)
          }
          px += stepX
          py += stepY
          pz += stepZ
          strength -= 0.22500001
          steps += 1
        }
      }
    }
  }

  const destroyedBlocks = [...destroyed.values()].sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x)
  return { destroyedBlocks, visitedBlocks: visited.size, truncated }
}

export const planExplosion = (
  request: ExplosionRequest,
): Result.Result<ExplosionPlan, ExplosionValidationFailure> => {
  const requestResult = validateExplosionRequest(request)
  if (Result.isFailure(requestResult)) return Result.fail(requestResult.failure)

  const center = positionOf(request.center.x, request.center.y, request.center.z)
  const radius = request.radius
  const seed = request.seed
  const limitsResult = normaliseLimits(request.limits)
  if (Result.isFailure(limitsResult)) return Result.fail(limitsResult.failure)
  const limits = limitsResult.success
  const blocks = checkedBlockReader(request.blocks, limits.maxVisitedBlocks)
  const blockPlan = planDestroyedBlocks({ ...request, blocks: blocks.read }, center, radius, seed, limits)
  const blockFailure = blocks.failure()
  if (blockFailure !== undefined) return Result.fail(blockFailure)
  const entityEffects: ExplosionEntityEffect[] = []
  const entityCount = Math.min(request.entities.length, limits.maxAffectedEntities)
  let truncated = blockPlan.truncated
  if (entityCount < request.entities.length) truncated = true
  for (const [index, entity] of request.entities.slice(0, entityCount).entries()) {
    const { feetPosition } = entity
    const target = {
      x: feetPosition.x,
      y: feetPosition.y + 0.9,
      z: feetPosition.z,
    }
    const dx = target.x - center.x
    const dy = target.y - center.y
    const dz = target.z - center.z
    const distance = Math.hypot(dx, dy, dz)
    if (!Number.isFinite(distance)) {
      return Result.fail(validationFailure(`entities[${index}].feetPosition`, 'distance from center must be finite'))
    }
    if (radius > 0 && distance <= radius) {
      const exposureResult = entityExposure(center, entity, blocks.read, limits.maxRaySteps)
      const exposure = exposureResult.exposure
      truncated ||= exposureResult.truncated
      const exposureFailure = blocks.failure()
      if (exposureFailure !== undefined) return Result.fail(exposureFailure)
      if (exposure > 0) {
        const impact = Math.max(0, 1 - distance / radius) * exposure
        const directionLength = Math.hypot(
          target.x - center.x,
          target.y - center.y,
          target.z - center.z,
        )
        let direction: Position = positionOf(0, 0, 0)
        if (directionLength > 0) {
          direction = positionOf(
            (target.x - center.x) / directionLength,
            (target.y - center.y) / directionLength,
            (target.z - center.z) / directionLength,
          )
        }
        const damage =
          (impact * impact + impact) *
            0.5 *
            7 *
            radius +
          1
        entityEffects.push({
          damage,
          exposure,
          id: entity.id,
          knockback: positionOf(
            direction.x * impact,
            direction.y * impact,
            direction.z * impact,
          ),
        })
      }
    }
  }

  return Result.succeed({
    center,
    radius,
    seed,
    destroyedBlocks: blockPlan.destroyedBlocks,
    entityEffects,
    visitedBlocks: blocks.visitedBlocks(),
    limits,
    truncated: truncated || blocks.truncated(),
  })
}

/** Delegate the entire planned mutation to one host-owned atomic transaction. */
export const applyExplosionPlan = (plan: ExplosionPlan, commit: ExplosionCommit): void =>
  commit({
    destroyedBlocks: plan.destroyedBlocks,
    entityEffects: plan.entityEffects,
  })
