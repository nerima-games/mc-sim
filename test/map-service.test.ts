import { describe, expect, it } from '@effect/vitest'
import { BlockAxis, BlockId, MapId, PositionAxis } from '@nerima-games/mc-kernel'
import { Effect, Result } from 'effect'
import { makeMapService } from '../src/application/map-service'
import type { MapServiceApi } from '../src/application/map-service'
import type { MapSurfacePort } from '../src/domain/map-surface'

const location = (x: number, z: number) => ({ dimension: 'overworld' as const,
  position: { x: PositionAxis(x), y: PositionAxis(64), z: PositionAxis(z) } })
const empty: MapSurfacePort = { readColumn: () => Effect.succeed({ kind: 'unloaded' }) }

describe('map service', () => {
  it.effect('explores loaded columns, retains unexplored pixels and shares IDs', () => Effect.gen(function* () {
    const surface: MapSurfacePort = { readColumn: (_dimension, x, z) => Effect.succeed(
      x === -1 && z === -1 ? { kind: 'surface', y: BlockAxis(64), block: BlockId(1) } :
        x === -2 && z === -1 ? { kind: 'empty' } : { kind: 'unloaded' },
    ) }
    const service = yield* makeMapService(surface, () => 7)
    const id = yield* service.create(location(-1, -1))
    yield* service.explore(id, location(-1, -1))
    const first = yield* service.get(id)
    const copy = yield* service.get(MapId(id))
    expect(first.center).toEqual({ x: 0, z: 0 })
    expect(first.pixels.filter((pixel) => pixel === 7)).toHaveLength(1)
    expect(first.pixels).toEqual(copy.pixels)
    expect(first.pixels.filter((pixel) => pixel === null)).toHaveLength(16383)
    const snapshot = yield* service.snapshot
    const restored = yield* makeMapService(empty, () => null)
    yield* restored.restore(snapshot)
    expect(yield* restored.get(id)).toEqual(first)
  }))

  it.effect('rejects invalid input and restores atomically', () => Effect.gen(function* () {
    const service = yield* makeMapService(empty, () => null)
    const id = yield* service.create(location(1, 1))
    const before = yield* service.snapshot
    expect(Result.isFailure(yield* Effect.result(service.restore({ ...before, version: 2 })))).toBe(true)
    expect(yield* service.snapshot).toEqual(before)
    expect(Result.isFailure(yield* Effect.result(service.explore(id, { ...location(1, 1), dimension: 'nether' })))).toBe(true)
    expect(Result.isFailure(yield* Effect.result(service.get(MapId(0))))).toBe(true)
    yield* service.explore(id, location(1000, 1000))
    expect(yield* service.snapshot).toEqual(before)
  }))

  it.effect('explores pixels near a player just outside the map', () => Effect.gen(function* () {
    const surface: MapSurfacePort = { readColumn: (_dimension, x, z) => Effect.succeed(
      x === 63 && z === 0 ? { kind: 'surface', y: BlockAxis(64), block: BlockId(1) } : { kind: 'unloaded' },
    ) }
    const service = yield* makeMapService(surface, () => 7)
    const id = yield* service.create(location(0, 0))
    yield* service.explore(id, location(64, 0))
    expect((yield* service.get(id)).pixels[64 * 128 + 127]).toBe(7)
  }))

  it.effect('does not read or advance the generation when the circle misses the map', () => Effect.gen(function* () {
    let service: MapServiceApi
    let reads = 0
    let id: MapId
    const surface: MapSurfacePort = { readColumn: () => Effect.gen(function* () {
      if (reads++ === 0) {
        const before = yield* service.snapshot
        yield* service.explore(id, location(129, 0)).pipe(Effect.mapError(() => ({ kind: 'unavailable' } as const)))
        yield* service.explore(id, location(110, 110)).pipe(Effect.mapError(() => ({ kind: 'unavailable' } as const)))
        expect(reads).toBe(1)
        expect(yield* service.snapshot).toEqual(before)
      }
      return { kind: 'unloaded' } as const
    }) }
    service = yield* makeMapService(surface, () => null)
    id = yield* service.create(location(0, 0))
    yield* service.explore(id, location(0, 0))
    expect(reads).toBe(12851)
  }))

  it.effect('returns unavailable at the world map limit', () => Effect.gen(function* () {
    const service = yield* makeMapService(empty, () => null)
    for (let index = 0; index < 1024; index++) yield* service.create(location(0, 0))
    const result = yield* Effect.result(service.create(location(0, 0)))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure.kind).toBe('unavailable')
  }))

  it.effect('allocates distinct IDs for concurrent requests', () => Effect.gen(function* () {
    const service = yield* makeMapService(empty, () => null)
    const results = yield* Effect.all(
      Array.from({ length: 128 }, () => Effect.result(service.create(location(0, 0)))),
      { concurrency: 'unbounded' },
    )
    const ids = results.filter(Result.isSuccess).map((result) => result.success)
    expect(new Set(ids).size).toBe(ids.length)
    expect(results.every((result) => Result.isSuccess(result) || result.failure.kind === 'conflict')).toBe(true)
    expect((yield* service.snapshot).maps).toHaveLength(ids.length)
  }))

  it.effect('rejects invalid locations, missing maps and failed surface reads', () => Effect.gen(function* () {
    const surface: MapSurfacePort = { readColumn: () => Effect.fail({ kind: 'unavailable' }) }
    const service = yield* makeMapService(surface, () => 1)
    expect(Result.isFailure(yield* Effect.result(service.create(null as never)))).toBe(true)
    expect(Result.isFailure(yield* Effect.result(service.create({ ...location(0, 0), position: null } as never)))).toBe(true)
    expect(Result.isFailure(yield* Effect.result(service.create(location(Number.MAX_SAFE_INTEGER, 0))))).toBe(true)
    expect(Result.isFailure(yield* Effect.result(service.get(MapId(1))))).toBe(true)
    expect(Result.isFailure(yield* Effect.result(service.explore(MapId(0), location(0, 0))))).toBe(true)
    expect(Result.isFailure(yield* Effect.result(service.explore(MapId(1), location(0, 0))))).toBe(true)
    const id = yield* service.create(location(0, 0))
    const before = yield* service.snapshot
    const result = yield* Effect.result(service.explore(id, location(0, 0)))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure.kind).toBe('unavailable')
    expect(yield* service.snapshot).toEqual(before)
  }))

  it.effect('rejects invalid colors without installing partial exploration', () => Effect.gen(function* () {
    const surface: MapSurfacePort = { readColumn: () => Effect.succeed({ kind: 'surface', y: BlockAxis(64), block: BlockId(1) }) }
    const service = yield* makeMapService(surface, () => 256)
    const id = yield* service.create(location(0, 0))
    const before = yield* service.snapshot
    const result = yield* Effect.result(service.explore(id, location(0, 0)))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure.kind).toBe('invalid')
    expect(yield* service.snapshot).toEqual(before)
  }))

  it.effect('does not paint columns without a mapped color', () => Effect.gen(function* () {
    const surface: MapSurfacePort = { readColumn: () => Effect.succeed({ kind: 'surface', y: BlockAxis(64), block: BlockId(1) }) }
    const service = yield* makeMapService(surface, () => null)
    const id = yield* service.create(location(0, 0))
    yield* service.explore(id, location(0, 0))
    expect((yield* service.get(id)).pixels.every((pixel) => pixel === null)).toBe(true)
  }))

  it.effect('rejects a restored map whose sampled coordinates overflow', () => Effect.gen(function* () {
    const service = yield* makeMapService(empty, () => null)
    const id = yield* service.create(location(0, 0))
    const snapshot = yield* service.snapshot
    const map = snapshot.maps[0]!
    yield* service.restore({ ...snapshot, maps: [{ ...map, center: { x: Number.MIN_SAFE_INTEGER, z: 0 }, scale: 4 }] })
    const result = yield* Effect.result(service.explore(id, location(Number.MIN_SAFE_INTEGER, 0)))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure.kind).toBe('invalid')
  }))

  it.effect('retries conflicts at most three times without publishing explored pixels', () => Effect.gen(function* () {
    let service: MapServiceApi
    let reads = 0
    const surface: MapSurfacePort = { readColumn: () => Effect.gen(function* () {
      if (reads++ % 12851 === 0) {
        yield* service.create(location(0, 0)).pipe(Effect.mapError(() => ({ kind: 'unavailable' } as const)))
      }
      return { kind: 'unloaded' } as const
    }) }
    service = yield* makeMapService(surface, () => 1)
    const id = yield* service.create(location(0, 0))
    const result = yield* Effect.result(service.explore(id, location(0, 0)))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure.kind).toBe('conflict')
    expect(reads).toBe(4 * 12851)
    expect((yield* service.get(id)).pixels.every((pixel) => pixel === null)).toBe(true)
  }))
})
