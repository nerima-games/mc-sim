import { BlockAxis, isDimension, MapId } from '@nerima-games/mc-kernel'
import type { BlockAxis as BlockAxisValue, Dimension, MapId as MapIdValue } from '@nerima-games/mc-kernel'
import { Brand, Schema } from 'effect'

export const MAP_SIDE = 128
export const MAP_PIXELS: number = MAP_SIDE * MAP_SIDE
export const MAX_MAPS = 1024

export type MapScale = 0 | 1 | 2 | 3 | 4
export type MapColor = number & Brand.Brand<'MapColor'>
export const MapColor: Brand.Constructor<MapColor> = Brand.make((value) =>
  Number.isInteger(value) && value >= 1 && value <= 255 ? true : 'Map color must be an integer in [1, 255]',
)
export type EncodedMapPixels = string & Brand.Brand<'EncodedMapPixels'>
export const EncodedMapPixels: Brand.Constructor<EncodedMapPixels> = Brand.make((value) =>
  typeof value === 'string' && value.length === Math.ceil(MAP_PIXELS / 3) * 4 && /^[A-Za-z0-9+/]+==$/.test(value)
    ? true : 'Expected base64-encoded map pixels',
)
export type MapPixels = Uint8Array & Brand.Brand<'MapPixels'>
export const MapPixels: Brand.Constructor<MapPixels> = Brand.make((value) =>
  value instanceof Uint8Array && value.length === MAP_PIXELS ? true : 'Expected exactly 16384 map pixels',
)

export type MapView = Readonly<{
  id: MapIdValue
  dimension: Dimension
  center: Readonly<{ x: BlockAxisValue; z: BlockAxisValue }>
  scale: MapScale
  pixels: ReadonlyArray<MapColor | null>
}>

export type MapRecord = Readonly<{
  id: MapIdValue
  dimension: Dimension
  center: Readonly<{ x: BlockAxisValue; z: BlockAxisValue }>
  scale: MapScale
  pixels: MapPixels
}>

export type MapSnapshot = Readonly<{
  version: 1
  nextId: MapIdValue
  maps: ReadonlyArray<Readonly<{
    id: MapIdValue
    dimension: Dimension
    center: Readonly<{ x: BlockAxisValue; z: BlockAxisValue }>
    scale: MapScale
    pixels: EncodedMapPixels
  }>>
}>

export type MapLedger = Readonly<{ nextId: MapIdValue; maps: ReadonlyArray<MapRecord> }>

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const encodePixels = (pixels: MapPixels): EncodedMapPixels => {
  let result = ''
  const bytes = new DataView(pixels.buffer, pixels.byteOffset, pixels.byteLength)
  for (let index = 0; index < MAP_PIXELS - 1; index += 3) {
    const a = bytes.getUint8(index)
    const b = bytes.getUint8(index + 1)
    const c = bytes.getUint8(index + 2)
    result += alphabet.charAt(a >> 2) + alphabet.charAt(((a & 3) << 4) | (b >> 4))
    result += alphabet.charAt(((b & 15) << 2) | (c >> 6)) + alphabet.charAt(c & 63)
  }
  const last = bytes.getUint8(MAP_PIXELS - 1)
  result += `${alphabet.charAt(last >> 2)}${alphabet.charAt((last & 3) << 4)}==`
  return EncodedMapPixels(result)
}

const decodePixels = (encoded: unknown): MapPixels | null => {
  if (typeof encoded !== 'string' || encoded.length !== Math.ceil(MAP_PIXELS / 3) * 4 ||
      !/^[A-Za-z0-9+/]+==$/.test(encoded)) return null
  const pixels = new Uint8Array(MAP_PIXELS)
  let output = 0
  for (let index = 0; index < encoded.length - 4; index += 4) {
    const a = alphabet.indexOf(encoded.charAt(index))
    const b = alphabet.indexOf(encoded.charAt(index + 1))
    const c = alphabet.indexOf(encoded.charAt(index + 2))
    const d = alphabet.indexOf(encoded.charAt(index + 3))
    pixels[output++] = (a << 2) | (b >> 4)
    pixels[output++] = ((b & 15) << 4) | (c >> 2)
    pixels[output++] = ((c & 3) << 6) | d
  }
  const a = alphabet.indexOf(encoded.charAt(encoded.length - 4))
  const b = alphabet.indexOf(encoded.charAt(encoded.length - 3))
  pixels[output] = (a << 2) | (b >> 4)
  const validated = MapPixels(pixels)
  return encodePixels(validated) === encoded ? validated : null
}

export const snapshotMapLedger = (ledger: MapLedger): MapSnapshot => ({
  version: 1,
  nextId: ledger.nextId,
  maps: ledger.maps.map((map) => ({ ...map, center: { ...map.center }, pixels: encodePixels(map.pixels) })),
})

const validCenter = (value: unknown): value is { x: BlockAxisValue; z: BlockAxisValue } =>
  isRecord(value) && typeof value['x'] === 'number' && BlockAxis.is(value['x']) &&
  typeof value['z'] === 'number' && BlockAxis.is(value['z'])

const validScale = (value: unknown): value is MapScale =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 4

export const MapLedgerSchema: Schema.Codec<MapLedger, unknown> = Schema.declare((value: unknown): value is MapLedger => {
  if (!isRecord(value) || typeof value['nextId'] !== 'number' || !Number.isSafeInteger(value['nextId']) ||
      value['nextId'] < 1 || !Array.isArray(value['maps']) || value['maps'].length > MAX_MAPS) return false
  const ids = new Set<number>()
  for (const entry of value['maps']) {
    if (!isRecord(entry) || typeof entry['id'] !== 'number' || !MapId.is(entry['id']) ||
        entry['id'] < 1 || entry['id'] >= value['nextId'] || ids.has(entry['id']) ||
        !isDimension(entry['dimension']) || !validCenter(entry['center']) || !validScale(entry['scale']) ||
        !(entry['pixels'] instanceof Uint8Array) || entry['pixels'].length !== MAP_PIXELS) return false
    ids.add(entry['id'])
  }
  return true
})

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
  return { nextId: MapId(nextId), maps }
}

export const MapSnapshotSchema: Schema.Codec<MapSnapshot, unknown> = Schema.declare(
  (value: unknown): value is MapSnapshot => decodeMapLedger(value) !== null,
)

export const viewMap = (map: MapRecord): MapView => ({
  ...map,
  center: { ...map.center },
  pixels: Array.from(map.pixels, (pixel) => pixel === 0 ? null : MapColor(pixel)),
})
