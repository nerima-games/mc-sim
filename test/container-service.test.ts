import { describe, expect, it } from '@effect/vitest'
import {
  BlockAddressSchema,
  BlockIdSchema,
  WorldIdSchema,
  WorldRevisionSchema,
  WorldWriteBatchSchema,
} from '@nerima-games/mc-kernel'
import { Effect, Layer, Result, Schema, Stream } from 'effect'
import {
  CONTAINER_STORAGE_REPLICATED_OWNER_ID,
  ContainerStorageService,
  ContainerStorageServiceLayer,
  ContainerStorageSnapshotSchema,
  EnderStorageSnapshotSchema,
  containerStorageOwnerRegistration,
  enderStorageOwnerRegistration,
  encodeEnderStorage,
  decodeEnderStorage,
  makeContainerStorageService,
  playerStorageOwnerRegistration,
  PlayerStorageSnapshotSchema,
} from '../src/application/container-service.js'
import {
  DomainEventBus,
  type DomainEvent,
  type DomainEventBusApi,
} from '../src/application/domain-event-bus.js'
import { ReplicatedOwnerIdSchema } from '../src/application/replicated-state.js'
import {
  makeWorldCommitCoordinator,
  WorldCommitCoordinator,
  WorldCommitCoordinatorErrorSchema,
  WorldCommitChunkStoreUnavailable,
  WorldCommitCoordinatorLayer,
} from '../src/application/world-commit-coordinator.js'
import { bonusChestStructureId } from '../src/domain/bonus-chest-loot.js'
import {
  createContainer,
  emptyContainerStorage,
  snapshotContainerStorage,
  worldContainerId,
  worldContainerIdAt,
} from '../src/domain/container-storage.js'
import { itemStack, type ItemStack } from '../src/domain/inventory.js'
import { emptyPlayerStorage, type PlayerStorage } from '../src/domain/player-storage.js'
import type { WorldCommitCoordinatorApi } from '../src/application/world-commit-coordinator.js'

const world = Schema.decodeUnknownSync(WorldIdSchema)('container-service-test')
const playerOwnerId = Schema.decodeUnknownSync(ReplicatedOwnerIdSchema)('container-service-player')

const addressAt = (x: number, dimension: 'overworld' | 'nether' | 'end' = 'overworld') => Schema.decodeUnknownSync(BlockAddressSchema)({
  dimension,
  position: { x, y: 64, z: 8 },
})

const must = <A, E>(result: Result.Result<A, E>): A => {
  if (Result.isFailure(result)) throw result.failure
  return result.success
}

const stack = (item: Parameters<typeof itemStack>[0], count: number): ItemStack =>
  must(itemStack(item, count))

const playerWithStack = (item: Parameters<typeof itemStack>[0], count: number): PlayerStorage => {
  const slots: Array<ItemStack | undefined> = Array.from({ length: 36 }, () => undefined)
  slots[0] = stack(item, count)
  return { ...emptyPlayerStorage(), inventory: { slots } }
}

const eventRecorder = (
  published: Array<DomainEvent>,
): Layer.Layer<DomainEventBus> =>
  Layer.succeed(DomainEventBus, {
    publish: (event) => Effect.as(Effect.sync(() => published.push(event)), undefined),
    events: Stream.empty,
  } satisfies DomainEventBusApi)

const makeFixture = (playerStorage: PlayerStorage = emptyPlayerStorage()) =>
  Effect.gen(function* () {
    const coordinator = yield* makeWorldCommitCoordinator({
      world,
      owners: [
        containerStorageOwnerRegistration(),
        playerStorageOwnerRegistration(playerOwnerId, playerStorage),
      ],
    })
    const published: Array<DomainEvent> = []
    const services = Layer.mergeAll(
      Layer.succeed(WorldCommitCoordinator, coordinator),
      eventRecorder(published),
    )
    const service = yield* makeContainerStorageService().pipe(Effect.provide(services))
    return { coordinator, published, service }
  })

