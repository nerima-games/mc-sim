import { describe, expect, it } from '@effect/vitest'
import { BlockAxis, BlockId, MapId, PositionAxis, WorldIdSchema } from '@nerima-games/mc-kernel'
import { Effect, Layer, Result, Schema } from 'effect'
import { makeMapLedgerRegistration, makeMapService } from '../src/application/map-service'
import { PlayerStorageSnapshotSchema } from '../src/application/container-service'
import { ReplicatedOwnerIdSchema } from '../src/application/replicated-state'
import { makeWorldCommitCoordinator, ReplicatedOwnerUnknown, WorldCommitCoordinator } from '../src/application/world-commit-coordinator'
import { mergeWorldCommitPlans } from '../src/application/world-commit-plan'
import { MAP_PIXELS, MAX_MAPS, MapLedgerSchema, MapPixels, snapshotMapLedger } from '../src/domain/map-data'
import type { MapLedger } from '../src/domain/map-data'
import type { MapColorPort, MapSurfacePort } from '../src/domain/map-surface'
import * as Inventory from '../src/domain/inventory'
import * as PlayerStorage from '../src/domain/player-storage'

const must = <A, E>(result: Result.Result<A, E>): A => {
  if (Result.isFailure(result)) throw result.failure
  return result.success
}
const mapsOwner = Schema.decodeUnknownSync(ReplicatedOwnerIdSchema)('test:maps')
const inventoryOwner = Schema.decodeUnknownSync(ReplicatedOwnerIdSchema)('test:inventory')
const world = Schema.decodeUnknownSync(WorldIdSchema)('map-service-test')
const location = (x: number, z: number) => ({ dimension: 'overworld' as const,
  position: { x: PositionAxis(x), y: PositionAxis(64), z: PositionAxis(z) } })
const empty: MapSurfacePort = { readColumn: () => Effect.succeed({ kind: 'unloaded' }) }
const surface: MapSurfacePort = { readColumn: (_dimension, x, z) => Effect.succeed(
  x === -1 && z === -1 ? { kind: 'surface', y: BlockAxis(64), block: BlockId(1) } :
    x === -2 && z === -1 ? { kind: 'empty' } : { kind: 'unloaded' },
) }

const fixture = (source: MapSurfacePort = empty, color: MapColorPort = () => null, initial?: unknown) => Effect.gen(function* () {
  const inventory = must(Inventory.addItem(Inventory.emptyInventory(), 'map', 1)).inventory
  const coordinator = yield* makeWorldCommitCoordinator({ world, owners: [
    must(makeMapLedgerRegistration(mapsOwner, initial)),
    { ownerId: inventoryOwner, schema: PlayerStorageSnapshotSchema, initialState: PlayerStorage.storageFromInventory(inventory) },
  ] })
  const service = yield* makeMapService(mapsOwner, source, color)
  return { coordinator, service, layer: Layer.succeed(WorldCommitCoordinator, coordinator) }
})
const mapSnapshot = (coordinator: Effect.Success<ReturnType<typeof fixture>>['coordinator']) =>
  Effect.map(coordinator.snapshot(mapsOwner, MapLedgerSchema), (snapshot) => ({
    world: snapshot.world, expectedRevision: snapshot.revision, expectedDimensions: [], state: snapshot.state,
  }))
const inventoryPlan = (snapshot: { world: typeof world; revision: Effect.Success<ReturnType<typeof mapSnapshot>>['expectedRevision']; state: PlayerStorage.PlayerStorage }) => {
  const removed = must(Inventory.removeItemAt(snapshot.state.inventory, 0, 'map', 1)).inventory
  return {
    world: snapshot.world, expectedRevision: snapshot.revision, expectedDimensions: [],
    changes: [{ ownerId: inventoryOwner, state: must(PlayerStorage.withInventory(snapshot.state, removed)) }],
    result: undefined, postCommitEvents: [],
  }
}
const create = (f: Effect.Success<ReturnType<typeof fixture>>, x = 0, z = 0) => Effect.gen(function* () {
  const plan = yield* f.service.planCreate(yield* mapSnapshot(f.coordinator), location(x, z))
  yield* f.coordinator.commit({ expectedRevision: plan.expectedRevision, expectedDimensions: plan.expectedDimensions, changes: plan.changes })
  return plan.result
})

