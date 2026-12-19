import { describe, expect, it } from 'vitest'
import { MapId } from '@nerima-games/mc-kernel'
import { decodeMapLedger, MAP_PIXELS, snapshotMapLedger } from '../src/domain/map-data'

describe('map ledger codec', () => {
  it('round trips pixels and preserves maps without item references', () => {
    const pixels = new Uint8Array(MAP_PIXELS)
    pixels[0] = 1
    pixels[MAP_PIXELS - 1] = 255
    const ledger = { nextId: 2, maps: [{ id: MapId(1), dimension: 'overworld' as const,
      center: { x: -64, z: 64 }, scale: 0, pixels }] }
    const snapshot = snapshotMapLedger(ledger)
    expect(snapshot.maps[0]?.pixels.length).toBe(21848)
    expect(decodeMapLedger(snapshot)).toEqual(ledger)
  })

  it('rejects malformed, duplicate and out of range records', () => {
    const snapshot = snapshotMapLedger({ nextId: 2, maps: [{ id: MapId(1), dimension: 'overworld',
      center: { x: 0, z: 0 }, scale: 0, pixels: new Uint8Array(MAP_PIXELS) }] })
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
})
