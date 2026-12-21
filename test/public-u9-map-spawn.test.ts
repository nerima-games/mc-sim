import { describe, expect, it } from '@effect/vitest'
import {
  PositionAxis,
  SaveSliceIdSchema,
  SaveVersionSchema,
  WorldIdSchema,
  itemStackFromUnknown,
} from '@nerima-games/mc-kernel'
import type { SaveSliceRegistration } from '@nerima-games/mc-kernel/domain/save-slices'
import { Effect, Layer, Result, Schema } from 'effect'
import * as PublicApi from '../src/index.js'
import type * as PublicApiTypes from '../src/index.js'
import {
  MAP_PIXELS,
  MAP_SIDE,
  MapColor,
  MapPixels,
  MapSnapshotSchema,
  MapLedgerSchema,
  ReplicatedOwnerIdSchema,
  WorldCommitCoordinator,
  WorldSpawnSnapshotSchema,
  decodeMapLedger,
  decodeWorldSpawnSnapshot,
  isWorldSpawn,
  makeMapService,
  makeMapLedgerRegistration,
  makeWorldCommitCoordinator,
  makeWorldSpawnService,
  migrateSimulationSaveV3,
  snapshotMapLedger,
  unknownWorldSpawnSnapshot,
  viewMap,
} from '../src/index.js'
import type { SimulationSaveV3Registrations, WorldSpawnError } from '../src/index.js'

const position = (x: number, y: number, z: number) => ({
  x: PositionAxis(x),
  y: PositionAxis(y),
  z: PositionAxis(z),
})

type PublishedTypes = readonly [
  PublicApiTypes.MapScale,
  PublicApiTypes.MapColor,
  PublicApiTypes.EncodedMapPixels,
  PublicApiTypes.MapPixels,
  PublicApiTypes.MapView,
  PublicApiTypes.MapRecord,
  PublicApiTypes.MapSnapshot,
  PublicApiTypes.MapLedger,
  PublicApiTypes.SurfaceColumn,
  PublicApiTypes.SurfaceError,
  PublicApiTypes.MapSurfacePort,
  PublicApiTypes.MapColorPort,
  PublicApiTypes.MapError,
  PublicApiTypes.MapLocation,
  PublicApiTypes.MapServiceApi,
  PublicApiTypes.WorldSpawn,
  PublicApiTypes.WorldSpawnSnapshot,
  PublicApiTypes.SpawnUnavailable,
  PublicApiTypes.WorldSpawnError,
  PublicApiTypes.WorldSpawnServiceApi,
]

const publishedTypes: PublishedTypes | undefined = undefined
void publishedTypes

const u9RuntimeExports = [
  'MAP_SIDE',
  'MAP_PIXELS',
  'MAX_MAPS',
  'MapColor',
  'EncodedMapPixels',
  'MapPixels',
  'snapshotMapLedger',
  'decodeMapLedger',
  'MapSnapshotSchema',
  'MapLedgerSchema',
  'viewMap',
  'makeMapService',
  'makeMapLedgerRegistration',
  'isWorldSpawn',
  'unknownWorldSpawnSnapshot',
  'decodeWorldSpawnSnapshot',
  'WorldSpawnSnapshotSchema',
  'makeWorldSpawnService',
] as const

const sliceId = (value: string) => Schema.decodeUnknownSync(SaveSliceIdSchema)(value)
const sliceVersion = (value: number) => Schema.decodeUnknownSync(SaveVersionSchema)(value)

const legacySave = {
  dimension: 'nether',
  tick: 87654,
  player: {
    position: { x: 8.25, y: -12, z: 30 },
    inventory: [{ item: 'iron_ingot', count: 2, components: null }, null],
    selectedHotbarSlot: 7,
  },
  statistics: { counters: { mined: 9 }, unlocked: ['minecraft:story/root'] },
}

