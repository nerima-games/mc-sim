import { describe, expect, it } from '@effect/vitest'
import { WorldIdSchema } from '@nerima-games/mc-kernel'
import { Effect, Result, Schema } from 'effect'
import { PlayerStorageSnapshotSchema, playerStorageOwnerRegistration } from '../src/application/container-service'
import { decodeOwnerState, ownState, reuseDecodes } from '../src/application/decode-reuse'
import { makeReplicatedOwnerId, replicatedSnapshotSchema } from '../src/application/replicated-state'
import { makeWorldCommitCoordinator } from '../src/application/world-commit-coordinator'
import * as Eq from '../src/domain/equipment'
import * as Inv from '../src/domain/inventory'
import { emptyPlayerStorage, type PlayerStorage } from '../src/domain/player-storage'

const playerId = makeReplicatedOwnerId('player-storage')
const counterId = makeReplicatedOwnerId('counter')
const world = Schema.decodeUnknownSync(WorldIdSchema)('world-a')

const pickaxeStack = Result.getOrThrow(Inv.itemStack('wooden_pickaxe', 1))
const pickaxeDurability = Eq.durabilityForItem('wooden_pickaxe')!

/** A storage whose first stack is a mutable object, as a hand-built candidate is. */
const storageWithMutableStack = (): PlayerStorage => {
  const empty = emptyPlayerStorage()
  const stone = Result.getOrThrow(Inv.itemStack('stone', 3))
  const slots = [...empty.inventory.slots]
  slots[0] = { item: stone.item, count: stone.count, components: structuredClone(stone.components) }
  slots[1] = pickaxeStack
  const inventoryDurability = [...empty.inventoryDurability]
  inventoryDurability[1] = { ...pickaxeDurability }
  return { ...empty, inventory: { slots }, inventoryDurability }
}

const make = (initial: PlayerStorage = storageWithMutableStack()) => makeWorldCommitCoordinator({
  world,
  owners: [
    playerStorageOwnerRegistration(playerId, initial),
    { ownerId: counterId, schema: Schema.Number, initialState: 0 },
  ],
})

/** Overwrites every mutable level a caller can reach. */
const scribble = (state: PlayerStorage): void => {
  const slots = state.inventory.slots as Array<Inv.Slot>
  Object.assign(slots[0]!, { count: -1 })
  Object.assign(slots[0]!.components, { maxStackSize: -1 })
  slots[1] = undefined
  Object.assign(state.inventoryDurability[1] ?? {}, { current: -1 })
  ;(state.inventoryDurability as Array<unknown>)[2] = 'broken'
  Object.assign(state.equipment.slots, { head: 'broken' })
}

