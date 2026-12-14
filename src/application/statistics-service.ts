/**
 * StatisticsService — the Ref wrapper around `domain/statistics.ts`.
 *
 * Every mutator is `Ref.update` or `Ref.modify` (DN-07). `unlock` is the one
 * that needs the atomicity most: it is idempotent by construction, but "is it
 * already unlocked, and if not append it" is a read-decide-write, and an
 * achievement stage that evaluates its registry every frame would be running it
 * every frame. Two fibers interleaving there append the same id twice, and the
 * first symptom is a save file growing without bound rather than a wrong screen.
 *
 * ---------------------------------------------------------------------------
 * Why this is a service of its own and not a field on VitalsService
 * ---------------------------------------------------------------------------
 *
 * They have different lifetimes, and the lifetime is what a service is FOR.
 * `VitalsService.respawn` restores health and hunger; `deaths` must survive that
 * — it is counting the respawns. `reset` means "a new world" for both, but a
 * player's record and a player's health do not reset together on any other
 * occasion, and a single Ref holding both would make the frequent operation
 * (respawn) rewrite the value that must not change. `SettingsService` is
 * separate again, and for a stronger version of the same reason: it survives the
 * world entirely.
 *
 * This is the same argument `application/inventory-service.ts` makes in the
 * opposite direction — `craft` lives THERE because atomicity needs one Ref and
 * the inventory has it. Fewer services when the state is shared; separate
 * services when the resets differ.
 */
import { AchievementIdSchema, SaveSliceIdSchema, SaveVersionSchema, type EntityId, type StageRegistration } from '@nerima-games/mc-kernel'
import type { SaveSliceRegistration } from '@nerima-games/mc-kernel/domain/save-slices'
import { Context, Effect, Layer, Ref, Result, Schema, type Brand } from 'effect'
import * as Statistics from '../domain/statistics.js'
import type { DomainEventBusApi } from './domain-event-bus.js'

export const StatisticsServiceRecordSuccessSchema: Schema.Schema<void> = Schema.Undefined
export const StatisticsServiceRecordErrorSchema: Schema.Schema<Statistics.StatisticsRecordFailure> =
  Statistics.StatisticsRecordFailureSchema

export type StatisticValue = number & Brand.Brand<'StatisticValue'>
const StatisticValueSchema: Schema.Codec<StatisticValue, number> =
  Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand('StatisticValue'))
const statisticValue = Schema.decodeUnknownSync(StatisticValueSchema)

export type StatisticsServiceApi = {
  /** Whole record, for persistence and for mx-ui's statistics screen. */
  readonly snapshot: Effect.Effect<Statistics.Statistics>
  /**
   * Count something. `amount` defaults to one.
   *
   * WHAT counts as an event is the caller's — mc-sim never decides that a block
   * was mined, only that somebody said so. See `domain/statistics.ts`.
   */
  readonly record: (
    key: Statistics.StatisticKey,
    amount?: number,
  ) => Effect.Effect<void, Statistics.StatisticsRecordFailure>
  readonly recordTick: () => Effect.Effect<void, Statistics.StatisticsRecordFailure>
  readonly summary: Effect.Effect<Readonly<{ playTicks: StatisticValue; days: StatisticValue; blocksMined: StatisticValue; deaths: StatisticValue }>>
  readonly recordBlockMined: () => Effect.Effect<void, Statistics.StatisticsRecordFailure>
  readonly recordDeath: () => Effect.Effect<void, Statistics.StatisticsRecordFailure>
  readonly counterOf: (key: Statistics.StatisticKey) => Effect.Effect<number>
  /**
   * Mark an achievement earned. Idempotent.
   *
   * This updates only the local statistics snapshot. Simulation commits that
   * also publish `AchievementUnlocked` use `AchievementService`'s staged path.
   *
   * mc-sim holds no registry and evaluates no predicate: the reference's
   * `evaluateUnlocks` sweep over `isUnlocked: (stats) => boolean` entries
   * (ts-minecraft/packages/entity/domain/achievement/achievement.ts:24-44) is a
   * rule table and stays in the rules tier.
   */
  readonly unlock: (id: Statistics.AchievementId) => Effect.Effect<void, Schema.SchemaError>
  readonly isUnlocked: (id: Statistics.AchievementId) => Effect.Effect<boolean, Schema.SchemaError>
  /**
   * THE WORLD-LOAD PATH. Repaired by `normaliseStatistics` on the way in, with
   * no error channel, for the reason `TimeService.restore` has none.
   */
  readonly restore: (statistics: Statistics.Statistics) => Effect.Effect<void>
  /** Back to an empty record. Required for re-entrant world loads (DN-09). */
  readonly reset: Effect.Effect<void>
}

