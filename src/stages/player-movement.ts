import { Brand, Result } from 'effect'
import {
  BlocksPerSecondSquared,
  DEFAULT_MOVEMENT_CONFIG,
  PerSecond,
  entityAABB,
  movementCoefficientsForBlockId,
  sampleBlockHazards,
  type Body,
  type BlocksPerSecond,
  type FluidEffects,
  type FluidMotionCoefficients,
  type MovementConfig,
  type MovementContext,
  type MovementFactor,
  type ResolveError,
  type ResolveOptions,
} from '@nerima-games/mc-physics'
import { BlockAxis, BlockId, PositionAxis, fluidKindOfBlockId } from '@nerima-games/mc-kernel'

/**
 * The steady-state walking speed `DEFAULT_MOVEMENT_CONFIG` produces on ordinary
 * ground. mc-physics keeps it as an unexported `WALK_SPEED`, so the coupling is
 * pinned by a test rather than imported.
 */
export const VANILLA_WALK_SPEED = 4.317

/**
 * How far below the feet the supporting block is sampled. Smaller than any
 * block-height step, so a body resting on a short block (soul sand is 0.875 tall)
 * still reads that block rather than the one beneath it.
 */
const SURFACE_PROBE_DEPTH = 0.001

/**
 * `walkSpeed` keeps its meaning as the steady speed on ordinary ground, so the
 * ground acceleration is scaled by the ratio to mc-physics's own default.
 * Air acceleration is not scaled: it does not depend on the walking speed.
 */
export const movementConfigFor = (
  walkSpeed: BlocksPerSecond,
  jumpSpeed: BlocksPerSecond,
): Result.Result<MovementConfig, Brand.BrandError | RangeError> =>
  Result.map(
    BlocksPerSecondSquared.result(
      Number(DEFAULT_MOVEMENT_CONFIG.groundAcceleration) * (Number(walkSpeed) / VANILLA_WALK_SPEED),
    ),
    (groundAcceleration): MovementConfig => ({
      ...DEFAULT_MOVEMENT_CONFIG,
      groundAcceleration,
      jumpVelocity: jumpSpeed,
    }),
  )

/** Integer cells a span overlaps; a face that only touches a cell does not count. */
const cellsOverlapping = (min: number, max: number): ReadonlyArray<number> => {
  const first = Math.floor(min)
  return Array.from({ length: Math.max(0, Math.ceil(max) - first) }, (_, offset) => first + offset)
}

/**
 * What mc-physics needs to know about the world around a body: the block it
 * stands on, the blocks it overlaps, and whether any of them is climbable.
 *
 * Block identity comes from `blockIdAt` (on the resolve options or on the
 * environment). Without it the surface and overlap blocks are unknown, so
 * ice, soul sand and ladders by identity do not apply, while `climbable` still
 * follows block capabilities. `inFluid` is true while the body overlaps water
 * (by id); this stage has no fluid levels to ask, so a submerged body counts as fully
 * in water, and lava is not a fluid here.
 */
export const movementContextAt = (
  options: ResolveOptions,
  body: Body,
  isGrounded: boolean,
): Result.Result<MovementContext, ResolveError> => {
  const halfHeight = Number(options.halfHeight)
  const centreY = body.y
  const box = entityAABB(
    PositionAxis(Number(body.x)),
    centreY,
    PositionAxis(Number(body.z)),
    options.halfWidth,
    options.halfHeight,
  )
  return Result.flatMap(box, (aabb) =>
    Result.flatMap(sampleBlockHazards(aabb, options.environment), (hazards) => {
      const blockIdAt = options.blockIdAt ?? options.environment.blockIdAt
      if (blockIdAt === undefined) {
        return Result.succeed<MovementContext>({
          isGrounded,
          inFluid: false,
          climbable: hazards.climbable,
          surfaceBlockId: null,
          movementBlockIds: [],
        })
      }
      // `null` means the cell is not loaded, which is the same as no block here.
      const idAt = (bx: number, by: number, bz: number) =>
        Result.flatMap(
          Result.all([BlockAxis.result(bx), BlockAxis.result(by), BlockAxis.result(bz)]),
          ([ax, ay, az]) => {
            const id = blockIdAt(ax, ay, az)
            return id === null ? Result.succeed(null) : BlockId.result(id)
          },
        )
      const overlappingCells = cellsOverlapping(Number(aabb.minX), Number(aabb.maxX)).flatMap((bx) =>
        cellsOverlapping(Number(aabb.minY), Number(aabb.maxY)).flatMap((by) =>
          cellsOverlapping(Number(aabb.minZ), Number(aabb.maxZ)).map((bz) => idAt(bx, by, bz)),
        ),
      )

      return Result.flatMap(
        Result.all([
          idAt(
            Math.floor(Number(body.x)),
            Math.floor(Number(centreY) - halfHeight - SURFACE_PROBE_DEPTH),
            Math.floor(Number(body.z)),
          ),
          Result.all(overlappingCells),
        ]),
        ([surfaceBlockId, overlappingIds]) => {
          const movementBlockIds = overlappingIds.flatMap((id) => (id === null ? [] : [id]))
          return Result.map(
            Result.all(movementBlockIds.map((id) => fluidKindOfBlockId(id))),
            (fluids): MovementContext => ({
              isGrounded,
              inFluid: fluids.includes('water'),
              climbable: hazards.climbable,
              surfaceBlockId,
              movementBlockIds,
            }),
          )
        },
      )
    }),
  )
}