describe('decode reuse for stored player storage', () => {
  it.effect('keeps what a caller writes into a result away from later reads', () =>
    Effect.gen(function* () {
      const coordinator = yield* make()
      const expected = structuredClone(storageWithMutableStack())

      const first = yield* coordinator.snapshot(playerId, PlayerStorageSnapshotSchema)
      scribble(first.state)
      const second = yield* coordinator.snapshot(playerId, PlayerStorageSnapshotSchema)
      expect(second.state).toEqual(expected)
      scribble(second.state)
      const observed = yield* coordinator.observe(playerId, PlayerStorageSnapshotSchema, [])
      expect(observed.state).toEqual(expected)
      scribble(observed.state)
      expect((yield* coordinator.snapshot(playerId, PlayerStorageSnapshotSchema)).state).toEqual(expected)
    }))

  it.effect('keeps a committed candidate and the returned delta apart from the stored value', () =>
    Effect.gen(function* () {
      const coordinator = yield* make(emptyPlayerStorage())
      const candidate = storageWithMutableStack()
      const expected = structuredClone(candidate)
      const delta = yield* coordinator.commit({
        expectedRevision: yield* coordinator.revision,
        expectedDimensions: [],
        changes: [{ ownerId: playerId, state: candidate }],
      })
      scribble(candidate)
      scribble(delta.changes[0]!.state as PlayerStorage)

      expect((yield* coordinator.snapshot(playerId, PlayerStorageSnapshotSchema)).state).toEqual(expected)
    }))

  it.effect('gives another schema and a commit builder their own copies', () =>
    Effect.gen(function* () {
      const coordinator = yield* make()
      const expected = structuredClone(storageWithMutableStack())
      const read = Effect.map(coordinator.snapshot(playerId, PlayerStorageSnapshotSchema), ({ state }) => state)

      scribble((yield* coordinator.snapshot(playerId, Schema.Unknown)).state as PlayerStorage)
      expect(yield* read).toEqual(expected)
      yield* coordinator.commitFromSnapshot(playerId, PlayerStorageSnapshotSchema, (snapshot) =>
        Effect.sync(() => {
          scribble(snapshot.state)
          return {
            expectedRevision: snapshot.revision,
            expectedDimensions: [],
            changes: [{ ownerId: counterId, state: 1 }],
          }
        }))
      expect(yield* read).toEqual(expected)
    }))

  it.effect('reports a commit builder schema mismatch under the state path', () =>
    Effect.gen(function* () {
      const coordinator = yield* make()
      const schema = Schema.Struct({ missing: Schema.String })
      const cases = [
        { ownerId: counterId, state: 0 },
        { ownerId: playerId, state: storageWithMutableStack() },
      ]

      for (const { ownerId, state } of cases) {
        const expected = yield* Effect.flip(
          Schema.decodeUnknownEffect(replicatedSnapshotSchema(schema))({ world, revision: 0, state }),
        )
        const error = yield* Effect.flip(coordinator.commitFromSnapshot(ownerId, schema, () =>
          Effect.die('the request must not be built')))

        expect(error._tag).toBe('SchemaError')
        expect(String(error)).toContain('["state"]')
        expect(String(error)).toBe(String(expected))
      }
    }))

  it.effect('rejects an invalid initial state', () =>
    Effect.gen(function* () {
      const invalid = storageWithMutableStack()
      Object.assign(invalid.inventory.slots[0]!, { count: -1 })

      expect(Result.isFailure(yield* Effect.result(make(invalid)))).toBe(true)
    }))

  it.effect('reads the new state after a commit and rejects an invalid candidate', () =>
    Effect.gen(function* () {
      const coordinator = yield* make()
      const before = yield* coordinator.snapshot(playerId, PlayerStorageSnapshotSchema)

      const invalid = storageWithMutableStack()
      Object.assign(invalid.inventory.slots[0]!, { count: -1 })
      const rejected = yield* Effect.result(coordinator.commit({
        expectedRevision: before.revision,
        expectedDimensions: [],
        changes: [{ ownerId: playerId, state: invalid }],
      }))
      expect(Result.isFailure(rejected)).toBe(true)
      expect(yield* coordinator.snapshot(playerId, PlayerStorageSnapshotSchema)).toEqual(before)

      yield* coordinator.commit({
        expectedRevision: before.revision,
        expectedDimensions: [],
        changes: [{ ownerId: playerId, state: emptyPlayerStorage() }],
      })
      const after = yield* coordinator.snapshot(playerId, PlayerStorageSnapshotSchema)
      expect(after.state).toEqual(emptyPlayerStorage())
      expect(after.revision).toBe(before.revision + 1)
    }))

  it.effect('rejects an owner whose stored state is not player storage', () =>
    Effect.gen(function* () {
      const coordinator = yield* make()
      const read = yield* Effect.result(coordinator.snapshot(counterId, PlayerStorageSnapshotSchema))
      expect(Result.isFailure(read) && read.failure._tag).toBe('SchemaError')
    }))

  it.effect('decodes one stored object once, and a replacement again', () =>
    Effect.gen(function* () {
      let decodes = 0
      const schema = reuseDecodes(Schema.Struct({ value: Schema.Number }).check(
        Schema.makeFilter(() => {
          decodes += 1
          return true
        }),
      ))
      const stored = ownState(schema, { value: 1 })
      expect(yield* decodeOwnerState(schema, stored)).toEqual(stored)
      expect(yield* decodeOwnerState(schema, stored)).toEqual(stored)
      expect(decodes).toBe(1)
      expect(yield* decodeOwnerState(schema, ownState(schema, { value: 2 }))).toEqual({ value: 2 })
      expect(decodes).toBe(2)
    }))

  it('shares only what is frozen all the way down', () => {
    const schema = reuseDecodes(Schema.Unknown)
    const frozen = Object.freeze([1])
    const mutable = { value: 1 }
    const state = Object.freeze({ frozen, mutable, parent: Object.freeze({ mutable }) })

    const owned = ownState(schema, state) as typeof state

    expect(owned).toEqual(state)
    expect(owned).not.toBe(state)
    expect(owned.frozen).toBe(frozen)
    expect(owned.mutable).not.toBe(mutable)
    expect(owned.parent).not.toBe(state.parent)
    expect(owned.parent.mutable).not.toBe(mutable)
  })
})