describe('ContainerStorageService', () => {
  it.effect('plans shulker break and placement for atomic composition', () => Effect.gen(function* () {
    const { coordinator, service } = yield* makeFixture()
    const first = addressAt(20)
    const second = addressAt(21)
    yield* service.createContainerAt(first, 'shulker_box')
    const source = yield* coordinator.snapshot(CONTAINER_STORAGE_REPLICATED_OWNER_ID, ContainerStorageSnapshotSchema)
    const dimensions = [{ dimension: first.dimension, expectedRevision: yield* coordinator.dimensionRevision(first.dimension) }]
    const broken = yield* service.planBreakShulkerAt({
      world: source.world, expectedRevision: source.revision, expectedDimensions: dimensions, state: source.state,
    }, first)
    const box = Result.getOrThrow(broken.result)
    yield* coordinator.commit(broken)
    const current = yield* coordinator.snapshot(CONTAINER_STORAGE_REPLICATED_OWNER_ID, ContainerStorageSnapshotSchema)
    const placed = yield* service.planPlaceShulkerAt({
      world: current.world, expectedRevision: current.revision, expectedDimensions: [{ dimension: second.dimension, expectedRevision: yield* coordinator.dimensionRevision(second.dimension) }], state: current.state,
    }, second, box)
    expect(Result.getOrThrow(placed.result)._tag).toBe('Created')
    yield* coordinator.commit(placed)
    expect((yield* service.containerSnapshotAt(first))).toBeNull()
    expect((yield* service.containerSnapshotAt(second))?.kind).toBe('shulker_box')
    const after = yield* coordinator.snapshot(CONTAINER_STORAGE_REPLICATED_OWNER_ID, ContainerStorageSnapshotSchema)
    const missing = yield* service.planBreakShulkerAt({
      world: after.world, expectedRevision: after.revision, expectedDimensions: [], state: after.state,
    }, first)
    expect(Result.isFailure(missing.result)).toBe(true)
    expect(missing.changes).toEqual([])
  }))
  it.effect('keeps ender owners separate while reopening the same owner', () => Effect.gen(function* () {
    const firstOwner = playerOwnerId
    const secondOwner = Schema.decodeUnknownSync(ReplicatedOwnerIdSchema)('ender-second')
    const coordinator = yield* makeWorldCommitCoordinator({
      world,
      owners: [enderStorageOwnerRegistration(firstOwner), enderStorageOwnerRegistration(secondOwner),
        playerStorageOwnerRegistration(playerOwnerId, playerWithStack('stone', 2))],
    })
    const service = yield* makeContainerStorageService().pipe(Effect.provideService(WorldCommitCoordinator, coordinator))
    const moved = yield* service.transferEnderItem({
      playerOwnerId, direction: 'PlayerToContainer', playerSlot: 0, containerSlot: 0, count: 2,
    })
    expect(moved._tag).toBe('Transferred')
    const revisionBeforeFailure = yield* coordinator.revision
    const emptyTransfer = yield* service.transferEnderItem({
      playerOwnerId: firstOwner, direction: 'PlayerToContainer', playerSlot: 0, containerSlot: 1, count: 1,
    })
    expect(emptyTransfer._tag).toBe('EmptySource')
    expect(yield* coordinator.revision).toBe(revisionBeforeFailure)
    const saved = yield* service.enderSnapshot(firstOwner)
    expect(saved.slots[0]?.count).toBe(2)
    expect((yield* service.enderSnapshot(secondOwner)).slots[0]).toBeNull()
    const encoded = yield* encodeEnderStorage(saved)
    const decoded = yield* decodeEnderStorage(JSON.parse(JSON.stringify(encoded)))
    const restoredCoordinator = yield* makeWorldCommitCoordinator({
      world, owners: [enderStorageOwnerRegistration(firstOwner, decoded)],
    })
    const restored = yield* makeContainerStorageService().pipe(Effect.provideService(WorldCommitCoordinator, restoredCoordinator))
    expect((yield* restored.enderSnapshot(firstOwner)).slots[0]?.count).toBe(2)
  }))
  it.effect('allows a shulker item in ender storage', () => Effect.gen(function* () {
    const coordinator = yield* makeWorldCommitCoordinator({
      world, owners: [enderStorageOwnerRegistration(playerOwnerId),
        playerStorageOwnerRegistration(playerOwnerId, playerWithStack('shulker_box', 1))],
    })
    const service = yield* makeContainerStorageService().pipe(Effect.provideService(WorldCommitCoordinator, coordinator))
    const outcome = yield* service.transferEnderItem({
      playerOwnerId, direction: 'PlayerToContainer', playerSlot: 0, containerSlot: 0, count: 1,
    })
    expect(outcome._tag).toBe('Transferred')
    expect((yield* service.enderSnapshot(playerOwnerId)).slots[0]?.item).toBe('shulker_box')
  }))
  it('rejects ender snapshots without exactly 27 slots', () => {
    for (const length of [0, 26, 28])
      expect(Result.isFailure(Schema.decodeUnknownResult(EnderStorageSnapshotSchema)({ slots: Array.from({ length }, () => null) }))).toBe(true)
    expect(Result.isSuccess(Schema.decodeUnknownResult(EnderStorageSnapshotSchema)({ slots: Array.from({ length: 27 }, () => null) }))).toBe(true)
  })
  it.effect('creates address-keyed containers and atomically commits typed storage operations', () =>
    Effect.flatMap(makeFixture(playerWithStack('stone', 5)), ({ coordinator, published, service }) =>
      Effect.gen(function* () {
        const firstAddress = addressAt(10)
        const secondAddress = addressAt(11)
        const createdFirst = yield* service.createContainerAt(firstAddress, 'chest')
        const createdSecond = yield* service.createContainerAt(secondAddress, 'hopper')

        expect(createdFirst._tag).toBe('Created')
        expect(createdSecond._tag).toBe('Created')
        expect(published).toEqual([])

        const exposedSnapshot = yield* service.snapshot
        const exposedContainers = exposedSnapshot.containers as Array<unknown>
        exposedContainers.pop()
        expect((yield* service.snapshot).containers).toHaveLength(2)

        const revisionBeforeTransfer = yield* coordinator.revision
        const transfer = yield* service.transferContainerItem({
          playerOwnerId,
          address: firstAddress,
          direction: 'PlayerToContainer',
          playerSlot: 0,
          containerSlot: 0,
          count: 4,
        })
        const revisionAfterTransfer = yield* coordinator.revision
        expect(transfer).toStrictEqual({
          _tag: 'Transferred',
          item: 'stone',
          count: 4,
          direction: 'PlayerToContainer',
        })
        expect(revisionAfterTransfer).toBe(revisionBeforeTransfer + 1)

        const containerSnapshot = yield* coordinator.snapshot(
          CONTAINER_STORAGE_REPLICATED_OWNER_ID,
          ContainerStorageSnapshotSchema,
        )
        const playerSnapshot = yield* coordinator.snapshot(playerOwnerId, PlayerStorageSnapshotSchema)
        expect(containerSnapshot.revision).toBe(revisionAfterTransfer)
        expect(playerSnapshot.revision).toBe(revisionAfterTransfer)
        expect(containerSnapshot.state.containers[0]?.slots[0]?.count).toBe(4)
        expect(playerSnapshot.state.inventory.slots[0]?.count).toBe(1)

        const moved = yield* service.moveContainerItem({
          sourceAddress: firstAddress,
          sourceSlot: 0,
          destinationAddress: secondAddress,
          destinationSlot: 1,
          count: 2,
        })
        expect(moved).toStrictEqual({ _tag: 'Moved', item: 'stone', count: 2 })

        const extracted = yield* service.extractContainerItem({
          address: secondAddress,
          containerSlot: 1,
          count: 1,
        })
        expect(extracted._tag).toBe('Extracted')
        if (extracted._tag === 'Extracted') expect(extracted.stack.count).toBe(1)
        expect(published).toEqual([])
      }),
    ),
  )

  it.effect('plans each stateful operation from supplied snapshots without observing or committing', () =>
    Effect.flatMap(makeFixture(playerWithStack('stone', 5)), ({ coordinator, service }) =>
      Effect.gen(function* () {
        const sourceAddress = addressAt(12)
        const destinationAddress = addressAt(13)
        expect(yield* service.createContainerAt(sourceAddress)).toMatchObject({ _tag: 'Created' })
        expect(yield* service.createContainerAt(destinationAddress)).toMatchObject({ _tag: 'Created' })
        expect(yield* service.transferContainerItem({
          playerOwnerId,
          address: sourceAddress,
          direction: 'PlayerToContainer',
          playerSlot: 0,
          containerSlot: 0,
          count: 4,
        })).toMatchObject({ _tag: 'Transferred' })

        const container = yield* coordinator.snapshot(
          CONTAINER_STORAGE_REPLICATED_OWNER_ID,
          ContainerStorageSnapshotSchema,
        )
        const player = yield* coordinator.snapshot(playerOwnerId, PlayerStorageSnapshotSchema)
        const expectedDimensions = [{
          dimension: sourceAddress.dimension,
          expectedRevision: yield* coordinator.dimensionRevision(sourceAddress.dimension),
        }]
        const containerPlanSnapshot = {
          world: container.world,
          expectedRevision: container.revision,
          expectedDimensions,
          state: container.state,
        }
        const playerPlanSnapshot = {
          world: player.world,
          expectedRevision: player.revision,
          expectedDimensions,
          state: player.state,
        }
        let snapshotCalls = 0
        const countedSnapshot: WorldCommitCoordinatorApi['snapshot'] = (ownerId, schema) =>
          Effect.map(coordinator.snapshot(ownerId, schema), (value) => {
            snapshotCalls += 1
            return value
          })
        const countingCoordinator: WorldCommitCoordinatorApi = {
          ...coordinator,
          snapshot: countedSnapshot,
        }
        const planner = yield* makeContainerStorageService().pipe(
          Effect.provideService(WorldCommitCoordinator, countingCoordinator),
        )

        const create = yield* planner.planCreateContainerAt(containerPlanSnapshot, addressAt(14), 'chest')
        const transfer = yield* planner.planTransferContainerItem(containerPlanSnapshot, playerPlanSnapshot, {
          playerOwnerId,
          address: sourceAddress,
          direction: 'PlayerToContainer',
          playerSlot: 0,
          containerSlot: 1,
          count: 1,
        })
        const extract = yield* planner.planExtractContainerItem(containerPlanSnapshot, {
          address: sourceAddress,
          containerSlot: 0,
          count: 1,
        })
        const move = yield* planner.planMoveContainerItem(containerPlanSnapshot, {
          sourceAddress,
          sourceSlot: 0,
          destinationAddress,
          destinationSlot: 0,
          count: 2,
        })

        expect(create.result._tag).toBe('Created')
        expect(create.changes.map(({ ownerId }) => ownerId)).toEqual([CONTAINER_STORAGE_REPLICATED_OWNER_ID])
        expect(transfer.result._tag).toBe('Transferred')
        expect(transfer.changes.map(({ ownerId }) => ownerId)).toEqual([
          CONTAINER_STORAGE_REPLICATED_OWNER_ID,
          playerOwnerId,
        ])
        expect(extract.result._tag).toBe('Extracted')
        expect(extract.changes.map(({ ownerId }) => ownerId)).toEqual([CONTAINER_STORAGE_REPLICATED_OWNER_ID])
        expect(move.result._tag).toBe('Moved')
        expect(move.changes.map(({ ownerId }) => ownerId)).toEqual([CONTAINER_STORAGE_REPLICATED_OWNER_ID])
        expect(snapshotCalls).toBe(0)
        expect(yield* coordinator.revision).toBe(container.revision)
      }),
    ),
  )

  it.effect('reports missing dimension revisions and mismatched plan worlds', () =>
    Effect.flatMap(makeFixture(playerWithStack('stone', 1)), ({ coordinator, service }) =>
      Effect.gen(function* () {
        const address = addressAt(14)
        const container = yield* coordinator.snapshot(
          CONTAINER_STORAGE_REPLICATED_OWNER_ID,
          ContainerStorageSnapshotSchema,
        )
        const player = yield* coordinator.snapshot(playerOwnerId, PlayerStorageSnapshotSchema)
        const expectedDimensions = [{
          dimension: address.dimension,
          expectedRevision: yield* coordinator.dimensionRevision(address.dimension),
        }]
        const containerPlanSnapshot = {
          world: container.world,
          expectedRevision: container.revision,
          expectedDimensions,
          state: container.state,
        }
        const playerPlanSnapshot = {
          world: Schema.decodeUnknownSync(WorldIdSchema)('other-container-plan-world'),
          expectedRevision: player.revision,
          expectedDimensions,
          state: player.state,
        }
        const missingDimension = yield* Effect.result(service.planCreateContainerAt({
          ...containerPlanSnapshot,
          expectedDimensions: [],
        }, address, 'chest'))
        const mismatchedWorld = yield* Effect.result(service.planTransferContainerItem(
          containerPlanSnapshot,
          playerPlanSnapshot,
          {
            playerOwnerId,
            address,
            direction: 'PlayerToContainer',
            playerSlot: 0,
            containerSlot: 0,
            count: 1,
          },
        ))

        expect(Result.isFailure(missingDimension)).toBe(true)
        if (Result.isFailure(missingDimension)) {
          expect(missingDimension.failure._tag).toBe('WorldCommitPlanDimensionRevisionMissing')
        }
        expect(Result.isFailure(mismatchedWorld)).toBe(true)
        if (Result.isFailure(mismatchedWorld)) expect(mismatchedWorld.failure._tag).toBe('WorldCommitPlanWorldConflict')
        expect(yield* coordinator.revision).toBe(container.revision)
      }),
    ),
  )

  it.effect('rejects overlapping owner candidates and block edits instead of overwriting them', () =>
    Effect.flatMap(makeFixture(), ({ coordinator, service }) =>
      Effect.gen(function* () {
        const revision = yield* coordinator.revision
        const expectedDimensionRevision = yield* coordinator.dimensionRevision('overworld')
        const position = addressAt(15).position
        const duplicateBlockWrite = Schema.decodeUnknownSync(WorldWriteBatchSchema)({
          world,
          expectedWorldRevision: revision,
          dimension: 'overworld',
          expectedDimensionRevision,
          edits: [
            { position, block: Schema.decodeUnknownSync(BlockIdSchema)(1) },
            { position, block: Schema.decodeUnknownSync(BlockIdSchema)(2) },
          ],
        })
        const duplicateOwner = yield* Effect.result(service.createContainerAt(addressAt(16), 'chest', {
          additionalChanges: [{
            ownerId: CONTAINER_STORAGE_REPLICATED_OWNER_ID,
            state: containerStorageOwnerRegistration().initialState,
          }],
        }))
        const duplicateBlock = yield* Effect.result(service.createContainerAt(addressAt(17), 'chest', {
          blockWrite: duplicateBlockWrite,
        }))

        expect(Result.isFailure(duplicateOwner)).toBe(true)
        if (Result.isFailure(duplicateOwner)) expect(duplicateOwner.failure._tag).toBe('WorldCommitPlanOwnerConflict')
        expect(Result.isFailure(duplicateBlock)).toBe(true)
        if (Result.isFailure(duplicateBlock)) expect(duplicateBlock.failure._tag).toBe('WorldCommitPlanBlockConflict')
        expect(yield* coordinator.revision).toBe(revision)
      }),
    ),
  )

  it.effect('leaves every owner unchanged and publishes no event after a rejected multi-owner commit', () =>
    Effect.flatMap(makeFixture(playerWithStack('stone', 3)), ({ coordinator, published, service }) =>
      Effect.gen(function* () {
        const address = addressAt(20)
        const created = yield* service.createContainerAt(address)
        expect(created._tag).toBe('Created')

        const containerBefore = yield* coordinator.snapshot(
          CONTAINER_STORAGE_REPLICATED_OWNER_ID,
          ContainerStorageSnapshotSchema,
        )
        const playerBefore = yield* coordinator.snapshot(playerOwnerId, PlayerStorageSnapshotSchema)
        const rejected = yield* Effect.result(service.transferContainerItem({
          playerOwnerId,
          address,
          direction: 'PlayerToContainer',
          playerSlot: 0,
          containerSlot: 0,
          count: 2,
        }, {
          expectedRevision: Schema.decodeUnknownSync(WorldRevisionSchema)(0),
        }))

        expect(Result.isFailure(rejected)).toBe(true)
        if (Result.isFailure(rejected)) expect(rejected.failure._tag).toBe('WorldRevisionConflict')

        const containerAfter = yield* coordinator.snapshot(
          CONTAINER_STORAGE_REPLICATED_OWNER_ID,
          ContainerStorageSnapshotSchema,
        )
        const playerAfter = yield* coordinator.snapshot(playerOwnerId, PlayerStorageSnapshotSchema)
        expect(containerAfter).toStrictEqual(containerBefore)
        expect(playerAfter).toStrictEqual(playerBefore)
        expect(published).toEqual([])
      }),
    ),
  )

  it.effect('returns valid absence and typed domain failures without committing', () =>
    Effect.flatMap(makeFixture(), ({ coordinator, published, service }) =>
      Effect.gen(function* () {
        const address = addressAt(25)
        const missingAddress = addressAt(26)
        const created = yield* service.createContainerAt(address)
        expect(created._tag).toBe('Created')

        const existingId = worldContainerIdAt(address)
        const missingId = must(worldContainerId('container-service-missing'))
        expect(yield* service.containerSnapshot(existingId)).not.toBeNull()
        expect(yield* service.containerSnapshot(missingId)).toBeNull()
        expect(yield* service.containerSnapshotAt(missingAddress)).toBeNull()

        const revisionBefore = yield* coordinator.revision
        const duplicate = yield* service.createContainerAt(address)
        const transfer = yield* service.transferContainerItem({
          playerOwnerId,
          address,
          direction: 'PlayerToContainer',
          playerSlot: 0,
          containerSlot: 0,
          count: 1,
        })
        const extracted = yield* service.extractContainerItem({
          address,
          containerSlot: 0,
          count: 1,
        })
        const missingDestination = yield* service.moveContainerItem({
          sourceAddress: address,
          sourceSlot: 0,
          destinationAddress: missingAddress,
          destinationSlot: 0,
          count: 1,
        })
        const missingSource = yield* service.moveContainerItem({
          sourceAddress: addressAt(27),
          sourceSlot: 0,
          destinationAddress: address,
          destinationSlot: 0,
          count: 1,
        })

        expect(duplicate._tag).toBe('AlreadyExists')
        expect(transfer).toStrictEqual({ _tag: 'EmptySource' })
        expect(extracted).toStrictEqual({ _tag: 'EmptySource' })
        expect(missingDestination).toStrictEqual({ _tag: 'DestinationContainerNotFound' })
        expect(missingSource).toStrictEqual({ _tag: 'SourceContainerNotFound' })
        expect(yield* coordinator.revision).toBe(revisionBefore)
        expect(published).toEqual([])
      }),
    ),
  )

  it.effect('rejects transfer when owner snapshots carry different revisions', () =>
    Effect.flatMap(makeFixture(playerWithStack('stone', 2)), ({ coordinator, published, service }) =>
      Effect.gen(function* () {
        const address = addressAt(28)
        const created = yield* service.createContainerAt(address)
        expect(created._tag).toBe('Created')

        const revision = yield* coordinator.revision
        const staleRevision = Schema.decodeUnknownSync(WorldRevisionSchema)(revision - 1)
        const staleSnapshot: WorldCommitCoordinatorApi['snapshot'] = (ownerId, schema) =>
          Effect.map(coordinator.snapshot(ownerId, schema), (snapshot) =>
            ownerId === playerOwnerId ? { ...snapshot, revision: staleRevision } : snapshot,
          )
        const staleCoordinator: WorldCommitCoordinatorApi = {
          ...coordinator,
          snapshot: staleSnapshot,
        }
        const staleService = yield* makeContainerStorageService().pipe(
          Effect.provideService(WorldCommitCoordinator, staleCoordinator),
        )
        const containerBefore = yield* coordinator.snapshot(
          CONTAINER_STORAGE_REPLICATED_OWNER_ID,
          ContainerStorageSnapshotSchema,
        )
        const playerBefore = yield* coordinator.snapshot(playerOwnerId, PlayerStorageSnapshotSchema)
        const rejected = yield* Effect.result(staleService.transferContainerItem({
          playerOwnerId,
          address,
          direction: 'PlayerToContainer',
          playerSlot: 0,
          containerSlot: 0,
          count: 1,
        }))

        expect(Result.isFailure(rejected)).toBe(true)
        if (Result.isFailure(rejected)) {
          expect(rejected.failure._tag).toBe('WorldRevisionConflict')
          if (rejected.failure._tag === 'WorldRevisionConflict')
            expect(rejected.failure.actual).toBe(staleRevision)
        }
        expect(yield* coordinator.snapshot(
          CONTAINER_STORAGE_REPLICATED_OWNER_ID,
          ContainerStorageSnapshotSchema,
        )).toStrictEqual(containerBefore)
        expect(yield* coordinator.snapshot(playerOwnerId, PlayerStorageSnapshotSchema)).toStrictEqual(playerBefore)
        expect(published).toEqual([])
      }),
    ),
  )

  it.effect('exposes a service layer over registered C4 owners', () => {
    const address = addressAt(30)
    const worldId = worldContainerIdAt(address)
    const initialStorage = createContainer(emptyContainerStorage(), worldId).storage
    const dependencies = Layer.mergeAll(
      WorldCommitCoordinatorLayer({
        world,
        owners: [
          containerStorageOwnerRegistration(snapshotContainerStorage(initialStorage)),
          playerStorageOwnerRegistration(playerOwnerId),
        ],
      }),
    )
    return Effect.gen(function* () {
      const service = yield* ContainerStorageService
      expect(yield* service.containerSnapshotAt(address)).not.toBeNull()
    }).pipe(
      Effect.provide(ContainerStorageServiceLayer.pipe(Layer.provide(dependencies))),
    )
  })

  it.effect('includes a block-write dimension that has no container address in the commit expectations', () =>
    Effect.flatMap(makeFixture(playerWithStack('stone', 2)), ({ coordinator, service }) =>
      Effect.gen(function* () {
        const sourceAddress = addressAt(40, 'nether')
        const destinationAddress = addressAt(41, 'nether')
        expect(yield* service.createContainerAt(sourceAddress)).toMatchObject({ _tag: 'Created' })
        expect(yield* service.createContainerAt(destinationAddress)).toMatchObject({ _tag: 'Created' })
        expect(yield* service.transferContainerItem({
          playerOwnerId,
          address: sourceAddress,
          direction: 'PlayerToContainer',
          playerSlot: 0,
          containerSlot: 0,
          count: 2,
        })).toMatchObject({ _tag: 'Transferred' })
        const before = yield* coordinator.snapshot(CONTAINER_STORAGE_REPLICATED_OWNER_ID, ContainerStorageSnapshotSchema)
        const revision = yield* coordinator.revision
        const overworldRevision = yield* coordinator.dimensionRevision('overworld')
        const blockWrite = Schema.decodeUnknownSync(WorldWriteBatchSchema)({
          world,
          expectedWorldRevision: revision,
          dimension: 'overworld',
          expectedDimensionRevision: overworldRevision,
          edits: [{ position: { x: 42, y: 64, z: 8 }, block: Schema.decodeUnknownSync(BlockIdSchema)(23) }],
        })
        const rejected = yield* Effect.result(service.moveContainerItem({
          sourceAddress,
          sourceSlot: 0,
          destinationAddress,
          destinationSlot: 0,
          count: 1,
        }, { blockWrite }))
        const decoded = Schema.decodeUnknownSync(
          Schema.Result(Schema.Unknown, WorldCommitCoordinatorErrorSchema),
        )(rejected)

        expect(decoded).toEqual(rejected)
        expect(Result.isFailure(decoded)).toBe(true)
        if (Result.isFailure(decoded)) expect(decoded.failure).toBeInstanceOf(WorldCommitChunkStoreUnavailable)
        expect(yield* coordinator.snapshot(CONTAINER_STORAGE_REPLICATED_OWNER_ID, ContainerStorageSnapshotSchema))
          .toEqual(before)
      }),
    ),
  )
})