/**
 * Whether the body is on a climbable block: one with the `climbable` capability, or a ladder
 * by id. This is the same notion mc-physics uses to hold the climb speed limits, so the stage
 * can decide with it which friction applies, and a fall on it counts for nothing.
 *
 * Decided from the blocks the body overlaps, not from its vertical speed, so it does not
 * depend on how mc-physics integrates a body on a ladder. Ladders by identity need `blockIdAt`
 * (see `movementContextAt`).
 */
export const isOnClimbable = (context: MovementContext): Result.Result<boolean, ResolveError> =>
  context.climbable
    ? Result.succeed(true)
    : Result.map(
        Result.all(context.movementBlockIds.map((id) => movementCoefficientsForBlockId(id))),
        (coefficients) => coefficients.some((value) => value.climbable),
      )

const TICKS_PER_SECOND = 20

/** Per-tick horizontal multiplier of Java's `travelInWater` before and after the efficiency lerp. */
const WATER_SLOW_DOWN = 0.8
const WATER_WALKER_SLOW_DOWN = 0.54600006

/** The efficiency that applies this tick: Java halves it off the ground. */
const effectiveEfficiency = (efficiency: MovementFactor, isGrounded: boolean): number =>
  Number(efficiency) * (isGrounded ? 1 : 0.5)

/**
 * Input acceleration in water. Java moves with 0.02 (the same as in the air) and lerps it
 * toward the walking speed by the efficiency. Here that is the air acceleration lerped toward
 * the ground acceleration, so full efficiency accelerates like walking.
 */
export const waterMovementConfig = (
  config: MovementConfig,
  efficiency: MovementFactor,
  isGrounded: boolean,
): Result.Result<MovementConfig, Brand.BrandError> => {
  const air = Number(config.airAcceleration)
  const ground = Number(config.groundAcceleration)
  return Result.map(
    BlocksPerSecondSquared.result(air + (ground - air) * effectiveEfficiency(efficiency, isGrounded)),
    (acceleration): MovementConfig => ({
      ...config,
      airAcceleration: acceleration,
      groundAcceleration: acceleration,
    }),
  )
}

/** A body that overlaps water is treated as fully in it: there are no fluid levels to scale by. */
export const FULL_WATER: FluidEffects = { waterVolume: 1, lavaVolume: 0, flow: { x: 0, y: 0, z: 0 } }

const NO_DRAG = PerSecond(0)
const NO_ACCELERATION = BlocksPerSecondSquared(0)
const INERT_FLUID = {
  dragPerSecond: NO_DRAG,
  buoyancyAcceleration: NO_ACCELERATION,
  flowAcceleration: NO_ACCELERATION,
} as const

/**
 * Horizontal water drag for `applyFluidMotion`. Java multiplies horizontal speed by 0.8 each
 * tick, lerped toward 0.546 (ground friction) by the efficiency; `applyFluidMotion` is
 * continuous, so the per-tick multiplier `m` becomes `-ln(m) * 20` per second. Vertical speed,
 * buoyancy and flow are left alone (`dragPerSecondY` 0): only horizontal water speed is modelled.
 */
export const waterMotionCoefficients = (
  efficiency: MovementFactor,
  isGrounded: boolean,
): Result.Result<FluidMotionCoefficients, Brand.BrandError> => {
  const slowDown =
    WATER_SLOW_DOWN + (WATER_WALKER_SLOW_DOWN - WATER_SLOW_DOWN) * effectiveEfficiency(efficiency, isGrounded)
  return Result.map(
    PerSecond.result(-Math.log(slowDown) * TICKS_PER_SECOND),
    (dragPerSecond): FluidMotionCoefficients => ({
      water: { ...INERT_FLUID, dragPerSecond, dragPerSecondY: NO_DRAG },
      lava: INERT_FLUID,
    }),
  )
}
