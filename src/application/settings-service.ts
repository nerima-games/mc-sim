/**
 * SettingsService — the Ref wrapper around `@nerima-games/mc-kernel`'s
 * settings rules.
 *
 * It holds values. It applies nothing, reads nothing back and notifies nobody:
 * docs/responsibility.md §2 scopes this row to 値の保持, with 画面は mx-ui and
 * 適用は各所 in the same line.
 *
 * The common settings fields and bounds moved to mc-kernel 0.7.0 (merged with
 * mc-compose's PlayerSettingsV1, the other independent copy of this same
 * domain). mc-sim keeps the presentation fields and owns the strict schema
 * that fills only omitted settings fields. Two default changes ride in with
 * the kernel pin bump and are NOT re-implemented locally:
 * `audioEnabled` now defaults to `true` and `mouseSensitivity` to `1`
 * (kernel reconciled both against mc-compose's real shipped defaults; see
 * `test/settings.test.ts` for why the old pinned values were updated rather
 * than preserved). `bindKey` is gone — `rebindKey` below replaces it with
 * conflict-swap semantics.
 *
 * mc-sim's `keyBindings` was ALREADY a sparse override map before this move
 * (an action absent from it keeps whatever default the input owner has —
 * see the removed `domain/settings.ts`'s own header) — the exact shape
 * kernel's `rebindKey` assumes. The "donor action left unbound instead of
 * swapped to a default" edge case kernel's own docs flag for a DENSE caller
 * therefore does not apply here: there was never a default-code table for a
 * swap to fall back to, sparse or not.
 *
 * ---------------------------------------------------------------------------
 * `reset` MEANS SOMETHING DIFFERENT HERE, and the difference is a trap
 * ---------------------------------------------------------------------------
 *
 * DN-09 requires every app-scoped singleton to expose a re-entrant `reset`, and
 * the other five services in this repository all mean the same thing by it:
 * throw this world away. Settings are NOT a world. A player who loads a second
 * save keeps their mouse sensitivity, their volume and their rebinds, and a host
 * that wires this `reset` into the same teardown path as `TimeService.reset` will
 * silently factory-reset a player's preferences every time they open a different
 * world — a defect with no error, no crash and no plausible bug report beyond
 * 「my settings keep resetting」.
 *
 * So `reset` here means "forget this player's preferences", the settings screen's
 * own RESTORE DEFAULTS button, and nothing else. It exists because DN-09 asks for
 * it and because that button is real; the world-teardown path must not call it.
 * `application/game-loop.ts`'s `stop` and the second-world scenario in the
 * preview are the paths that must be checked against this, and
 * `test/settings-service.test.ts` names the failure rather than the feature.
 *
 * `changes` streams the current `Settings` value first, then a fresh value on
 * every successful mutation (`update`, `rebindKey`, `unbindKey`, `restore`,
 * `reset`). It is a sliding, `replay: 0` PubSub; the subscription reads the
 * current value and registers the subscription under the same one-permit gate
 * that serialises mutations, so a subscriber sees the value at subscribe time
 * followed by later changes with no gap. A permitted mutation updates state and
 * publishes without interruption, so an interrupt either lands before the
 * update or after the notification; the permit wait stays interruptible.
 * Publishing never blocks; a full subscriber drops its oldest entry.
 */
import { Brand, Context, Effect, Layer, PubSub, Ref, Result, Schema, SchemaIssue, Semaphore, Stream } from 'effect'
import { applySettings, decodeSettings, rebindKey, unbindKey } from '../domain/settings.js'
import { DEFAULT_SETTINGS, type Settings } from '../domain/settings.js'
import { InputAction, KeyCode } from '@nerima-games/mc-kernel'

