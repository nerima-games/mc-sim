import { BlockAxis, isDimension, MapId } from '@nerima-games/mc-kernel'
import type { Dimension, MapId as MapIdValue, Position } from '@nerima-games/mc-kernel'
import { Effect, Ref, Result } from 'effect'
import { decodeMapLedger, MAP_PIXELS, MAP_SIDE, MAX_MAPS, MapPixels, snapshotMapLedger, viewMap } from '../domain/map-data.js'
import type { MapLedger, MapRecord, MapSnapshot, MapView } from '../domain/map-data.js'
import type { MapColorPort, MapSurfacePort } from '../domain/map-surface.js'

export type MapError = Readonly<{ kind: 'invalid' | 'not-found' | 'unavailable' | 'conflict' }>
export type MapLocation = Readonly<{ dimension: Dimension; position: Position }>
export type MapServiceApi = Readonly<{
  create: (input: MapLocation) => Effect.Effect<MapIdValue, MapError>
  explore: (id: MapIdValue, input: MapLocation) => Effect.Effect<void, MapError>
  get: (id: MapIdValue) => Effect.Effect<MapView, MapError>
  snapshot: Effect.Effect<MapSnapshot>
  restore: (value: unknown) => Effect.Effect<void, MapError>
}>

type State = Readonly<{ generation: number; ledger: MapLedger }>
const invalid: MapError = { kind: 'invalid' }
const notFound: MapError = { kind: 'not-found' }
const unavailable: MapError = { kind: 'unavailable' }
const conflict: MapError = { kind: 'conflict' }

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

export const makeMapService = (surface: MapSurfacePort, color: MapColorPort): Effect.Effect<MapServiceApi> =>
  Effect.map(Ref.make<State>({ generation: 0, ledger: { nextId: MapId(1), maps: [] } }), (state) => {
    const commit = (expected: number, ledger: MapLedger): Effect.Effect<boolean> =>
      Ref.modify(state, (current): [boolean, State] => current.generation === expected
        ? [true, { generation: current.generation + 1, ledger }]
        : [false, current])

    const create = (input: MapLocation): Effect.Effect<MapIdValue, MapError> => {
      if (!validLocation(input)) return Effect.fail(invalid)
      const center = {
        x: Math.floor((input.position.x + 64) / MAP_SIDE) * MAP_SIDE + MAP_SIDE / 2 - 64,
        z: Math.floor((input.position.z + 64) / MAP_SIDE) * MAP_SIDE + MAP_SIDE / 2 - 64,
      }
      if (!Number.isSafeInteger(center.x - 64) || !Number.isSafeInteger(center.x + 63) ||
          !Number.isSafeInteger(center.z - 64) || !Number.isSafeInteger(center.z + 63)) return Effect.fail(invalid)
      return Ref.modify(state, (current): [Result.Result<MapIdValue, MapError>, State] => {
        if (current.ledger.maps.length >= MAX_MAPS || current.ledger.nextId >= Number.MAX_SAFE_INTEGER) {
          return [Result.fail(unavailable), current]
        }
        const id = MapId(current.ledger.nextId)
        const map: MapRecord = { id, dimension: input.dimension,
          center: { x: BlockAxis(center.x), z: BlockAxis(center.z) }, scale: 0, pixels: MapPixels(new Uint8Array(MAP_PIXELS)) }
        const ledger = { nextId: MapId(current.ledger.nextId + 1), maps: [...current.ledger.maps, map] }
        return [Result.succeed(id), { generation: current.generation + 1, ledger }]
      }).pipe(Effect.flatMap(Effect.fromResult))
    }

    const explore = (id: MapIdValue, input: MapLocation): Effect.Effect<void, MapError> => Effect.gen(function* () {
      if (!MapId.is(id) || id < 1 || !validLocation(input)) return yield* Effect.fail(invalid)
      for (let attempt = 0; attempt <= 3; attempt++) {
        const current = yield* Ref.get(state)
        const map = current.ledger.maps.find((entry) => entry.id === id)
        if (map === undefined) return yield* Effect.fail(notFound)
        if (map.dimension !== input.dimension) return yield* Effect.fail(invalid)
        const width = 2 ** map.scale
        const playerX = Math.floor((input.position.x - map.center.x) / width) + MAP_SIDE / 2
        const playerZ = Math.floor((input.position.z - map.center.z) / width) + MAP_SIDE / 2
        if (missesMap(playerX, playerZ)) return
        const pixels = map.pixels.slice()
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
            pixels[z * MAP_SIDE + x] = palette
          }
        }
        const maps = current.ledger.maps.map((entry) => entry.id === id ? { ...entry, pixels: MapPixels(pixels) } : entry)
        if (yield* commit(current.generation, { ...current.ledger, maps })) return
      }
      return yield* Effect.fail(conflict)
    })

    return {
      create,
      explore,
      get: (id) => Effect.flatMap(Ref.get(state), (current) => {
        if (!MapId.is(id) || id < 1) return Effect.fail(invalid)
        const map = current.ledger.maps.find((entry) => entry.id === id)
        return map === undefined ? Effect.fail(notFound) : Effect.succeed(viewMap(map))
      }),
      snapshot: Effect.map(Ref.get(state), (current) => snapshotMapLedger(current.ledger)),
      restore: (value) => {
        const ledger = decodeMapLedger(value)
        return ledger === null ? Effect.fail(invalid) : Ref.update(state, (current) => ({ generation: current.generation + 1, ledger }))
      },
    }
  })
