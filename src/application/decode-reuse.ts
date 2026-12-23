import { Effect, Schema } from 'effect'

type AnyCodec = Schema.Codec<any, any>

const reusableDecodes = new WeakMap<AnyCodec, WeakMap<object, unknown>>()

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null

/** Objects found frozen all the way down, which therefore never need another walk. */
const deeplyFrozen = new WeakSet<object>()

const shallowCopy = (value: object): object => (Array.isArray(value) ? value.slice() : { ...value })

/**
 * Returns plain data that shares no mutable object with its input. A subtree
 * that is already frozen all the way down is returned as is.
 */
function isolate(value: object): object
function isolate(value: unknown): unknown
function isolate(value: unknown): unknown {
  if (!isObject(value) || deeplyFrozen.has(value)) return value
  let copy = Object.isFrozen(value) ? undefined : shallowCopy(value)
  for (const key of Object.keys(value)) {
    const child: unknown = Reflect.get(value, key)
    const isolated = isolate(child)
    if (isolated === child) continue
    copy ??= shallowCopy(value)
    Reflect.set(copy, key, isolated)
  }
  if (copy !== undefined) return copy
  deeplyFrozen.add(value)
  return value
}

const ownedStates = new WeakSet<object>()

/**
 * Lets the coordinator decode each stored owner state once with this schema.
 * Only for schemas whose decoded values are plain objects and arrays.
 */
export const reuseDecodes = <Codec extends AnyCodec>(schema: Codec): Codec => {
  reusableDecodes.set(schema, new WeakMap())
  return schema
}

/**
 * The value the coordinator stores for an owner registered with `ownerSchema`.
 * For a reusing schema it is a copy that never leaves the coordinator, so it
 * cannot change and the object itself identifies its value.
 */
export const ownState = (ownerSchema: AnyCodec | undefined, state: unknown): unknown => {
  if (ownerSchema === undefined || !reusableDecodes.has(ownerSchema) || !isObject(state)) return state
  const owned = isolate(state)
  ownedStates.add(owned)
  return owned
}

/** Decodes a stored owner state for a reader. Failures are not remembered. */
export const decodeOwnerState = <Codec extends AnyCodec>(
  schema: Codec,
  state: unknown,
): Effect.Effect<Codec['Type'], Schema.SchemaError, Codec['DecodingServices']> =>
  Effect.suspend(() => {
    if (!isObject(state) || !ownedStates.has(state)) return Schema.decodeUnknownEffect(schema)(state)
    const decodedByState = reusableDecodes.get(schema)
    if (decodedByState === undefined) return Schema.decodeUnknownEffect(schema)(isolate(state))
    if (decodedByState.has(state)) return Effect.succeed(isolate(decodedByState.get(state)))
    return Effect.map(Schema.decodeUnknownEffect(schema)(state), (decoded) => {
      decodedByState.set(state, decoded)
      return isolate(decoded)
    })
  })