export type SettingsServiceApi = {
  /** Every held value. Read on the frame a consumer wants to act on them. */
  readonly snapshot: Effect.Effect<Settings>
  /**
   * The current `Settings` value followed by a fresh value for each successful
   * mutation (`update`, `rebindKey`, `unbindKey`, `restore`, `reset`). The first
   * element is the value at subscribe time, read atomically with the
   * subscription, so there is no gap between them. Publishing never blocks: a
   * full subscriber drops its oldest entry.
   */
  readonly changes: Stream.Stream<Settings>
  /** Validate a candidate without installing it, for coordinator commits. */
  readonly candidate: (patch: Partial<Settings>) => Effect.Effect<Settings, Schema.SchemaError>
  /**
   * Change some values and leave the rest. Supplied values must be inside the
   * settings schema; failure leaves the held snapshot unchanged.
   */
  readonly update: (patch: Partial<Settings>) => Effect.Effect<Settings, Schema.SchemaError>
  /**
   * Rebind one action. The roster of actions is mc-render's; this map is
   * overrides only. Conflict-swap: an action already bound to `code` gives up
   * that code (to `action`'s previous code, or to nothing when it had none)
   * rather than the two colliding on one physical key. See the module header
   * — this replaces the old plain-overwrite `bindKey`.
   */
  readonly rebindKey: (action: string, code: string) => Effect.Effect<void, Brand.BrandError | Schema.SchemaError>
  /** Drop one rebind, returning the action to the input owner's default. */
  readonly unbindKey: (action: string) => Effect.Effect<void, Brand.BrandError | Schema.SchemaError>
  /**
   * Load stored preferences. Omitted fields receive defaults; malformed values
   * and unknown fields fail before the current settings are changed.
   */
  readonly restore: (settings: unknown) => Effect.Effect<void, Schema.SchemaError>
  /**
   * RESTORE DEFAULTS — the settings screen's button. NOT the world-teardown
   * path. See the module header.
   */
  readonly reset: Effect.Effect<void>
}

const SettingsServiceBase: Context.ServiceClass<
  SettingsService,
  '@nerima-games/mc-sim/SettingsService',
  SettingsServiceApi
> = Context.Service<SettingsService, SettingsServiceApi>()('@nerima-games/mc-sim/SettingsService')

export class SettingsService extends SettingsServiceBase {}

const invalidKeyString = (value: unknown): Brand.BrandError =>
  new Brand.BrandError(new SchemaIssue.InvalidType(Schema.String.ast, value))

/**
 * Per-subscriber buffer for `changes`. The queue is sliding: a full subscriber
 * drops its oldest entry, so publishing never blocks. This is safe because
 * settings are absolute values, so only the latest matters. It also keeps the
 * uninterruptible commit-and-publish section from waiting on subscribers.
 */
const SETTINGS_CHANGES_CAPACITY = 64

/**
 * Assemble the service API around an existing state `Ref` and `PubSub` hub.
 *
 * Shared by `makeSettingsService` and `SettingsServiceLayer`, which differ only
 * in how the hub is acquired: the former holds it for the service's lifetime,
 * the latter scopes it to the layer (see `DomainEventBusLayer`).
 */
