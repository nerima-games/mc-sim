import { Effect, Ref } from 'effect'
import { decodeWorldSpawnSnapshot, isWorldSpawn, unknownWorldSpawnSnapshot } from '../domain/world-spawn.js'
import type { WorldSpawn, WorldSpawnSnapshot } from '../domain/world-spawn.js'

export type SpawnUnavailable = Readonly<{ kind: 'unknown' }>
export type WorldSpawnError = Readonly<{ kind: 'invalid' | 'conflict' }>

export type WorldSpawnServiceApi = Readonly<{
  getWorldSpawn: () => Effect.Effect<WorldSpawn, SpawnUnavailable>
  recordGeneratedSpawn: (spawn: WorldSpawn) => Effect.Effect<void, WorldSpawnError>
  snapshot: Effect.Effect<WorldSpawnSnapshot>
  restore: (value: unknown) => Effect.Effect<void, WorldSpawnError>
}>

const invalid: WorldSpawnError = { kind: 'invalid' }
const conflict: WorldSpawnError = { kind: 'conflict' }
const unavailable: SpawnUnavailable = { kind: 'unknown' }

const copySpawn = (spawn: WorldSpawn): WorldSpawn => ({
  dimension: spawn.dimension,
  position: { x: spawn.position.x, y: spawn.position.y, z: spawn.position.z },
})

const knownSnapshot = (spawn: WorldSpawn): WorldSpawnSnapshot => ({
  version: 1,
  kind: 'known',
  ...copySpawn(spawn),
})

export const makeWorldSpawnService = (): Effect.Effect<WorldSpawnServiceApi> =>
  Effect.map(Ref.make<WorldSpawnSnapshot>(unknownWorldSpawnSnapshot()), (state) => ({
    getWorldSpawn: () => Effect.flatMap(Ref.get(state), (current) =>
      current.kind === 'unknown' ? Effect.fail(unavailable) : Effect.succeed(copySpawn(current))),
    recordGeneratedSpawn: (spawn) => Effect.suspend((): Effect.Effect<void, WorldSpawnError> => {
      if (!isWorldSpawn(spawn)) return Effect.fail(invalid)
      const snapshot = knownSnapshot(spawn)
      return Effect.flatMap(
        Ref.modify(state, (current): readonly [boolean, WorldSpawnSnapshot] =>
          current.kind === 'unknown' ? [true, snapshot] : [false, current]),
        (recorded) => recorded ? Effect.void : Effect.fail(conflict),
      )
    }),
    snapshot: Effect.flatMap(Ref.get(state), (current) =>
      current.kind === 'unknown' ? Effect.succeed(unknownWorldSpawnSnapshot()) : Effect.succeed(knownSnapshot(current))),
    restore: (value) => {
      const snapshot = decodeWorldSpawnSnapshot(value)
      return snapshot === null ? Effect.fail(invalid) : Effect.asVoid(Ref.set(state, snapshot))
    },
  }))