describe('map service', () => {
  it.effect('commits the map and inventory together and exposes only committed owner state', () => Effect.gen(function* () {
    const f = yield* fixture()
    const second = yield* makeMapService(mapsOwner, empty, () => null)
    const map = yield* mapSnapshot(f.coordinator)
    const inventory = yield* f.coordinator.snapshot(inventoryOwner, PlayerStorageSnapshotSchema)
    const plan = yield* f.service.planCreate(map, location(-1, -1))
    expect((yield* f.coordinator.snapshot(mapsOwner, MapLedgerSchema)).state.maps).toHaveLength(0)
    expect((yield* f.coordinator.snapshot(inventoryOwner, PlayerStorageSnapshotSchema)).state.inventory.slots[0]?.item).toBe('map')
    yield* f.coordinator.commit(must(mergeWorldCommitPlans([plan, inventoryPlan(inventory)])))
    expect((yield* f.coordinator.snapshot(inventoryOwner, PlayerStorageSnapshotSchema)).state.inventory.slots[0]).toBeUndefined()
    expect((yield* Effect.provide(second.get(plan.result), f.layer)).center).toEqual({ x: 0, z: 0 })
    expect((yield* Effect.provide(f.service.snapshot, f.layer)).maps).toHaveLength(1)
  }))

  it.effect('rejects a stale combined commit without consuming or allocating', () => Effect.gen(function* () {
    const f = yield* fixture()
    const map = yield* mapSnapshot(f.coordinator)
    const inventory = yield* f.coordinator.snapshot(inventoryOwner, PlayerStorageSnapshotSchema)
    const plan = yield* f.service.planCreate(map, location(0, 0))
    const request = must(mergeWorldCommitPlans([plan, inventoryPlan(inventory)]))
    yield* f.coordinator.commit({ expectedRevision: map.expectedRevision, expectedDimensions: [], changes: [
      { ownerId: inventoryOwner, state: inventory.state },
    ] })
    const result = yield* Effect.result(f.coordinator.commit(request))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure._tag).toBe('WorldRevisionConflict')
    expect((yield* f.coordinator.snapshot(mapsOwner, MapLedgerSchema)).state).toEqual(map.state)
    expect((yield* f.coordinator.snapshot(inventoryOwner, PlayerStorageSnapshotSchema)).state).toEqual(inventory.state)
  }))

  it.effect('allocates distinct IDs after a concurrent creation conflict', () => Effect.gen(function* () {
    const f = yield* fixture()
    const snapshot = yield* mapSnapshot(f.coordinator)
    const a = yield* f.service.planCreate(snapshot, location(0, 0))
    const b = yield* f.service.planCreate(snapshot, location(0, 0))
    const results = yield* Effect.all([a, b].map((plan) => Effect.result(f.coordinator.commit({
      expectedRevision: plan.expectedRevision, expectedDimensions: plan.expectedDimensions, changes: plan.changes,
    }))), { concurrency: 'unbounded' })
    expect(results.filter(Result.isSuccess)).toHaveLength(1)
    expect(results.filter(Result.isFailure)).toHaveLength(1)
    const next = yield* create(f)
    expect(next).not.toBe(a.result)
    expect((yield* mapSnapshot(f.coordinator)).state.maps.map((map) => map.id)).toEqual([a.result, next])
  }))

  it.effect('rejects creation at the limit without consuming inventory', () => Effect.gen(function* () {
    const f = yield* fixture()
    const first = yield* f.service.planCreate(yield* mapSnapshot(f.coordinator), location(0, 0))
    const template = (first.changes[0]!.state as MapLedger).maps[0]!
    const full: MapLedger = { nextId: MapId(MAX_MAPS + 1), maps: Array.from({ length: MAX_MAPS }, (_, i) => ({ ...template, id: MapId(i + 1) })) }
    const before = yield* f.coordinator.snapshot(inventoryOwner, PlayerStorageSnapshotSchema)
    const snapshot = yield* mapSnapshot(f.coordinator)
    yield* f.coordinator.commit({ expectedRevision: snapshot.expectedRevision, expectedDimensions: [], changes: [{ ownerId: mapsOwner, state: full }] })
    const result = yield* Effect.result(f.service.planCreate(yield* mapSnapshot(f.coordinator), location(0, 0)))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure.kind).toBe('unavailable')
    expect((yield* f.coordinator.snapshot(inventoryOwner, PlayerStorageSnapshotSchema)).state).toEqual(before.state)
    expect((yield* mapSnapshot(f.coordinator)).state).toEqual(full)
  }))

  it.effect('explores and commits with a full ledger', () => Effect.gen(function* () {
    const f = yield* fixture(surface, () => 7)
    const first = yield* f.service.planCreate(yield* mapSnapshot(f.coordinator), location(0, 0))
    const template = (first.changes[0]!.state as MapLedger).maps[0]!
    const full: MapLedger = { nextId: MapId(MAX_MAPS + 1), maps: Array.from({ length: MAX_MAPS }, (_, i) => ({
      ...template, id: MapId(i + 1), pixels: MapPixels(new Uint8Array(MAP_PIXELS)),
    })) }
    yield* f.coordinator.commit({ expectedRevision: first.expectedRevision, expectedDimensions: [], changes: [{ ownerId: mapsOwner, state: full }] })
    yield* Effect.provide(f.service.explore(MapId(1), location(0, 0)), f.layer)
    expect((yield* Effect.provide(f.service.get(MapId(1)), f.layer)).pixels.filter((pixel) => pixel === 7)).toHaveLength(1)
  }))

  it.effect('round-trips v1 snapshots and rejects invalid or unknown versions', () => Effect.gen(function* () {
    const f = yield* fixture(surface, () => 7)
    const id = yield* create(f, -1, -1)
    yield* Effect.provide(f.service.explore(id, location(-1, -1)), f.layer)
    const saved = yield* Effect.provide(f.service.snapshot, f.layer)
    const restored = yield* fixture(empty, () => null, saved)
    expect(yield* Effect.provide(restored.service.snapshot, restored.layer)).toEqual(saved)
    expect(yield* Effect.provide(restored.service.get(id), restored.layer)).toEqual(yield* Effect.provide(f.service.get(id), f.layer))
    expect(Result.isFailure(makeMapLedgerRegistration(mapsOwner, { ...saved, version: 2 }))).toBe(true)
    expect(Result.isFailure(makeMapLedgerRegistration(mapsOwner, { ...saved, maps: [{ ...saved.maps[0], pixels: 'bad' }] }))).toBe(true)
  }))

  it.effect('explores pixels without mutating the old snapshot and skips unchanged commits', () => Effect.gen(function* () {
    const f = yield* fixture(surface, () => 7)
    const id = yield* create(f, -1, -1)
    const before = yield* mapSnapshot(f.coordinator)
    const plan = yield* f.service.planExplore(before, id, location(-1, -1))
    expect(before.state.maps[0]!.pixels.every((pixel) => pixel === 0)).toBe(true)
    expect(plan.changes).toHaveLength(1)
    yield* f.coordinator.commit({ expectedRevision: plan.expectedRevision, expectedDimensions: plan.expectedDimensions, changes: plan.changes })
    const view = yield* Effect.provide(f.service.get(id), f.layer)
    expect(view.pixels.filter((pixel) => pixel === 7)).toHaveLength(1)
    expect(view.pixels.filter((pixel) => pixel === null)).toHaveLength(16383)
    const revision = yield* f.coordinator.revision
    yield* Effect.provide(f.service.explore(id, location(-1, -1)), f.layer)
    yield* Effect.provide(f.service.explore(id, location(1000, 1000)), f.layer)
    expect(yield* f.coordinator.revision).toBe(revision)
    const unchanged = yield* f.service.planExplore(yield* mapSnapshot(f.coordinator), id, location(-1, -1))
    expect(unchanged.changes).toHaveLength(0)
  }))

  it.effect('handles invalid input, failed reads and invalid colors without publishing', () => Effect.gen(function* () {
    const failed: MapSurfacePort = { readColumn: () => Effect.fail({ kind: 'unavailable' }) }
    const f = yield* fixture(failed, () => 1)
    const snapshot = yield* mapSnapshot(f.coordinator)
    for (const input of [null, { ...location(0, 0), position: null }, location(Number.MAX_SAFE_INTEGER, 0)]) {
      expect(Result.isFailure(yield* Effect.result(f.service.planCreate(snapshot, input as never)))).toBe(true)
    }
    expect(Result.isFailure(yield* Effect.result(Effect.provide(f.service.get(MapId(1)), f.layer)))).toBe(true)
    const id = yield* create(f)
    expect(Result.isFailure(yield* Effect.result(Effect.provide(f.service.explore(MapId(0), location(0, 0)), f.layer)))).toBe(true)
    expect(Result.isFailure(yield* Effect.result(Effect.provide(f.service.explore(MapId(2), location(0, 0)), f.layer)))).toBe(true)
    expect(Result.isFailure(yield* Effect.result(Effect.provide(f.service.explore(id, { ...location(0, 0), dimension: 'nether' }), f.layer)))).toBe(true)
    const before = yield* mapSnapshot(f.coordinator)
    const result = yield* Effect.result(Effect.provide(f.service.explore(id, location(0, 0)), f.layer))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure.kind).toBe('unavailable')
    const invalidColor = yield* makeMapService(mapsOwner, surface, () => 256)
    expect(Result.isFailure(yield* Effect.result(invalidColor.planExplore(before, id, location(-1, -1))))).toBe(true)
    expect((yield* mapSnapshot(f.coordinator)).state).toEqual(before.state)
  }))

  it.effect('does not paint unmapped colors or advance the revision', () => Effect.gen(function* () {
    const f = yield* fixture(surface, () => null)
    const id = yield* create(f)
    const revision = yield* f.coordinator.revision
    yield* Effect.provide(f.service.explore(id, location(-1, -1)), f.layer)
    expect(yield* f.coordinator.revision).toBe(revision)
    expect((yield* Effect.provide(f.service.get(id), f.layer)).pixels.every((pixel) => pixel === null)).toBe(true)
  }))

  it.effect('reports unavailable when exploration cannot read its owner', () => Effect.gen(function* () {
    const f = yield* fixture(surface, () => 7)
    const id = yield* create(f)
    const missingOwner = Schema.decodeUnknownSync(ReplicatedOwnerIdSchema)('test:missing-maps')
    const missing = yield* makeMapService(missingOwner, surface, () => 7)
    const result = yield* Effect.result(Effect.provide(missing.explore(id, location(-1, -1)), f.layer))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure.kind).toBe('unavailable')
  }))

  it.effect('reports unavailable when get cannot read its owner', () => Effect.gen(function* () {
    const f = yield* fixture()
    const missingOwner = Schema.decodeUnknownSync(ReplicatedOwnerIdSchema)('test:missing-maps')
    const missing = yield* makeMapService(missingOwner, empty, () => null)
    const result = yield* Effect.result(Effect.provide(missing.get(MapId(1)), f.layer))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure.kind).toBe('unavailable')
  }))

  it.effect('reports unavailable when snapshot cannot read its owner', () => Effect.gen(function* () {
    const f = yield* fixture()
    const missingOwner = Schema.decodeUnknownSync(ReplicatedOwnerIdSchema)('test:missing-maps')
    const missing = yield* makeMapService(missingOwner, empty, () => null)
    const result = yield* Effect.result(Effect.provide(missing.snapshot, f.layer))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure.kind).toBe('unavailable')
  }))

  it.effect('rejects an invalid map ID before reading its owner', () => Effect.gen(function* () {
    const f = yield* fixture()
    const invalidId = yield* Effect.result(Effect.provide(f.service.get(MapId(0)), f.layer))
    expect(Result.isFailure(invalidId)).toBe(true)
    if (Result.isFailure(invalidId)) expect(invalidId.failure.kind).toBe('invalid')
  }))

  it.effect('reports a non-retryable commit failure without publishing pixels', () => Effect.gen(function* () {
    const f = yield* fixture(surface, () => 7)
    const id = yield* create(f)
    const failing = { ...f.coordinator, commit: () => Effect.fail(new ReplicatedOwnerUnknown({ ownerId: mapsOwner })) }
    const before = yield* mapSnapshot(f.coordinator)
    const result = yield* Effect.result(Effect.provide(f.service.explore(id, location(-1, -1)), Layer.succeed(WorldCommitCoordinator, failing)))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure.kind).toBe('unavailable')
    expect((yield* mapSnapshot(f.coordinator)).state).toEqual(before.state)
  }))

  it('rejects malformed in-memory map records at the owner boundary', () => {
    const record = { id: 1, dimension: 'overworld', center: { x: 0, z: 0 }, scale: 0, pixels: new Uint8Array(MAP_PIXELS) }
    const invalidRecords = [
      null, { ...record, id: 0 }, { ...record, dimension: 'invalid' },
      { ...record, center: null }, { ...record, scale: 5 },
      { ...record, pixels: [] }, { ...record, pixels: new Uint8Array(1) },
    ]
    for (const map of invalidRecords) {
      expect(Result.isFailure(Schema.decodeUnknownResult(MapLedgerSchema)({ nextId: 2, maps: [map] }))).toBe(true)
    }
    expect(Result.isFailure(Schema.decodeUnknownResult(MapLedgerSchema)({ nextId: 2, maps: [record, record] }))).toBe(true)
  })

  it.effect('explores a column near a player outside the map', () => Effect.gen(function* () {
    const edge: MapSurfacePort = { readColumn: (_dimension, x, z) => Effect.succeed(
      x === 63 && z === 0 ? { kind: 'surface', y: BlockAxis(64), block: BlockId(1) } : { kind: 'unloaded' },
    ) }
    const f = yield* fixture(edge, () => 7)
    const id = yield* create(f)
    yield* Effect.provide(f.service.explore(id, location(64, 0)), f.layer)
    expect((yield* Effect.provide(f.service.get(id), f.layer)).pixels[64 * 128 + 127]).toBe(7)
  }))

  it.effect('retries revision conflicts four times without publishing pixels', () => Effect.gen(function* () {
    let reads = 0
    const f = yield* fixture()
    const changing: MapSurfacePort = { readColumn: (_dimension, x, z) => Effect.gen(function* () {
      if (reads++ % 12851 === 0) {
        const inventory = yield* f.coordinator.snapshot(inventoryOwner, PlayerStorageSnapshotSchema).pipe(
          Effect.mapError(() => ({ kind: 'unavailable' } as const)),
        )
        yield* f.coordinator.commit({ expectedRevision: inventory.revision, expectedDimensions: [],
          changes: [{ ownerId: inventoryOwner, state: inventory.state }] }).pipe(
          Effect.mapError(() => ({ kind: 'unavailable' } as const)),
        )
      }
      return x === 0 && z === 0
        ? { kind: 'surface' as const, y: BlockAxis(64), block: BlockId(1) }
        : { kind: 'unloaded' as const }
    }) }
    const service = yield* makeMapService(mapsOwner, changing, () => 7)
    const id = yield* create(f)
    const result = yield* Effect.result(Effect.provide(service.explore(id, location(0, 0)), f.layer))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure.kind).toBe('conflict')
    expect(reads).toBe(4 * 12851)
    expect((yield* Effect.provide(service.get(id), f.layer)).pixels.every((pixel) => pixel === null)).toBe(true)
  }))

  it.effect('rejects overflow while exploring a restored map', () => Effect.gen(function* () {
    const pixels = MapPixels(new Uint8Array(MAP_PIXELS))
    const initial = snapshotMapLedger({ nextId: MapId(2), maps: [{ id: MapId(1), dimension: 'overworld',
      center: { x: BlockAxis(Number.MIN_SAFE_INTEGER), z: BlockAxis(0) }, scale: 4, pixels }] })
    const f = yield* fixture(empty, () => null, initial)
    const result = yield* Effect.result(Effect.provide(f.service.explore(MapId(1), location(Number.MIN_SAFE_INTEGER, 0)), f.layer))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure.kind).toBe('invalid')
  }))
})