const settingsServiceApi = (
  state: Ref.Ref<Settings>,
  pubsub: PubSub.PubSub<Settings>,
): Effect.Effect<SettingsServiceApi> =>
  Effect.gen(function* () {
    const gate = yield* Semaphore.make(1)
    // One permit serialises mutations with the subscription's read-then-subscribe.
    // Both are synchronous today; the permit keeps the ordering if one suspends.
    // Permit acquisition stays interruptible; the work after it is wrapped in
    // `Effect.uninterruptible` by `commitAndPublish` and `mutate`.
    const withGate = <A, E, R>(effect: Effect.Effect<A, E, R>) => gate.withPermit(effect)
    const commitAndPublish = (settings: Settings): Effect.Effect<Settings> =>
      withGate(
        Effect.uninterruptible(
          Ref.set(state, settings).pipe(
            Effect.andThen(PubSub.publish(pubsub, settings).pipe(Effect.asVoid)),
            Effect.as(settings),
          ),
        ),
      )

    const mutate = <E>(
      compute: (current: Settings) => Result.Result<Settings, E>,
    ): Effect.Effect<Settings, E> =>
      withGate(
        Effect.uninterruptible(
          Ref.modify(state, (current): readonly [Result.Result<Settings, E>, Settings] => {
            const result = compute(current)
            return Result.match(result, {
              onFailure: (failure) => [Result.fail(failure), current],
              onSuccess: (settings) => [Result.succeed(settings), settings],
            })
          }).pipe(
            Effect.flatMap((result) =>
              Result.match(result, {
                onFailure: (failure) => Effect.fail(failure),
                onSuccess: (settings) =>
                  PubSub.publish(pubsub, settings).pipe(Effect.asVoid, Effect.as(settings)),
              }),
            ),
          ),
        ),
      )

    return {
      snapshot: Ref.get(state),
      changes: Stream.unwrap(
        withGate(
          Effect.gen(function* () {
            const current = yield* Ref.get(state)
            const subscription = yield* PubSub.subscribe(pubsub)
            return Stream.fromSubscription(subscription).pipe(Stream.prepend([current]))
          }),
        ),
      ),
      candidate: (patch) =>
        Ref.get(state).pipe(
          Effect.flatMap((current) => Effect.fromResult(applySettings(current, patch))),
        ),
      update: (patch) => mutate((current) => applySettings(current, patch)),
      rebindKey: (action, code) =>
        Effect.gen(function* () {
          if (typeof action !== 'string') return yield* Effect.fail(invalidKeyString(action))
          const inputAction = yield* Effect.fromResult(InputAction.result(action))
          if (typeof code !== 'string') return yield* Effect.fail(invalidKeyString(code))
          const keyCode = yield* Effect.fromResult(KeyCode.result(code))
          yield* mutate((current) => rebindKey(current, inputAction, keyCode))
        }),
      unbindKey: (action) =>
        Effect.gen(function* () {
          if (typeof action !== 'string') return yield* Effect.fail(invalidKeyString(action))
          const inputAction = yield* Effect.fromResult(InputAction.result(action))
          yield* mutate((current) => unbindKey(current, inputAction))
        }),
      restore: (next) =>
        Effect.flatMap(Effect.fromResult(decodeSettings(next)), (settings) =>
          commitAndPublish(settings).pipe(Effect.asVoid),
        ),
      reset: commitAndPublish(DEFAULT_SETTINGS).pipe(Effect.asVoid),
    }
  })

/**
 * Build a SettingsService over a fresh Ref.
 *
 * `initial` uses the same strict decoder as `restore`: a layer constructed from
 * stored preferences is another entry point for a value mc-sim did not compute.
 */
export const makeSettingsService = (
  initial: Settings = DEFAULT_SETTINGS,
): Effect.Effect<SettingsServiceApi, Schema.SchemaError> =>
  Effect.gen(function* () {
    const initialSettings = yield* Effect.fromResult(decodeSettings(initial))
    const state = yield* Ref.make(initialSettings)
    const pubsub = yield* PubSub.sliding<Settings>({ capacity: SETTINGS_CHANGES_CAPACITY, replay: 0 })
    return yield* settingsServiceApi(state, pubsub)
  })

export const SettingsServiceLayer = (
  initial: Settings = DEFAULT_SETTINGS,
): Layer.Layer<SettingsService, Schema.SchemaError> =>
  Layer.effect(
    SettingsService,
    Effect.gen(function* () {
      const initialSettings = yield* Effect.fromResult(decodeSettings(initial))
      const state = yield* Ref.make(initialSettings)
      const pubsub = yield* Effect.acquireRelease(
        PubSub.sliding<Settings>({ capacity: SETTINGS_CHANGES_CAPACITY, replay: 0 }),
        (value) => PubSub.shutdown(value),
      )
      return yield* settingsServiceApi(state, pubsub)
    }),
  )