describe('U9 public API integration', () => {
  it('publishes map ledger and world spawn exports from the root barrel', () => {
    for (const name of u9RuntimeExports) expect(PublicApi).toHaveProperty(name)
  })

  it.effect('creates and snapshots a map through the root barrel', () => Effect.gen(function* () {
    const ownerId = Schema.decodeUnknownSync(ReplicatedOwnerIdSchema)('test:public-maps')
    const world = Schema.decodeUnknownSync(WorldIdSchema)('public-map-world')
    const coordinator = yield* makeWorldCommitCoordinator({ world, owners: [Result.getOrThrow(makeMapLedgerRegistration(ownerId))] })
    const layer = Layer.succeed(WorldCommitCoordinator, coordinator)
    const service = yield* makeMapService(ownerId, { readColumn: () => Effect.succeed({ kind: 'unloaded' }) }, () => null)
    const current = yield* coordinator.snapshot(ownerId, MapLedgerSchema)
    const plan = yield* service.planCreate({ world, expectedRevision: current.revision, expectedDimensions: [], state: current.state }, { dimension: 'overworld', position: position(0, 64, 0) })
    yield* coordinator.commit({ expectedRevision: plan.expectedRevision, expectedDimensions: plan.expectedDimensions, changes: plan.changes })
    const view = yield* Effect.provide(service.get(plan.result), layer)
    expect(view.center).toEqual({ x: 0, z: 0 })
    expect(view.pixels).toHaveLength(MAP_PIXELS)
    expect(view.pixels.every((pixel) => pixel === null)).toBe(true)

    const snapshot = yield* Effect.provide(service.snapshot, layer)
    const ledger = decodeMapLedger(snapshot)
    expect(ledger).not.toBeNull()
    if (ledger !== null) {
      expect(snapshotMapLedger(ledger)).toEqual(snapshot)
      expect(viewMap(ledger.maps[0]!)).toEqual(view)
    }
    expect(Result.isSuccess(Schema.decodeUnknownResult(MapSnapshotSchema)(snapshot))).toBe(true)
    expect(MAP_PIXELS).toBe(MAP_SIDE * MAP_SIDE)
    expect(MapPixels.is(new Uint8Array(MAP_PIXELS))).toBe(true)
    expect(MapColor.is(1)).toBe(true)
  }))

  it.effect('records a world spawn through the root barrel', () => Effect.gen(function* () {
    const snapshot = unknownWorldSpawnSnapshot()
    expect(decodeWorldSpawnSnapshot(snapshot)).toEqual(snapshot)
    expect(Result.isSuccess(Schema.decodeUnknownResult(WorldSpawnSnapshotSchema)(snapshot))).toBe(true)
    const spawn = { dimension: 'overworld' as const, position: position(0.5, 72, -12.25) }
    expect(isWorldSpawn(spawn)).toBe(true)
    const service = yield* makeWorldSpawnService()
    expect(yield* service.snapshot).toEqual(snapshot)
    yield* service.recordGeneratedSpawn(spawn)
    expect(yield* service.getWorldSpawn()).toEqual(spawn)
  }))

  it.effect('restores legacy v3 saves with an unknown world spawn', () => Effect.gen(function* () {
    const restored: Array<readonly [string, unknown]> = []
    const worldSpawn = yield* makeWorldSpawnService()
    const existingSlice = (
      id: 'player' | 'time' | 'inventory' | 'statistics',
    ): SaveSliceRegistration<Schema.Codec<any, any>, WorldSpawnError, never> => ({
      id: sliceId(id),
      version: sliceVersion(1),
      schema: Schema.Unknown,
      snapshot: Effect.succeed(undefined),
      restore: (state: unknown) => Effect.sync(() => { restored.push([id, state]) }),
      migrations: [],
    })
    const registrations: SimulationSaveV3Registrations<WorldSpawnError, never> = {
      player: existingSlice('player'),
      time: existingSlice('time'),
      inventory: existingSlice('inventory'),
      statistics: existingSlice('statistics'),
      worldSpawn: {
        id: sliceId('worldSpawn'),
        version: sliceVersion(1),
        schema: WorldSpawnSnapshotSchema,
        snapshot: worldSpawn.snapshot,
        restore: worldSpawn.restore,
        migrations: [],
      },
    }

    const recordedSpawn = { dimension: 'overworld' as const, position: position(0.5, 72, -12.25) }
    yield* worldSpawn.recordGeneratedSpawn(recordedSpawn)
    expect(yield* worldSpawn.getWorldSpawn()).toEqual(recordedSpawn)

    yield* migrateSimulationSaveV3(legacySave, registrations, () => Effect.void)

    expect(restored.map(([id]) => id)).toEqual(['player', 'time', 'inventory', 'statistics'])
    expect(restored[0]?.[1]).toStrictEqual({
      dimension: 'nether',
      pose: { feetPosition: { x: 8.25, y: -12, z: 30 }, yawRadians: 0, pitchRadians: 0 },
    })
    expect(restored[1]?.[1]).toStrictEqual({ ticks: 87654, dayLengthTicks: 24000 })
    expect(restored[2]?.[1]).toEqual({
      inventory: {
        slots: [Result.getOrThrow(itemStackFromUnknown('iron_ingot', 2)), undefined],
      },
      selectedHotbarSlot: 7,
    })
    expect(restored[3]?.[1]).toStrictEqual({
      counters: { mined: 9 },
      unlocked: ['minecraft:story/root'],
    })

    const snapshot = yield* worldSpawn.snapshot
    expect(snapshot).toEqual({ version: 1, kind: 'unknown' })
    expect(snapshot).not.toHaveProperty('position')
    const result = yield* Effect.result(worldSpawn.getWorldSpawn())
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure).toEqual({ kind: 'unknown' })
  }))
})
