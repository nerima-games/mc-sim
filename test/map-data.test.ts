import { describe, expect, it } from 'vitest'
import { BlockAxis, MapId } from '@nerima-games/mc-kernel'
import { Result, Schema } from 'effect'
import { decodeMapLedger, EncodedMapPixels, MAP_PIXELS, MapColor, MapPixels, MapSnapshotSchema, snapshotMapLedger } from '../src/domain/map-data'

describe('map ledger codec', () => {
  it('round trips pixels and preserves maps without item references', () => {
    const pixels = new Uint8Array(MAP_PIXELS)
    pixels[0] = 1
    pixels[MAP_PIXELS - 1] = 255
    const ledger = { nextId: MapId(2), maps: [{ id: MapId(1), dimension: 'overworld' as const,
      center: { x: BlockAxis(-64), z: BlockAxis(64) }, scale: 0 as const, pixels: MapPixels(pixels) }] }
    const snapshot = snapshotMapLedger(ledger)
    expect(snapshot.maps[0]?.pixels.length).toBe(21848)
    expect(decodeMapLedger(snapshot)).toEqual(ledger)
  })

  it('rejects malformed, duplicate and out of range records', () => {
    const snapshot = snapshotMapLedger({ nextId: MapId(2), maps: [{ id: MapId(1), dimension: 'overworld',
      center: { x: BlockAxis(0), z: BlockAxis(0) }, scale: 0, pixels: MapPixels(new Uint8Array(MAP_PIXELS)) }] })
    const entry = snapshot.maps[0]!
    for (const value of [
      { ...snapshot, version: 2 },
      { ...snapshot, nextId: 1 },
      { ...snapshot, maps: [entry, entry] },
      { ...snapshot, maps: [{ ...entry, id: 0 }] },
      { ...snapshot, maps: [{ ...entry, scale: 5 }] },
      { ...snapshot, maps: [{ ...entry, pixels: entry.pixels.slice(1) }] },
      { ...snapshot, maps: Array(1025).fill(entry) },
    ]) expect(decodeMapLedger(value)).toBeNull()
  })

  it('rejects malformed metadata and noncanonical base64', () => {
    const snapshot = snapshotMapLedger({ nextId: MapId(2), maps: [{ id: MapId(1), dimension: 'overworld',
      center: { x: BlockAxis(0), z: BlockAxis(0) }, scale: 0, pixels: MapPixels(new Uint8Array(MAP_PIXELS)) }] })
    const entry = snapshot.maps[0]!
    for (const value of [null, {}, { ...snapshot, nextId: -1 }, { ...snapshot, maps: null },
      { ...snapshot, maps: [null] }, { ...snapshot, maps: [{ ...entry, dimension: 'invalid' }] },
      { ...snapshot, maps: [{ ...entry, center: { x: 0.5, z: 0 } }] },
      { ...snapshot, maps: [{ ...entry, center: { x: 0, z: NaN } }] },
      { ...snapshot, maps: [{ ...entry, scale: -1 }] },
      { ...snapshot, maps: [{ ...entry, scale: 1.5 }] },
      { ...snapshot, maps: [{ ...entry, pixels: `${entry.pixels.slice(0, -3)}B==` }] },
      { ...snapshot, maps: [{ ...entry, pixels: `${entry.pixels.slice(0, -1)}!` }] },
    ]) expect(decodeMapLedger(value)).toBeNull()
    expect(MapColor.is(0)).toBe(false)
    expect(MapColor.is(255)).toBe(true)
    expect(EncodedMapPixels.is('invalid')).toBe(false)
    expect(EncodedMapPixels.is(entry.pixels)).toBe(true)
    expect(Result.isSuccess(Schema.decodeUnknownResult(MapSnapshotSchema)(snapshot))).toBe(true)
    expect(Result.isFailure(Schema.decodeUnknownResult(MapSnapshotSchema)({ ...snapshot, version: 2 }))).toBe(true)
    expect(MapPixels.is(new Uint8Array(1))).toBe(false)
  })
})