const StatisticsServiceBase: Context.ServiceClass<
  StatisticsService,
  '@nerima-games/mc-sim/StatisticsService',
  StatisticsServiceApi
> = Context.Service<StatisticsService, StatisticsServiceApi>()('@nerima-games/mc-sim/StatisticsService')

export class StatisticsService extends StatisticsServiceBase {}

/**
 * Build a StatisticsService over a fresh Ref.
 *
 * `initial` is normalised for the same reason `restore`'s argument is: a layer
 * built with a loaded world is the other way a foreign state gets in.
 */
export const makeStatisticsService = (
  initial: Statistics.Statistics = Statistics.EMPTY_STATISTICS,
): Effect.Effect<StatisticsServiceApi> =>
  Effect.map(Ref.make(Statistics.normaliseStatistics(initial)), (state) => {
    const record = (key: Statistics.StatisticKey, amount?: number): Effect.Effect<void, Statistics.StatisticsRecordFailure> =>
      Ref.modify(state, (current): readonly [Result.Result<void, Statistics.StatisticsRecordFailure>, Statistics.Statistics] => {
        const next = Statistics.record(current, key, amount)
        return Result.isSuccess(next)
          ? [Result.succeed(undefined), next.success]
          : [Result.fail(next.failure), current]
      }).pipe(Effect.flatMap(Effect.fromResult))
    return {
      snapshot: Ref.get(state),
      record,
      recordTick: () => record('play.ticks'),
      summary: Ref.get(state).pipe(Effect.map((current) => {
        const playTicks = Statistics.counterOf(current, 'play.ticks')
        return {
          playTicks: statisticValue(playTicks),
          days: statisticValue(Math.floor(playTicks / 24000)),
          blocksMined: statisticValue(Statistics.counterOf(current, 'blocks.mined')),
          deaths: statisticValue(Statistics.counterOf(current, 'deaths')),
        }
      })),
      recordBlockMined: () => record('blocks.mined'),
      recordDeath: () => record('deaths'),
      counterOf: (key) => Ref.get(state).pipe(Effect.map((current) => Statistics.counterOf(current, key))),
      unlock: (id) =>
        Schema.decodeUnknownEffect(AchievementIdSchema)(id).pipe(
          Effect.flatMap((validId) => Ref.update(state, (current) => Statistics.unlock(current, validId))),
        ),
      isUnlocked: (id) =>
        Schema.decodeUnknownEffect(AchievementIdSchema)(id).pipe(
          Effect.flatMap((validId) =>
            Ref.get(state).pipe(Effect.map((current) => Statistics.isUnlocked(current, validId))),
          ),
        ),
      restore: (next) => Ref.set(state, Statistics.normaliseStatistics(next)),
      reset: Ref.set(state, Statistics.EMPTY_STATISTICS),
    }
  })

export const statisticsTickStage = (
  stage: StageRegistration,
  statistics: StatisticsServiceApi,
): StageRegistration => ({
  ...stage,
  run: (dt) => Effect.uninterruptible(Effect.andThen(stage.run(dt), Effect.orDie(statistics.recordTick()))),
})

export const statisticsEventPublisher = (
  statistics: StatisticsServiceApi,
  playerId: EntityId,
  publish: DomainEventBusApi['publish'],
): DomainEventBusApi['publish'] => (event) => Effect.uninterruptible(Effect.flatMap(publish(event), () =>
  event._tag === 'BlockBroken' && event.actor === playerId
    ? Effect.orDie(statistics.recordBlockMined())
    : Effect.void))

const StatisticsSaveSliceSchema: Schema.Codec<Statistics.Statistics, unknown> = Schema.Struct({
  counters: Schema.Record(Schema.String, Schema.Finite),
  unlocked: Schema.Array(Schema.String),
})

export const statisticsSaveRegistration = (
  statistics: StatisticsServiceApi,
): SaveSliceRegistration<typeof StatisticsSaveSliceSchema, never, never> => ({
  id: Schema.decodeUnknownSync(SaveSliceIdSchema)('statistics'),
  version: Schema.decodeUnknownSync(SaveVersionSchema)(1),
  schema: StatisticsSaveSliceSchema,
  snapshot: statistics.snapshot,
  restore: statistics.restore,
  migrations: [],
})

export const StatisticsServiceLayer = (
  initial: Statistics.Statistics = Statistics.EMPTY_STATISTICS,
): Layer.Layer<StatisticsService> =>
  Layer.effect(StatisticsService, makeStatisticsService(initial))