describe('ContainerStorageService bonus chest', () => {
  const structureId = must(bonusChestStructureId('bonus-chest:20261213:8:-5'))

  it.effect('seeds a chest once and keeps what the player took out', () =>
    Effect.flatMap(makeFixture(), ({ coordinator, service }) =>
      Effect.gen(function* () {
        const address = addressAt(6)
        const created = yield* service.createBonusChestAt(address, structureId)
        expect(created._tag).toBe('Created')
        const seeded = yield* service.containerSnapshotAt(address)
        expect(seeded?.kind).toBe('chest')
        expect(seeded?.slots.filter((slot) => slot !== null)).toHaveLength(10)

        const revision = yield* coordinator.revision
        expect((yield* service.createBonusChestAt(address, structureId))._tag).toBe('AlreadyExists')
        expect(yield* coordinator.revision).toBe(revision)
        expect(yield* service.containerSnapshotAt(address)).toStrictEqual(seeded)

        const slot = seeded!.slots.findIndex((candidate) => candidate !== null && candidate.count > 1)
        const extracted = yield* service.extractContainerItem({ address, containerSlot: slot, count: 1 })
        expect(extracted._tag).toBe('Extracted')
        const afterTake = yield* service.containerSnapshotAt(address)
        expect(afterTake?.slots[slot]?.count).toBe(seeded!.slots[slot]!.count - 1)

        expect((yield* service.createBonusChestAt(address, structureId))._tag).toBe('AlreadyExists')
        expect(yield* service.containerSnapshotAt(address)).toStrictEqual(afterTake)
      }),
    ),
  )

  it.effect('does not refill a chest the player emptied', () =>
    Effect.flatMap(makeFixture(), ({ service }) =>
      Effect.gen(function* () {
        const address = addressAt(6)
        yield* service.createBonusChestAt(address, structureId)
        const seeded = yield* service.containerSnapshotAt(address)
        for (const [containerSlot, slot] of seeded!.slots.entries()) {
          if (slot !== null) yield* service.extractContainerItem({ address, containerSlot, count: slot.count })
        }
        const emptied = yield* service.containerSnapshotAt(address)
        expect(emptied?.slots.every((slot) => slot === null)).toBe(true)
        expect((yield* service.createBonusChestAt(address, structureId))._tag).toBe('AlreadyExists')
        expect(yield* service.containerSnapshotAt(address)).toStrictEqual(emptied)
      }),
    ),
  )

  it.effect('keeps the contents through a snapshot encode and decode', () =>
    Effect.flatMap(makeFixture(), ({ service }) =>
      Effect.gen(function* () {
        yield* service.createBonusChestAt(addressAt(6), structureId)
        const snapshot = yield* service.snapshot
        const encoded = Schema.encodeSync(ContainerStorageSnapshotSchema)(snapshot)
        expect(Schema.decodeUnknownSync(ContainerStorageSnapshotSchema)(encoded)).toStrictEqual(snapshot)
        expect(snapshot.version).toBe(3)
      }),
    ),
  )

  it.effect('plans the seed from a snapshot without committing', () =>
    Effect.flatMap(makeFixture(), ({ coordinator, service }) =>
      Effect.gen(function* () {
        const current = yield* coordinator.snapshot(CONTAINER_STORAGE_REPLICATED_OWNER_ID, ContainerStorageSnapshotSchema)
        const planned = yield* service.planCreateBonusChestAt({
          world: current.world,
          expectedRevision: current.revision,
          expectedDimensions: [{ dimension: 'overworld', expectedRevision: yield* coordinator.dimensionRevision('overworld') }],
          state: current.state,
        }, addressAt(6), structureId)
        expect(planned.result._tag).toBe('Created')
        expect(planned.changes).toHaveLength(1)
        expect(yield* service.containerSnapshotAt(addressAt(6))).toBeNull()
      }),
    ),
  )
})
