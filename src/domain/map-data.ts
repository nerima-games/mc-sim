import { isDimension, MapId } from '@nerima-games/mc-kernel'
import type { Dimension, MapId as MapIdValue } from '@nerima-games/mc-kernel'
import { Schema } from 'effect'

export const MAP_SIDE = 128
export const MAP_PIXELS: number = MAP_SIDE * MAP_SIDE
export const MAX_MAPS = 1024

export type MapView = Readonly<{
  id: MapIdValue
  dimension: Dimension
  center: Readonly<{ x: number; z: number }>
  scale: number
  pixels: ReadonlyArray<number | null>
}>

export type MapRecord = Readonly<{
  id: MapIdValue
  dimension: Dimension
  center: Readonly<{ x: number; z: number }>
  scale: number
  pixels: Uint8Array
}>

export type MapSnapshot = Readonly<{
  version: 1
  nextId: number
  maps: ReadonlyArray<Readonly<{
    id: number
    dimension: Dimension
    center: Readonly<{ x: number; z: number }>
    scale: number
    pixels: string
  }>>
}>

export type MapLedger = Readonly<{ nextId: number; maps: ReadonlyArray<MapRecord> }>

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const encodePixels = (pixels: Uint8Array): string => {
  let result = ''
  for (let index = 0; index < pixels.length; index += 3) {
    const a = pixels[index] ?? 0
    const b = pixels[index + 1] ?? 0
    const c = pixels[index + 2] ?? 0
    result += alphabet.charAt(a >> 2) + alphabet.charAt(((a & 3) << 4) | (b >> 4))
    result += index + 1 < pixels.length ? alphabet.charAt(((b & 15) << 2) | (c >> 6)) : '='
    result += index + 2 < pixels.length ? alphabet.charAt(c & 63) : '='
  }
  return result
}

const decodePixels = (encoded: unknown): Uint8Array | null => {
  if (typeof encoded !== 'string' || encoded.length !== Math.ceil(MAP_PIXELS / 3) * 4 ||
      !/^[A-Za-z0-9+/]+==$/.test(encoded)) return null
  const pixels = new Uint8Array(MAP_PIXELS)
  let output = 0
  for (let index = 0; index < encoded.length; index += 4) {
    const a = alphabet.indexOf(encoded[index] ?? '')
    const b = alphabet.indexOf(encoded[index + 1] ?? '')
    const c = encoded[index + 2] === '=' ? 0 : alphabet.indexOf(encoded[index + 2] ?? '')
    const d = encoded[index + 3] === '=' ? 0 : alphabet.indexOf(encoded[index + 3] ?? '')
    if (a < 0 || b < 0 || c < 0 || d < 0) return null
    if (output < MAP_PIXELS) pixels[output++] = (a << 2) | (b >> 4)
    if (output < MAP_PIXELS) pixels[output++] = ((b & 15) << 4) | (c >> 2)
    if (output < MAP_PIXELS) pixels[output++] = ((c & 3) << 6) | d
  }
  return encodePixels(pixels) === encoded ? pixels : null
}

export const snapshotMapLedger = (ledger: MapLedger): MapSnapshot => ({
  version: 1,
  nextId: ledger.nextId,
  maps: ledger.maps.map((map) => ({ ...map, center: { ...map.center }, pixels: encodePixels(map.pixels) })),
})

const validCenter = (value: unknown): value is { x: number; z: number } =>
  isRecord(value) && typeof value['x'] === 'number' && Number.isSafeInteger(value['x']) &&
  typeof value['z'] === 'number' && Number.isSafeInteger(value['z'])

const validScale = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 4

export const decodeMapLedger = (value: unknown): MapLedger | null => {
  if (!isRecord(value) || value['version'] !== 1 || typeof value['nextId'] !== 'number' ||
      !Number.isSafeInteger(value['nextId']) || value['nextId'] < 1 ||
      !Array.isArray(value['maps']) || value['maps'].length > MAX_MAPS) return null
  const nextId = value['nextId']
  const maps: Array<MapRecord> = []
  const ids = new Set<number>()
  for (const entry of value['maps']) {
    if (!isRecord(entry) || typeof entry['id'] !== 'number' || !MapId.is(entry['id']) ||
        entry['id'] < 1 || entry['id'] >= nextId || ids.has(entry['id']) ||
        !isDimension(entry['dimension']) || !validCenter(entry['center']) || !validScale(entry['scale'])) return null
    const pixels = decodePixels(entry['pixels'])
    if (pixels === null) return null
    ids.add(entry['id'])
    maps.push({ id: MapId(entry['id']), dimension: entry['dimension'],
      center: { x: entry['center']['x'], z: entry['center']['z'] }, scale: entry['scale'], pixels })
  }
  return { nextId, maps }
}

export const MapSnapshotSchema: Schema.Codec<MapSnapshot, unknown> = Schema.declare(
  (value: unknown): value is MapSnapshot => decodeMapLedger(value) !== null,
)

export const viewMap = (map: MapRecord): MapView => ({
  ...map,
  center: { ...map.center },
  pixels: Array.from(map.pixels, (pixel) => pixel === 0 ? null : pixel),
})
