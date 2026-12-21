import { BlockAxis, isDimension, MapId } from '@nerima-games/mc-kernel'
import type { Dimension, MapId as MapIdValue, Position } from '@nerima-games/mc-kernel'
import { Effect, Result } from 'effect'
import { decodeMapLedger, MAP_PIXELS, MAP_SIDE, MAX_MAPS, MapLedgerSchema, MapPixels, snapshotMapLedger, viewMap } from '../domain/map-data.js'
import type { MapLedger, MapRecord, MapSnapshot, MapView } from '../domain/map-data.js'
import type { MapColorPort, MapSurfacePort } from '../domain/map-surface.js'
import type { ReplicatedOwnerId } from './replicated-state.js'
import { WorldCommitCoordinator } from './world-commit-coordinator.js'
import type { ReplicatedOwnerRegistration } from './world-commit-coordinator.js'
import type { WorldCommitPlanFragment, WorldCommitPlanSnapshot } from './world-commit-plan.js'

export type MapError = Readonly<{ kind: 'invalid' | 'not-found' | 'unavailable' | 'conflict' }>
export type MapLocation = Readonly<{ dimension: Dimension; position: Position }>
export type MapServiceApi = Readonly<{
  planCreate: (snapshot: WorldCommitPlanSnapshot<MapLedger>, input: MapLocation) => Effect.Effect<WorldCommitPlanFragment<MapIdValue>, MapError>
  planExplore: (snapshot: WorldCommitPlanSnapshot<MapLedger>, id: MapIdValue, input: MapLocation) => Effect.Effect<WorldCommitPlanFragment<void>, MapError>
  explore: (id: MapIdValue, input: MapLocation) => Effect.Effect<void, MapError, WorldCommitCoordinator>
  get: (id: MapIdValue) => Effect.Effect<MapView, MapError, WorldCommitCoordinator>
  snapshot: Effect.Effect<MapSnapshot, MapError, WorldCommitCoordinator>
}>

const invalid: MapError = { kind: 'invalid' }
const notFound: MapError = { kind: 'not-found' }
const unavailable: MapError = { kind: 'unavailable' }
const conflict: MapError = { kind: 'conflict' }

export const makeMapLedgerRegistration = (ownerId: ReplicatedOwnerId, initial?: unknown): Result.Result<ReplicatedOwnerRegistration<typeof MapLedgerSchema>, MapError> => {
  const ledger = initial === undefined ? { nextId: MapId(1), maps: [] } : decodeMapLedger(initial)
  return ledger === null ? Result.fail(invalid) : Result.succeed({ ownerId, schema: MapLedgerSchema, initialState: ledger })
}

const validLocation = (input: MapLocation): boolean =>
  input !== null && typeof input === 'object' && isDimension(input.dimension) &&
  input.position !== null && typeof input.position === 'object' &&
  Number.isFinite(input.position.x) && Number.isFinite(input.position.y) && Number.isFinite(input.position.z) &&
  Number.isSafeInteger(Math.floor(input.position.x)) && Number.isSafeInteger(Math.floor(input.position.z))

const missesMap = (x: number, z: number): boolean => {
  const nearestX = Math.max(0, Math.min(MAP_SIDE - 1, x))
  const nearestZ = Math.max(0, Math.min(MAP_SIDE - 1, z))
  return (x - nearestX) ** 2 + (z - nearestZ) ** 2 > 64 ** 2
}

