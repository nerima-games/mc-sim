import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as PubSub from 'effect/PubSub'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import * as Semaphore from 'effect/Semaphore'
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
      PubSub.sliding<GoalProgressEvent>({ capacity: validCapacity, replay: 0 }),
      (value) => PubSub.shutdown(value),
    )
    const gate = yield* Semaphore.make(1)
    // One permit serialises publishing with subscription registration. Both are
    // synchronous today; the permit keeps the ordering if either ever suspends.
    const withGate = <A, E, R>(effect: Effect.Effect<A, E, R>) => gate.withPermit(effect)

    return {
      publish: (event) =>
        Effect.flatMap(
          Schema.decodeUnknownEffect(GoalProgressEventSchema)(event),
          (validEvent) => withGate(PubSub.publish(pubsub, validEvent).pipe(Effect.asVoid)),
        ),
      events: Stream.unwrap(
        withGate(
          PubSub.subscribe(pubsub).pipe(Effect.map(Stream.fromSubscription)),
        ),
      ),
    }
  })

export const GoalProgressServiceLayer = (
  capacity: GoalProgressSubscriberCapacity,
): Layer.Layer<GoalProgressService, Schema.SchemaError> =>
  Layer.effect(GoalProgressService, makeGoalProgressService(capacity))
