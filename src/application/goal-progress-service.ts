import * as Context from 'effect/Context'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as PubSub from 'effect/PubSub'
import * as Ref from 'effect/Ref'
import * as Schema from 'effect/Schema'
import * as Scope from 'effect/Scope'
import * as Stream from 'effect/Stream'
import type * as Brand from 'effect/Brand'
import {
  GoalProgressEventSchema,
  type GoalProgressEvent,
} from '../domain/goal-progress.js'

interface GateTicket {
  readonly signal: Deferred.Deferred<void>
}

interface GateState {
  readonly owner: GateTicket | undefined
  readonly waiters: ReadonlyArray<GateTicket>
}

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
    const gate = yield* Ref.make<GateState>({ owner: undefined, waiters: [] })
    const releaseTicket = (ticket: GateTicket) =>
      Effect.gen(function* () {
        const next = yield* Ref.modify(gate, (state) => {
          if (state.owner === ticket) {
            const [nextOwner, ...waiters] = state.waiters
            return [
              nextOwner,
              { owner: nextOwner, waiters } satisfies GateState,
            ]
          }
          return [
            undefined,
            {
              owner: state.owner,
              waiters: state.waiters.filter((waiter) => waiter !== ticket),
            } satisfies GateState,
          ]
        })
        if (next !== undefined) yield* Deferred.succeed(next.signal, undefined)
      })
    const withGate = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const signal = yield* Deferred.make<void>()
          const ticket: GateTicket = { signal }
          const acquired = yield* Ref.modify(gate, (state) =>
            state.owner === undefined
              ? [true, { owner: ticket, waiters: state.waiters } satisfies GateState]
              : [false, { owner: state.owner, waiters: [...state.waiters, ticket] } satisfies GateState],
          )
          if (!acquired) {
            yield* restore(Deferred.await(ticket.signal)).pipe(
              Effect.onInterrupt(() => releaseTicket(ticket)),
            )
          }
          return yield* restore(effect).pipe(Effect.ensuring(releaseTicket(ticket)))
        }),
      )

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
