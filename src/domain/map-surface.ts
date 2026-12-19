import type { BlockAxis, BlockId, Dimension } from '@nerima-games/mc-kernel'
import type { Effect } from 'effect'

export type SurfaceColumn =
  | Readonly<{ kind: 'surface'; y: BlockAxis; block: BlockId }>
  | Readonly<{ kind: 'empty' }>
  | Readonly<{ kind: 'unloaded' }>

export type SurfaceError = Readonly<{ kind: 'unavailable' }>

export type MapSurfacePort = Readonly<{
  readColumn: (dimension: Dimension, x: BlockAxis, z: BlockAxis) => Effect.Effect<SurfaceColumn, SurfaceError>
}>

export type MapColorPort = (block: BlockId) => number | null
