import { describe, expect, it } from '@effect/vitest'
import { PositionAxis } from '@nerima-games/mc-kernel'
import { Effect, Result, Schema } from 'effect'
import { makePlayerService } from '../src/application/player-service'
import { makeWorldSpawnService } from '../src/application/world-spawn-service'
import {
  decodeWorldSpawnSnapshot,
  isWorldSpawn,
  unknownWorldSpawnSnapshot,
  WorldSpawnSnapshotSchema,
} from '../src/domain/world-spawn'
import type { WorldSpawn } from '../src/domain/world-spawn'

const position = (x: number, y: number, z: number) => ({
  x: PositionAxis(x),
  y: PositionAxis(y),
  z: PositionAxis(z),
})

const spawn: WorldSpawn = { dimension: 'overworld', position: position(0.5, 72, -12.25) }
const knownSnapshot = { version: 1 as const, kind: 'known' as const, ...spawn }

describe('world spawn snapshot codec', () => {
  it('round trips a known spawn and accepts unknown explicitly', () => {
    expect(decodeWorldSpawnSnapshot(knownSnapshot)).toEqual(knownSnapshot)
    expect(decodeWorldSpawnSnapshot(knownSnapshot)).not.toBe(knownSnapshot)
    expect(decodeWorldSpawnSnapshot(unknownWorldSpawnSnapshot())).toEqual({ version: 1, kind: 'unknown' })
    expect(isWorldSpawn(spawn)).toBe(true)
    expect(isWorldSpawn({ ...spawn, dimension: 'moon' })).toBe(false)
    expect(isWorldSpawn({ ...spawn, position: null })).toBe(false)
    expect(Result.isSuccess(Schema.decodeUnknownResult(WorldSpawnSnapshotSchema)(knownSnapshot))).toBe(true)
    expect(Result.isSuccess(Schema.decodeUnknownResult(WorldSpawnSnapshotSchema)(unknownWorldSpawnSnapshot()))).toBe(true)
  })

  it('rejects malformed, wrong-version and non-finite snapshots', () => {
    for (const value of [
      null,
      [],
      7,
      {},
      { ...knownSnapshot, version: 2 },
      { ...knownSnapshot, kind: 'other' },
      { version: 1, kind: 'known', dimension: 'moon', position: spawn.position },
      { ...knownSnapshot, position: null },
      { ...knownSnapshot, position: [] },
      { ...knownSnapshot, position: { ...spawn.position, x: '0' } },
      { ...knownSnapshot, position: { ...spawn.position, x: NaN } },
      { ...knownSnapshot, position: { ...spawn.position, y: '0' } },
      { ...knownSnapshot, position: { ...spawn.position, y: Infinity } },
      { ...knownSnapshot, position: { ...spawn.position, z: '0' } },
      { ...knownSnapshot, position: { ...spawn.position, z: NaN } },
      { ...knownSnapshot, position: { ...spawn.position, z: undefined } },
    ]) expect(decodeWorldSpawnSnapshot(value)).toBeNull()
    expect(Result.isFailure(Schema.decodeUnknownResult(WorldSpawnSnapshotSchema)({ ...knownSnapshot, version: 2 }))).toBe(true)
  })
})

