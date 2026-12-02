import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as PubSub from 'effect/PubSub'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import * as Stream from 'effect/Stream'
import type * as Brand from 'effect/Brand'
import {
  GoalProgressEventSchema,
  type GoalProgressEvent,
} from '../domain/goal-progress.js'

export type GoalProgressSubscriberCapacity = number & Brand.Brand<'GoalProgressSubscriberCapacity'>

const MAX_GOAL_PROGRESS_SUBSCRIBER_CAPACITY = 65_536

export const GoalProgressSubscriberCapacitySchema: Schema.Codec<GoalProgressSubscriberCapacity, number> =
  Schema.Int
    .check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(MAX_GOAL_PROGRESS_SUBSCRIBER_CAPACITY))
    .pipe(Schema.brand('GoalProgressSubscriberCapacity'))

export type GoalProgressServiceApi = {
  readonly publish: (event: GoalProgressEvent) => Effect.Effect<void, Schema.SchemaError>
  readonly events: Stream.Stream<GoalProgressEvent>
}

const GoalProgressServiceBase: Context.ServiceClass<
  GoalProgressService,
  '@nerima-games/mc-sim/GoalProgressService',
  GoalProgressServiceApi
> = Context.Service<GoalProgressService, GoalProgressServiceApi>()(
  '@nerima-games/mc-sim/GoalProgressService',
)

export class GoalProgressService extends GoalProgressServiceBase {}

export const makeGoalProgressService = (
  capacity: GoalProgressSubscriberCapacity,
): Effect.Effect<GoalProgressServiceApi, Schema.SchemaError, Scope.Scope> =>
  Effect.gen(function* () {
    const validCapacity = yield* Schema.decodeUnknownEffect(GoalProgressSubscriberCapacitySchema)(
      capacity,
    )
    const pubsub = yield* Effect.acquireRelease(
      PubSub.bounded<GoalProgressEvent>({ capacity: validCapacity, replay: 0 }),
      (value) => PubSub.shutdown(value),
    )

    return {
      publish: (event) =>
        Effect.flatMap(
          Schema.decodeUnknownEffect(GoalProgressEventSchema)(event),
          (validEvent) => PubSub.publish(pubsub, validEvent).pipe(Effect.asVoid),
        ),
      events: Stream.fromPubSub(pubsub),
    }
  })

export const GoalProgressServiceLayer = (
  capacity: GoalProgressSubscriberCapacity,
): Layer.Layer<GoalProgressService, Schema.SchemaError> =>
  Layer.effect(GoalProgressService, makeGoalProgressService(capacity))
