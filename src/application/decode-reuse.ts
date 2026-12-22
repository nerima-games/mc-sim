import { Effect, Schema } from 'effect'

type AnyCodec = Schema.Codec<any, any>

const reusableDecodes = new WeakMap<AnyCodec, WeakMap<object, unknown>>()

/**
 * Returns plain data that shares no mutable object with its input. A subtree
 * that is already frozen all the way down is returned as is.
 */
const isolate = (value: unknown): unknown => {
  if (typeof value !== 'object' || value === null) return value
  let shareable = Object.isFrozen(value)
  const isolateChild = (child: unknown): unknown => {
    const isolated = isolate(child)
    if (isolated !== child) shareable = false
    return isolated
  }
  const copy = Array.isArray(value)
    ? value.map(isolateChild)
    : Object.fromEntries(Object.entries(value).map(([key, child]) => [key, isolateChild(child)]))
  return shareable ? value : copy
}

/**
 * Lets the coordinator decode each stored owner state once with this schema.
 * Only for schemas whose decoded values are plain objects and arrays.
 */
export const reuseDecodes = <Codec extends AnyCodec>(schema: Codec): Codec => {
  reusableDecodes.set(schema, new WeakMap())
  return schema
}

/**
 * Decodes a committed owner state. The coordinator replaces a state object when
 * it changes and never mutates one, so the object itself identifies its value.
 * Failures are not remembered.
 */
export const decodeOwnerState = <Codec extends AnyCodec>(
  schema: Codec,
  state: unknown,
): Effect.Effect<Codec['Type'], Schema.SchemaError, Codec['DecodingServices']> =>
  Effect.suspend(() => {
    const decodedByState = reusableDecodes.get(schema)
    if (decodedByState === undefined || typeof state !== 'object' || state === null) {
      return Schema.decodeUnknownEffect(schema)(state)
    }
    if (decodedByState.has(state)) return Effect.succeed(isolate(decodedByState.get(state)))
    return Effect.map(Schema.decodeUnknownEffect(schema)(state), (decoded) => {
      const kept = isolate(decoded)
      decodedByState.set(state, kept)
      return isolate(kept)
    })
  })
