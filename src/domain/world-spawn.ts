import { PositionAxis, isDimension } from '@nerima-games/mc-kernel'
import type { Dimension, Position } from '@nerima-games/mc-kernel'
import { Schema } from 'effect'

export type WorldSpawn = Readonly<{
  dimension: Dimension
  position: Position
}>

export type WorldSpawnSnapshot =
  | Readonly<{ version: 1; kind: 'unknown' }>
  | Readonly<{ version: 1; kind: 'known'; dimension: Dimension; position: Position }>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isPosition = (value: unknown): value is Position =>
  isRecord(value) &&
  typeof value['x'] === 'number' && PositionAxis.is(value['x']) &&
  typeof value['y'] === 'number' && PositionAxis.is(value['y']) &&
  typeof value['z'] === 'number' && PositionAxis.is(value['z'])

export const isWorldSpawn = (value: unknown): value is WorldSpawn =>
  isRecord(value) && isDimension(value['dimension']) && isPosition(value['position'])

export const unknownWorldSpawnSnapshot = (): WorldSpawnSnapshot => ({ version: 1, kind: 'unknown' })

export const decodeWorldSpawnSnapshot = (value: unknown): WorldSpawnSnapshot | null => {
  if (!isRecord(value) || value['version'] !== 1) return null
  if (value['kind'] === 'unknown') return unknownWorldSpawnSnapshot()
  if (value['kind'] !== 'known' || !isWorldSpawn(value)) return null
  return {
    version: 1,
    kind: 'known',
    dimension: value.dimension,
    position: { x: value.position.x, y: value.position.y, z: value.position.z },
  }
}

export const WorldSpawnSnapshotSchema: Schema.Codec<WorldSpawnSnapshot, unknown> = Schema.declare(
  (value: unknown): value is WorldSpawnSnapshot => decodeWorldSpawnSnapshot(value) !== null,
)