export const makeMapService = (ownerId: ReplicatedOwnerId, surface: MapSurfacePort, color: MapColorPort): Effect.Effect<MapServiceApi> => {
  const fragment = <A>(snapshot: WorldCommitPlanSnapshot<MapLedger>, result: A, ledger?: MapLedger): WorldCommitPlanFragment<A> => ({
    world: snapshot.world, expectedRevision: snapshot.expectedRevision, expectedDimensions: snapshot.expectedDimensions,
    changes: ledger === undefined ? [] : [{ ownerId, state: ledger }], result, postCommitEvents: [],
  })

  const planCreate: MapServiceApi['planCreate'] = (snapshot, input) => {
    if (!validLocation(input)) return Effect.fail(invalid)
    const center = {
      x: Math.floor((input.position.x + 64) / MAP_SIDE) * MAP_SIDE + MAP_SIDE / 2 - 64,
      z: Math.floor((input.position.z + 64) / MAP_SIDE) * MAP_SIDE + MAP_SIDE / 2 - 64,
    }
    if (!Number.isSafeInteger(center.x - 64) || !Number.isSafeInteger(center.x + 63) ||
        !Number.isSafeInteger(center.z - 64) || !Number.isSafeInteger(center.z + 63)) return Effect.fail(invalid)
    if (snapshot.state.maps.length >= MAX_MAPS || snapshot.state.nextId >= Number.MAX_SAFE_INTEGER) return Effect.fail(unavailable)
    const id = MapId(snapshot.state.nextId)
    const map: MapRecord = { id, dimension: input.dimension,
      center: { x: BlockAxis(center.x), z: BlockAxis(center.z) }, scale: 0, pixels: MapPixels(new Uint8Array(MAP_PIXELS)) }
    const ledger = { nextId: MapId(snapshot.state.nextId + 1), maps: [...snapshot.state.maps, map] }
    return Effect.succeed(fragment(snapshot, id, ledger))
  }

  const planExplore: MapServiceApi['planExplore'] = (snapshot, id, input) => Effect.gen(function* () {
    if (!MapId.is(id) || id < 1 || !validLocation(input)) return yield* Effect.fail(invalid)
    const map = snapshot.state.maps.find((entry) => entry.id === id)
    if (map === undefined) return yield* Effect.fail(notFound)
    if (map.dimension !== input.dimension) return yield* Effect.fail(invalid)
    const width = 2 ** map.scale
    const playerX = Math.floor((input.position.x - map.center.x) / width) + MAP_SIDE / 2
    const playerZ = Math.floor((input.position.z - map.center.z) / width) + MAP_SIDE / 2
    if (missesMap(playerX, playerZ)) return fragment(snapshot, undefined)
    const pixels = map.pixels.slice()
    let changed = false
    for (let z = Math.max(0, playerZ - 64); z <= Math.min(MAP_SIDE - 1, playerZ + 64); z++) {
      for (let x = Math.max(0, playerX - 64); x <= Math.min(MAP_SIDE - 1, playerX + 64); x++) {
        if ((x - playerX) ** 2 + (z - playerZ) ** 2 > 64 ** 2) continue
        const blockX = map.center.x + (x - MAP_SIDE / 2) * width
        const blockZ = map.center.z + (z - MAP_SIDE / 2) * width
        if (!BlockAxis.is(blockX) || !BlockAxis.is(blockZ)) return yield* Effect.fail(invalid)
        const column = yield* surface.readColumn(map.dimension, BlockAxis(blockX), BlockAxis(blockZ)).pipe(
          Effect.mapError(() => unavailable),
        )
        if (column.kind !== 'surface') continue
        const palette = color(column.block)
        if (palette === null) continue
        if (!Number.isInteger(palette) || palette < 1 || palette > 255) return yield* Effect.fail(invalid)
        const index = z * MAP_SIDE + x
        if (pixels[index] !== palette) {
          pixels[index] = palette
          changed = true
        }
      }
    }
    if (!changed) return fragment(snapshot, undefined)
    const maps = snapshot.state.maps.map((entry) => entry.id === id ? { ...entry, pixels: MapPixels(pixels) } : entry)
    return fragment(snapshot, undefined, { ...snapshot.state, maps })
  })

  return Effect.succeed({
    planCreate,
    planExplore,
    explore: (id, input) => Effect.gen(function* () {
      const coordinator = yield* WorldCommitCoordinator
      for (let attempt = 0; attempt < 4; attempt++) {
        const current = yield* coordinator.snapshot(ownerId, MapLedgerSchema).pipe(Effect.mapError(() => unavailable))
        const plan = yield* planExplore({ world: current.world, expectedRevision: current.revision, expectedDimensions: [], state: current.state }, id, input)
        if (plan.changes.length === 0) return
        const result = yield* Effect.result(coordinator.commit({ expectedRevision: plan.expectedRevision, expectedDimensions: plan.expectedDimensions, changes: plan.changes }))
        if (Result.isSuccess(result)) return
        if (result.failure._tag !== 'WorldRevisionConflict') return yield* Effect.fail(unavailable)
      }
      return yield* Effect.fail(conflict)
    }),
    get: (id) => Effect.gen(function* () {
      if (!MapId.is(id) || id < 1) return yield* Effect.fail(invalid)
      const coordinator = yield* WorldCommitCoordinator
      const current = yield* coordinator.snapshot(ownerId, MapLedgerSchema).pipe(Effect.mapError(() => unavailable))
      const map = current.state.maps.find((entry) => entry.id === id)
      return map === undefined ? yield* Effect.fail(notFound) : viewMap(map)
    }),
    snapshot: Effect.gen(function* () {
      const coordinator = yield* WorldCommitCoordinator
      const current = yield* coordinator.snapshot(ownerId, MapLedgerSchema).pipe(Effect.mapError(() => unavailable))
      return snapshotMapLedger(current.state)
    }),
  })
}