describe('world spawn service', () => {
  it.effect('starts unknown and does not invent an origin', () => Effect.gen(function* () {
    const service = yield* makeWorldSpawnService()
    expect(yield* service.snapshot).toEqual({ version: 1, kind: 'unknown' })
    const result = yield* Effect.result(service.getWorldSpawn())
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure).toEqual({ kind: 'unknown' })
  }))

  it.effect('restores an old-world unknown snapshot without adding a position', () => Effect.gen(function* () {
    const service = yield* makeWorldSpawnService()
    yield* service.restore(unknownWorldSpawnSnapshot())
    const snapshot = yield* service.snapshot
    expect(snapshot).toEqual({ version: 1, kind: 'unknown' })
    expect(snapshot).not.toHaveProperty('dimension')
    expect(snapshot).not.toHaveProperty('position')
    const result = yield* Effect.result(service.getWorldSpawn())
    expect(Result.isFailure(result)).toBe(true)
  }))

  it.effect('records the adopted spawn once and refuses a replacement', () => Effect.gen(function* () {
    const service = yield* makeWorldSpawnService()
    yield* service.recordGeneratedSpawn(spawn)
    expect(yield* service.getWorldSpawn()).toEqual(spawn)
    expect(yield* service.snapshot).toEqual(knownSnapshot)
    const result = yield* Effect.result(service.recordGeneratedSpawn({ dimension: 'nether', position: position(9, 9, 9) }))
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure).toEqual({ kind: 'conflict' })
    expect(yield* service.getWorldSpawn()).toEqual(spawn)
    expect(yield* service.snapshot).toEqual(knownSnapshot)
  }))

  it.effect('validates the generated spawn when the effect runs, not when it is built', () => Effect.gen(function* () {
    const service = yield* makeWorldSpawnService()
    const mutable = { dimension: 'overworld' as const, position: position(0.5, 72, -12.25) }
    const pending = service.recordGeneratedSpawn(mutable)
    mutable.position.x = NaN as typeof mutable.position.x
    const result = yield* Effect.result(pending)
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure).toEqual({ kind: 'invalid' })
    expect(yield* service.snapshot).toEqual({ version: 1, kind: 'unknown' })
  }))

  it.effect('accepts exactly one of concurrent generated spawns', () => Effect.gen(function* () {
    const service = yield* makeWorldSpawnService()
    const candidates = Array.from({ length: 16 }, (_, index): WorldSpawn => ({
      dimension: index % 2 === 0 ? 'overworld' : 'nether',
      position: position(index + 0.5, 64, -index),
    }))
    const results = yield* Effect.all(
      candidates.map((candidate) => Effect.result(service.recordGeneratedSpawn(candidate))),
      { concurrency: 'unbounded' },
    )
    const accepted = results.flatMap((result, index) => Result.isSuccess(result) ? [candidates[index]!] : [])
    expect(accepted).toHaveLength(1)
    expect(results.every((result) => Result.isSuccess(result) ||
      (Result.isFailure(result) && result.failure.kind === 'conflict'))).toBe(true)
    expect(yield* service.getWorldSpawn()).toEqual(accepted[0])
  }))

  it.effect('round trips a snapshot into a separate world without sharing state', () => Effect.gen(function* () {
    const source = yield* makeWorldSpawnService()
    yield* source.recordGeneratedSpawn(spawn)
    const snapshot = yield* source.snapshot
    const target = yield* makeWorldSpawnService()
    yield* target.restore(snapshot)
    expect(yield* target.getWorldSpawn()).toEqual(spawn)
    expect(yield* target.snapshot).toEqual(snapshot)
    yield* source.restore(unknownWorldSpawnSnapshot())
    expect(yield* source.snapshot).toEqual({ version: 1, kind: 'unknown' })
    expect(yield* target.snapshot).toEqual(snapshot)
  }))

  it.effect('rejects malformed generated spawns without installing them', () => Effect.gen(function* () {
    const service = yield* makeWorldSpawnService()
    for (const value of [
      null,
      [],
      {},
      { dimension: 'moon', position: spawn.position },
      { ...spawn, position: null },
      { ...spawn, position: { ...spawn.position, x: '0' } },
      { ...spawn, position: { ...spawn.position, y: NaN } },
    ]) {
      const result = yield* Effect.result(service.recordGeneratedSpawn(value as never))
      expect(Result.isFailure(result)).toBe(true)
      if (Result.isFailure(result)) expect(result.failure).toEqual({ kind: 'invalid' })
      expect(yield* service.snapshot).toEqual({ version: 1, kind: 'unknown' })
    }
    yield* service.recordGeneratedSpawn(spawn)
    const result = yield* Effect.result(service.recordGeneratedSpawn(null as never))
    expect(Result.isFailure(result)).toBe(true)
    expect(yield* service.getWorldSpawn()).toEqual(spawn)
  }))

  it.effect('rejects invalid snapshots atomically', () => Effect.gen(function* () {
    const service = yield* makeWorldSpawnService()
    yield* service.recordGeneratedSpawn(spawn)
    const before = yield* service.snapshot
    for (const value of [
      null,
      { ...knownSnapshot, version: 2 },
      { ...knownSnapshot, dimension: 'moon' },
      { ...knownSnapshot, position: { ...spawn.position, y: NaN } },
    ]) {
      const result = yield* Effect.result(service.restore(value))
      expect(Result.isFailure(result)).toBe(true)
      if (Result.isFailure(result)) expect(result.failure).toEqual({ kind: 'invalid' })
      expect(yield* service.snapshot).toEqual(before)
    }
    expect(yield* service.getWorldSpawn()).toEqual(spawn)
  }))

  it.effect('keeps the world spawn independent of the player position and dimension', () => Effect.gen(function* () {
    const service = yield* makeWorldSpawnService()
    const player = yield* makePlayerService()
    yield* service.recordGeneratedSpawn(spawn)
    yield* player.moveTo(position(321.5, 65, -88.25))
    yield* player.setDimension('nether')
    expect(yield* service.getWorldSpawn()).toEqual(spawn)
    const playerPose = yield* player.pose
    yield* service.restore(unknownWorldSpawnSnapshot())
    expect(yield* player.pose).toEqual(playerPose)
    yield* service.restore(knownSnapshot)
    expect(yield* player.pose).toEqual(playerPose)
    expect(yield* player.dimension).toBe('nether')
  }))
})
