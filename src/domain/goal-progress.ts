/**
 * Goal-progress values, owned by mc-sim.
 *
 * `mx-gameplay` owns the goal ids and their definitions (the `goal.1`,
 * `goal.1.1`, ... registry). mc-sim cannot import those because the dependency
 * direction is reversed, so this module carries the id as a neutral branded
 * string and the progress as a neutral count: mc-sim names the shape, the
 * producer and the consumer agree on the values.
 */
import { Brand, Schema } from 'effect'

export type GoalId = string & Brand.Brand<'GoalId'>

export const GoalId: Brand.Constructor<GoalId> = Brand.make((value) =>
  typeof value === 'string' && value.length > 0
    ? true
    : `GoalId must be a non-empty string, received ${String(value)}`,
)

export const GoalIdSchema: Schema.Codec<GoalId, string> = Schema.NonEmptyString.pipe(
  Schema.fromBrand('GoalId', GoalId),
)

export type GoalProgressCount = number & Brand.Brand<'GoalProgressCount'>

export const GoalProgressCount: Brand.Constructor<GoalProgressCount> = Brand.make((value) =>
  Number.isSafeInteger(value) && value >= 0
    ? true
    : `GoalProgressCount must be a non-negative safe integer, received ${String(value)}`,
)

export const GoalProgressCountSchema: Schema.Codec<GoalProgressCount, number> = Schema.Int.pipe(
  Schema.fromBrand('GoalProgressCount', GoalProgressCount),
)

/**
 * A goal advanced toward completion. `done` is derived as `current >= total`,
 * not stored, because the two counts already decide it and storing a third
 * field could disagree with them.
 */
export type GoalProgressEvent = Readonly<{
  readonly _tag: 'GoalProgress'
  readonly goal: GoalId
  readonly current: GoalProgressCount
  readonly total: GoalProgressCount
}>

export const GoalProgressEventSchema: Schema.Codec<GoalProgressEvent, unknown> = Schema.TaggedStruct(
  'GoalProgress',
  {
    goal: GoalIdSchema,
    current: GoalProgressCountSchema,
    total: GoalProgressCountSchema,
  },
)
