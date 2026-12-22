import { Effect, Schema } from 'effect'

type AnyCodec = Schema.Codec<any, any>

const reusableDecodes = new WeakMap<AnyCodec, WeakMap<object, unknown>>()

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null

/**
 * Returns plain data that shares no mutable object with its input. A subtree
 * that is already frozen all the way down is returned as is.
 */
const isolateObject = (value: object): object => {
  let shareable = Object.isFrozen(value)
  const isolateChild = (child: unknown): unknown => {
    const isolated = isObject(child) ? isolateObject(child) : child
    if (isolated !== child) shareable = false
    return isolated
  }
  const copy = Array.isArray(value)
    ? value.map(isolateChild)
    : Object.fromEntries(Object.entries(value).map(([key, child]) => [key, isolateChild(child)]))
  return shareable ? value : copy
}

const isolate = (value: unknown): unknown => isObject(value) ? isolateObject(value) : value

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
  const owned = isolateObject(state)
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
