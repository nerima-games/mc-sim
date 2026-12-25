import { BlockAxis, NonNegativeTickCount } from '@nerima-games/mc-kernel'
import type { BlockLength } from '@nerima-games/mc-physics'
import { Result, Schema } from 'effect'

export type MobPathCell = Readonly<{ x: BlockAxis; y: BlockAxis; z: BlockAxis }>

export type MobPathStep =
  | (MobPathCell & Readonly<{ action: 'start' | 'walk' | 'jump' | 'fall' }>)
  | (MobPathCell & Readonly<{ action: 'climb'; wall: Readonly<{ x: -1 | 0 | 1; z: -1 | 0 | 1 }> }>)

export type MobPathProfile =
  | Readonly<{ kind: 'ground'; width: BlockLength; height: BlockLength; canJump: boolean }>
  | Readonly<{ kind: 'spider'; width: BlockLength; height: BlockLength }>
  | Readonly<{ kind: 'swimmer'; width: BlockLength; height: BlockLength }>
  | Readonly<{ kind: 'flyer'; width: BlockLength; height: BlockLength }>

export type MobPathWorldPort = Readonly<{
  isPassable: (cell: MobPathCell) => boolean
  hasSupport: (cell: MobPathCell) => boolean
  hazardAt: (cell: MobPathCell) => 'water' | 'lava' | 'cactus' | 'fire' | null
}>

export type MobPathRequest = Readonly<{
  start: MobPathCell
  goal: MobPathCell
  profile: MobPathProfile
}>

export type MobPathTickInput = Readonly<{
  requests: ReadonlyArray<MobPathRequest>
  world: MobPathWorldPort
  settings?: MobPathfindingSettings
  /** Zero-based request index to resume from; pass `nextSearchCursor` back next tick. */
  searchCursor?: NonNegativeTickCount
}>

export type MobPathfindingSettings = Readonly<{
  maxNodesPerSearch: NonNegativeTickCount
  maxSearchesPerTick: NonNegativeTickCount
  maxFallDistance: BlockAxis
}>

export const DEFAULT_MOB_PATHFINDING_SETTINGS: MobPathfindingSettings = Object.freeze({
  maxNodesPerSearch: NonNegativeTickCount(256),
  maxSearchesPerTick: NonNegativeTickCount(8),
  maxFallDistance: BlockAxis(3),
})

export type MobPathFailure =
  | Readonly<{ _tag: 'InvalidInput'; field: 'request' | 'start' | 'goal' | 'profile' }>
  | Readonly<{ _tag: 'UnsupportedProfile'; kind: 'swimmer' | 'flyer' }>
  | Readonly<{ _tag: 'NoPath' }>
  | Readonly<{ _tag: 'NodeBudgetExhausted'; maxNodes: NonNegativeTickCount; expandedNodes: NonNegativeTickCount }>
  | Readonly<{ _tag: 'TickBudgetExhausted'; maxSearches: NonNegativeTickCount }>

export type MobPathOutcome =
  | Readonly<{ _tag: 'PathFound'; path: ReadonlyArray<MobPathStep>; expandedNodes: NonNegativeTickCount }>
  | Readonly<{ _tag: 'PathFailed'; failure: MobPathFailure }>

export type MobPathTickPlan =
  | Readonly<{
      _tag: 'InvalidMobPathfindingInput'
      field: 'input' | 'requests' | 'world' | 'searchCursor'
    }>
  | Readonly<{
      _tag: 'InvalidMobPathfindingSettings'
      field: keyof MobPathfindingSettings | 'settings'
    }>
  | Readonly<{
      _tag: 'MobPathsPlanned'
      outcomes: ReadonlyArray<MobPathOutcome>
      searchesPerformed: NonNegativeTickCount
      expandedNodes: NonNegativeTickCount
      nextSearchCursor: NonNegativeTickCount
    }>

const BlockAxisSchema = Schema.Int.check(Schema.makeFilter(Number.isSafeInteger)).pipe(Schema.brand('BlockAxis'))
// Keep per-node world queries bounded even when a caller supplies an oversized profile.
const MAX_MOB_PATH_DIMENSION = 8
// Bound vertical neighbor generation; the default fall distance is three blocks.
const MAX_MOB_FALL_DISTANCE = 16
const MobDimensionSchema = Schema.Finite.check(
  Schema.makeFilter((value) => value > 0 && value <= MAX_MOB_PATH_DIMENSION),
).pipe(Schema.brand('BlockLength'))
const NonNegativeTickCountSchema = Schema.Int.check(
  Schema.makeFilter((value) => Number.isSafeInteger(value) && value >= 0),
).pipe(Schema.brand('NonNegativeTickCount'))
const PositiveTickCountSchema = Schema.Int.check(
  Schema.makeFilter((value) => Number.isSafeInteger(value) && value > 0),
).pipe(Schema.brand('NonNegativeTickCount'))
const MobFallDistanceSchema = Schema.Int.check(
  Schema.makeFilter((value) => Number.isSafeInteger(value) && value >= 1 && value <= MAX_MOB_FALL_DISTANCE),
).pipe(Schema.brand('BlockAxis'))

const MobPathCellFields = {
  x: BlockAxisSchema,
  y: BlockAxisSchema,
  z: BlockAxisSchema,
}

export const MobPathCellSchema: Schema.Codec<MobPathCell, unknown> = Schema.Struct(MobPathCellFields)

const ClimbWallSchema = Schema.Struct({
  x: Schema.Literals([-1, 0, 1]),
  z: Schema.Literals([-1, 0, 1]),
}).check(Schema.makeFilter((wall) => (wall.x === 0) !== (wall.z === 0)))

export const MobPathStepSchema: Schema.Codec<MobPathStep, unknown> = Schema.Union([
  Schema.Struct({ ...MobPathCellFields, action: Schema.Literals(['start', 'walk', 'jump', 'fall']) }),
  Schema.Struct({
    ...MobPathCellFields,
    action: Schema.Literal('climb'),
    wall: ClimbWallSchema,
  }),
])

const MobPathProfileSchemaInternal = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('ground'), width: MobDimensionSchema, height: MobDimensionSchema, canJump: Schema.Boolean }),
  Schema.Struct({ kind: Schema.Literal('spider'), width: MobDimensionSchema, height: MobDimensionSchema }),
  Schema.Struct({ kind: Schema.Literal('swimmer'), width: MobDimensionSchema, height: MobDimensionSchema }),
  Schema.Struct({ kind: Schema.Literal('flyer'), width: MobDimensionSchema, height: MobDimensionSchema }),
])

export const MobPathProfileSchema: Schema.Codec<MobPathProfile, unknown> = MobPathProfileSchemaInternal

export const MobPathRequestSchema: Schema.Codec<MobPathRequest, unknown> = Schema.Struct({
  start: MobPathCellSchema,
  goal: MobPathCellSchema,
  profile: MobPathProfileSchema,
})

const MobPathfindingSettingsSchemaInternal = Schema.Struct({
  maxNodesPerSearch: PositiveTickCountSchema,
  maxSearchesPerTick: PositiveTickCountSchema,
  maxFallDistance: MobFallDistanceSchema,
}).check(Schema.makeFilter((settings) => Number(settings.maxNodesPerSearch) * Number(settings.maxSearchesPerTick) <= Number.MAX_SAFE_INTEGER))

export const MobPathfindingSettingsSchema: Schema.Codec<MobPathfindingSettings, unknown> = MobPathfindingSettingsSchemaInternal

const MobPathFailureSchemaInternal = Schema.Union([
  Schema.TaggedStruct('InvalidInput', { field: Schema.Literals(['request', 'start', 'goal', 'profile']) }),
  Schema.TaggedStruct('UnsupportedProfile', { kind: Schema.Literals(['swimmer', 'flyer']) }),
  Schema.TaggedStruct('NoPath', {}),
  Schema.TaggedStruct('NodeBudgetExhausted', { maxNodes: NonNegativeTickCountSchema, expandedNodes: NonNegativeTickCountSchema }),
  Schema.TaggedStruct('TickBudgetExhausted', { maxSearches: NonNegativeTickCountSchema }),
])

export const MobPathFailureSchema: Schema.Codec<MobPathFailure, unknown> = MobPathFailureSchemaInternal

export const MobPathOutcomeSchema: Schema.Codec<MobPathOutcome, unknown> = Schema.Union([
  Schema.TaggedStruct('PathFound', { path: Schema.Array(MobPathStepSchema), expandedNodes: NonNegativeTickCountSchema }),
  Schema.TaggedStruct('PathFailed', { failure: MobPathFailureSchema }),
])

const InvalidMobPathfindingSettingsSchema = Schema.TaggedStruct('InvalidMobPathfindingSettings', {
  field: Schema.Literals(['maxNodesPerSearch', 'maxSearchesPerTick', 'maxFallDistance', 'settings']),
})

const InvalidMobPathfindingInputSchema = Schema.TaggedStruct('InvalidMobPathfindingInput', {
  field: Schema.Literals(['input', 'requests', 'world', 'searchCursor']),
})

export const MobPathTickPlanSchema: Schema.Codec<MobPathTickPlan, unknown> = Schema.Union([
  InvalidMobPathfindingInputSchema,
  InvalidMobPathfindingSettingsSchema,
  Schema.TaggedStruct('MobPathsPlanned', {
    outcomes: Schema.Array(MobPathOutcomeSchema),
    searchesPerformed: NonNegativeTickCountSchema,
    expandedNodes: NonNegativeTickCountSchema,
    nextSearchCursor: NonNegativeTickCountSchema,
  }),
])

type SearchSettings = MobPathfindingSettings

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isCell = (value: unknown): value is MobPathCell =>
  isRecord(value) &&
  Number.isSafeInteger(value['x']) &&
  Number.isSafeInteger(value['y']) &&
  Number.isSafeInteger(value['z'])

const isProfileKind = (kind: unknown): kind is MobPathProfile['kind'] =>
  kind === 'ground' || kind === 'spider' || kind === 'swimmer' || kind === 'flyer'

const isWorldPort = (value: unknown): value is MobPathWorldPort =>
  isRecord(value) &&
  typeof value['isPassable'] === 'function' &&
  typeof value['hasSupport'] === 'function' &&
  typeof value['hazardAt'] === 'function'


const isValidProfile = (profile: unknown): profile is MobPathProfile => {
  if (!isRecord(profile) || !isProfileKind(profile['kind'])) return false
  if (typeof profile['width'] !== 'number' || !Number.isFinite(profile['width']) || profile['width'] <= 0 || profile['width'] > MAX_MOB_PATH_DIMENSION) return false
  if (typeof profile['height'] !== 'number' || !Number.isFinite(profile['height']) || profile['height'] <= 0 || profile['height'] > MAX_MOB_PATH_DIMENSION) return false
  return profile['kind'] !== 'ground' || typeof profile['canJump'] === 'boolean'
}

const invalidSettingsField = (settings: unknown): keyof MobPathfindingSettings | 'settings' | undefined => {
  if (!isRecord(settings)) return 'settings'
  const budgets: ReadonlyArray<'maxNodesPerSearch' | 'maxSearchesPerTick'> = [
    'maxNodesPerSearch', 'maxSearchesPerTick',
  ]
  for (const field of budgets) {
    const value = settings[field]
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) return field
  }
  const fallDistance = settings['maxFallDistance']
  if (typeof fallDistance !== 'number' || !Number.isSafeInteger(fallDistance) || fallDistance < 1 || fallDistance > MAX_MOB_FALL_DISTANCE) {
    return 'maxFallDistance'
  }
  const maxNodes = settings['maxNodesPerSearch']
  const maxSearches = settings['maxSearchesPerTick']
  if (typeof maxNodes !== 'number' || typeof maxSearches !== 'number' || maxNodes * maxSearches > Number.MAX_SAFE_INTEGER) {
    return 'maxNodesPerSearch'
  }
  return undefined
}

type Move =
  | Readonly<{ action: 'start' | 'walk' | 'jump' | 'fall' }>
  | Readonly<{ action: 'climb'; wall: Readonly<{ x: -1 | 0 | 1; z: -1 | 0 | 1 }> }>

type SearchColumn = {
  readonly x: BlockAxis
  readonly z: BlockAxis
  readonly cells: Array<SearchCell | undefined>
  footprint: ReadonlyArray<SearchColumn> | undefined
  neighbours: ReadonlyArray<SearchColumn | undefined> | undefined
}

type SearchCell = {
  readonly position: MobPathCell
  readonly column: SearchColumn
  passable: boolean | undefined
  supportive: boolean | undefined
  hazardFree: boolean | undefined
  bodyClear: boolean | undefined
  standable: boolean | undefined
  bestG: number
  closed: boolean
}

type SearchGrid = Readonly<{
  world: MobPathWorldPort
  halfWidth: number
  heightInBlocks: number
  baseY: number
  columns: Map<number, Map<number, SearchColumn>>
}>

type QueueEntry = Readonly<{
  cell: SearchCell
  g: number
  h: number
  f: number
  move: Move
  parent: QueueEntry | undefined
}>

const compareEntries = (left: QueueEntry, right: QueueEntry): number =>
  left.f - right.f ||
  left.h - right.h ||
  left.cell.position.z - right.cell.position.z ||
  left.cell.position.x - right.cell.position.x ||
  left.cell.position.y - right.cell.position.y

type HeapNode = {
  entry: QueueEntry
  left: HeapNode | undefined
  right: HeapNode | undefined
  rank: number
}

const heapRank = (node: HeapNode | undefined): number => node?.rank ?? 0

const mergeHeaps = (left: HeapNode | undefined, right: HeapNode | undefined): HeapNode | undefined => {
  if (left === undefined) return right
  if (right === undefined) return left

  let first = left
  let second = right
  if (compareEntries(first.entry, second.entry) > 0) {
    first = right
    second = left
  }

  first.right = mergeHeaps(first.right, second)
  if (heapRank(first.left) < heapRank(first.right)) {
    const previousLeft = first.left
    first.left = first.right
    first.right = previousLeft
  }
  first.rank = heapRank(first.right) + 1
  return first
}

class MinHeap {
  private root: HeapNode | undefined
  private sizeValue = 0

  public get length(): number {
    return this.sizeValue
  }

  public push(value: QueueEntry): void {
    this.root = mergeHeaps(this.root, { entry: value, left: undefined, right: undefined, rank: 1 })
    this.sizeValue += 1
  }

  public pop(): QueueEntry | undefined {
    const first = this.root
    if (first === undefined) return undefined
    this.root = mergeHeaps(first.left, first.right)
    this.sizeValue -= 1
    return first.entry
  }
}

const heuristic = (from: MobPathCell, to: MobPathCell, maxFallDistance: number): number =>
  Math.abs(from.x - to.x) +
  Math.abs(from.z - to.z) +
  Math.abs(from.y - to.y) / maxFallDistance

const isBlockAxis = (value: number): value is BlockAxis => Number.isSafeInteger(value)

const columnAt = (grid: SearchGrid, x: number, z: number): SearchColumn | undefined => {
  let row = grid.columns.get(x)
  const known = row?.get(z)
  if (known !== undefined) return known
  if (!isBlockAxis(x) || !isBlockAxis(z)) return undefined
  if (row === undefined) {
    row = new Map()
    grid.columns.set(x, row)
  }
  const column: SearchColumn = { x, z, cells: [], footprint: undefined, neighbours: undefined }
  row.set(z, column)
  return column
}

const cellAt = (grid: SearchGrid, column: SearchColumn, y: number): SearchCell | undefined => {
  const offset = y - grid.baseY
  const index = offset >= 0 ? offset * 2 : offset * -2 - 1
  const known = column.cells[index]
  if (known !== undefined) return known
  if (!isBlockAxis(y)) return undefined
  const cell: SearchCell = {
    position: { x: column.x, y, z: column.z },
    column,
    passable: undefined,
    supportive: undefined,
    hazardFree: undefined,
    bodyClear: undefined,
    standable: undefined,
    bestG: Number.POSITIVE_INFINITY,
    closed: false,
  }
  column.cells[index] = cell
  return cell
}

const isPassable = (grid: SearchGrid, cell: SearchCell): boolean =>
  cell.passable ??= grid.world.isPassable(cell.position)

const isSupportive = (grid: SearchGrid, cell: SearchCell): boolean =>
  cell.supportive ??= grid.world.hasSupport(cell.position)

const isHazardFree = (grid: SearchGrid, cell: SearchCell): boolean =>
  cell.hazardFree ??= grid.world.hazardAt(cell.position) === null

const footprintColumns = (grid: SearchGrid, column: SearchColumn): ReadonlyArray<SearchColumn> => {
  const { halfWidth } = grid
  const minX = Math.floor(column.x + 0.5 - halfWidth + 1e-10)
  const maxX = Math.floor(column.x + 0.5 + halfWidth - 1e-10)
  const minZ = Math.floor(column.z + 0.5 - halfWidth + 1e-10)
  const maxZ = Math.floor(column.z + 0.5 + halfWidth - 1e-10)
  const columns: Array<SearchColumn> = []
  for (let x = minX; x <= maxX; x += 1) {
    for (let z = minZ; z <= maxZ; z += 1) {
      const covered = columnAt(grid, x, z)
      if (covered === undefined) return []
      columns.push(covered)
    }
  }
  return columns
}

const footprintOf = (grid: SearchGrid, column: SearchColumn): ReadonlyArray<SearchColumn> =>
  column.footprint ??= footprintColumns(grid, column)

const computeBodyClear = (grid: SearchGrid, cell: SearchCell): boolean => {
  const footprint = footprintOf(grid, cell.column)
  if (footprint.length === 0 || !Number.isSafeInteger(cell.position.y + (grid.heightInBlocks - 1))) return false
  for (const column of footprint) {
    for (let offset = 0; offset < grid.heightInBlocks; offset += 1) {
      const occupied = cellAt(grid, column, cell.position.y + offset)
      if (occupied === undefined || !isPassable(grid, occupied) || !isHazardFree(grid, occupied)) return false
    }
  }
  return true
}

const isBodyClear = (grid: SearchGrid, cell: SearchCell): boolean =>
  cell.bodyClear ??= computeBodyClear(grid, cell)

const computeStandable = (grid: SearchGrid, cell: SearchCell): boolean => {
  if (!isBodyClear(grid, cell)) return false
  for (const column of footprintOf(grid, cell.column)) {
    const support = cellAt(grid, column, cell.position.y - 1)
    if (support === undefined || !isSupportive(grid, support) || !isHazardFree(grid, support)) return false
  }
  return true
}

const canStand = (grid: SearchGrid, cell: SearchCell): boolean =>
  cell.standable ??= computeStandable(grid, cell)

const horizontalDirections = [
  { x: 1, z: 0 },
  { x: -1, z: 0 },
  { x: 0, z: 1 },
  { x: 0, z: -1 },
] as const

const neighboursOf = (grid: SearchGrid, column: SearchColumn): ReadonlyArray<SearchColumn | undefined> =>
  column.neighbours ??= horizontalDirections.map(({ x, z }) => columnAt(grid, column.x + x, column.z + z))

const START: Move = { action: 'start' }
const WALK: Move = { action: 'walk' }
const JUMP: Move = { action: 'jump' }
const FALL: Move = { action: 'fall' }

/** Wall preference order; `neighbour` indexes `horizontalDirections`. */
const climbs: ReadonlyArray<Readonly<{ neighbour: number; move: Move }>> = [
  { neighbour: 3, move: { action: 'climb', wall: { x: 0, z: -1 } } },
  { neighbour: 0, move: { action: 'climb', wall: { x: 1, z: 0 } } },
  { neighbour: 2, move: { action: 'climb', wall: { x: 0, z: 1 } } },
  { neighbour: 1, move: { action: 'climb', wall: { x: -1, z: 0 } } },
]

const touchesWall = (grid: SearchGrid, cell: SearchCell, neighbour: number): boolean => {
  for (const column of footprintOf(grid, cell.column)) {
    const wallColumn = neighboursOf(grid, column)[neighbour]
    if (wallColumn === undefined) continue
    for (let offset = 0; offset < grid.heightInBlocks; offset += 1) {
      const side = cellAt(grid, wallColumn, cell.position.y + offset)
      if (side !== undefined && !isPassable(grid, side) && isSupportive(grid, side)) return true
    }
  }
  return false
}

const climbMove = (grid: SearchGrid, cell: SearchCell): Move | undefined =>
  climbs.find(({ neighbour }) => touchesWall(grid, cell, neighbour))?.move

const pathTo = (start: MobPathCell, goalEntry: QueueEntry): ReadonlyArray<MobPathStep> => {
  const path: Array<MobPathStep> = []
  for (let entry: QueueEntry | undefined = goalEntry; entry !== undefined; entry = entry.parent) {
    path.push({ ...(entry.parent === undefined ? start : entry.cell.position), ...entry.move })
  }
  return path.reverse()
}

type Search = Readonly<{
  grid: SearchGrid
  open: MinHeap
  goal: MobPathCell
  maxFallDistance: number
  canJump: boolean
  canClimb: boolean
}>

const enqueue = (search: Search, cell: SearchCell, g: number, move: Move, parent: QueueEntry | undefined): void => {
  if (cell.closed || cell.bestG <= g) return
  cell.bestG = g
  const h = heuristic(cell.position, search.goal, search.maxFallDistance)
  search.open.push({ cell, g, h, f: g + h, move, parent })
}

const enqueueStanding = (search: Search, cell: SearchCell | undefined, move: Move, parent: QueueEntry): void => {
  if (cell === undefined || !canStand(search.grid, cell)) return
  enqueue(search, cell, parent.g + 1 + Math.abs(cell.position.y - parent.cell.position.y), move, parent)
}

const enqueueFalls = (search: Search, column: SearchColumn, parent: QueueEntry): void => {
  for (let fall = 1; fall <= search.maxFallDistance; fall += 1) {
    const landing = cellAt(search.grid, column, parent.cell.position.y - fall)
    if (landing === undefined || !isBodyClear(search.grid, landing)) return
    enqueueStanding(search, landing, FALL, parent)
  }
}

const clearCellAbove = (grid: SearchGrid, cell: SearchCell): SearchCell | undefined => {
  const up = cellAt(grid, cell.column, cell.position.y + 1)
  return up !== undefined && isBodyClear(grid, up) ? up : undefined
}

const enqueueClimb = (search: Search, parent: QueueEntry): void => {
  const { grid } = search
  const { cell } = parent
  const up = clearCellAbove(grid, cell)
  if (up === undefined) return
  const climb = climbMove(grid, up) ?? climbMove(grid, cell)
  if (climb !== undefined) enqueue(search, up, parent.g + 2, climb, parent)
}

const expand = (search: Search, entry: QueueEntry): void => {
  const { grid } = search
  const { column: origin, position: { y } } = entry.cell
  const canJump = search.canJump && clearCellAbove(grid, entry.cell) !== undefined
  for (const column of neighboursOf(grid, origin)) {
    if (column === undefined) continue
    enqueueStanding(search, cellAt(grid, column, y), WALK, entry)
    if (canJump) enqueueStanding(search, cellAt(grid, column, y + 1), JUMP, entry)
    enqueueFalls(search, column, entry)
  }
  if (search.canClimb) enqueueClimb(search, entry)
}

const isGoal = (search: Search, { x, y, z }: MobPathCell): boolean =>
  x === search.goal.x && y === search.goal.y && z === search.goal.z

const searchPath = (
  request: MobPathRequest,
  world: MobPathWorldPort,
  settings: SearchSettings,
): MobPathOutcome => {
  const { start, goal, profile } = request
  const grid: SearchGrid = {
    world,
    halfWidth: profile.width / 2,
    heightInBlocks: Math.ceil(profile.height),
    baseY: start.y,
    columns: new Map(),
  }
  // Adding zero keeps a -0 coordinate from leaking into cells derived from the start column.
  const startColumn = columnAt(grid, start.x + 0, start.z + 0)
  const startCell = startColumn && cellAt(grid, startColumn, start.y + 0)
  if (startCell === undefined || !isBodyClear(grid, startCell)) {
    return { _tag: 'PathFailed', failure: { _tag: 'NoPath' } }
  }

  const open = new MinHeap()
  const search: Search = {
    grid,
    open,
    goal,
    maxFallDistance: settings.maxFallDistance,
    canJump: profile.kind === 'spider' || (profile.kind === 'ground' && profile.canJump),
    canClimb: profile.kind === 'spider',
  }
  enqueue(search, startCell, 0, START, undefined)
  let expandedNodes = 0

  while (expandedNodes < settings.maxNodesPerSearch) {
    const current = open.pop()
    if (current === undefined) break
    if (current.cell.closed) continue
    if (isGoal(search, current.cell.position)) {
      return { _tag: 'PathFound', path: pathTo(start, current), expandedNodes: NonNegativeTickCount(expandedNodes + 1) }
    }
    current.cell.closed = true
    expandedNodes += 1
    expand(search, current)
  }

  if (open.length > 0) {
    return {
      _tag: 'PathFailed',
      failure: {
        _tag: 'NodeBudgetExhausted',
        maxNodes: settings.maxNodesPerSearch,
        expandedNodes: NonNegativeTickCount(expandedNodes),
      },
    }
  }
  return { _tag: 'PathFailed', failure: { _tag: 'NoPath' } }
}

type ValidatedPathEntry<A> =
  | Readonly<{ _tag: 'Request'; source: A; request: MobPathRequest }>
  | Readonly<{ _tag: 'Outcome'; source: A; outcome: Extract<MobPathOutcome, { _tag: 'PathFailed' }> }>

type PlannedPathEntry<A> = Readonly<{ source: A; outcome: MobPathOutcome }>
type PlannedMobPaths<A> = Readonly<{
  outcomes: ReadonlyArray<PlannedPathEntry<A>>
  searchesPerformed: NonNegativeTickCount
  expandedNodes: NonNegativeTickCount
  nextSearchCursor: NonNegativeTickCount
}>

const planValidatedEntries = <A>(
  entries: ReadonlyArray<ValidatedPathEntry<A>>,
  world: MobPathWorldPort,
  settings: SearchSettings,
  searchCursor: NonNegativeTickCount,
): PlannedMobPaths<A> => {
  const outcomes: Array<PlannedPathEntry<A> | undefined> = Array.from({ length: entries.length })
  const normalizedCursor = entries.length === 0 ? 0 : Number(searchCursor) % entries.length
  let searchesPerformed = 0
  let expandedNodes = 0
  let lastSearchedIndex: number | undefined

  const orderedEntries = [
    ...entries.slice(normalizedCursor).map((entry, offset) => ({ index: normalizedCursor + offset, entry })),
    ...entries.slice(0, normalizedCursor).map((entry, index) => ({ index, entry })),
  ]

  for (const { index, entry } of orderedEntries) {
    if (entry._tag === 'Outcome') {
      outcomes[index] = { source: entry.source, outcome: entry.outcome }
      continue
    }

    const request = entry.request
    if (request.profile.kind === 'swimmer' || request.profile.kind === 'flyer') {
      outcomes[index] = {
        source: entry.source,
        outcome: { _tag: 'PathFailed', failure: { _tag: 'UnsupportedProfile', kind: request.profile.kind } },
      }
      continue
    }
    if (searchesPerformed >= settings.maxSearchesPerTick) {
      outcomes[index] = {
        source: entry.source,
        outcome: {
          _tag: 'PathFailed',
          failure: { _tag: 'TickBudgetExhausted', maxSearches: settings.maxSearchesPerTick },
        },
      }
      continue
    }

    searchesPerformed += 1
    lastSearchedIndex = index
    const outcome = searchPath(request, world, settings)
    if (outcome._tag === 'PathFound') expandedNodes += outcome.expandedNodes
    if (outcome._tag === 'PathFailed' && outcome.failure._tag === 'NodeBudgetExhausted') {
      expandedNodes += outcome.failure.expandedNodes
    }
    outcomes[index] = { source: entry.source, outcome }
  }

  return {
    outcomes: outcomes.filter((entry): entry is PlannedPathEntry<A> => entry !== undefined),
    searchesPerformed: NonNegativeTickCount(searchesPerformed),
    expandedNodes: NonNegativeTickCount(expandedNodes),
    nextSearchCursor: NonNegativeTickCount(
      entries.length === 0 || lastSearchedIndex === undefined
        ? normalizedCursor
        : (lastSearchedIndex + 1) % entries.length,
    ),
  }
}

/** Shared with movement after the caller has decoded each request and setting. */
export const planValidatedMobPathsForMovement = <A>(
  requests: ReadonlyArray<Readonly<{ source: A; request: MobPathRequest }>>,
  world: MobPathWorldPort,
  settings: MobPathfindingSettings,
  searchCursor: NonNegativeTickCount = NonNegativeTickCount(0),
): PlannedMobPaths<A> => planValidatedEntries(
  requests.map(({ source, request }): ValidatedPathEntry<A> => ({ _tag: 'Request', source, request })),
  world,
  settings,
  searchCursor,
)

export const planMobPathsForTick = (input: MobPathTickInput): MobPathTickPlan => {
  if (!isRecord(input)) return { _tag: 'InvalidMobPathfindingInput', field: 'input' }
  const allowedInputKeys = new Set(['requests', 'world', 'settings', 'searchCursor'])
  if (Object.keys(input).some((key) => !allowedInputKeys.has(key))) {
    return { _tag: 'InvalidMobPathfindingInput', field: 'input' }
  }
  const requests = input['requests']
  if (!Array.isArray(requests)) return { _tag: 'InvalidMobPathfindingInput', field: 'requests' }
  const world = input['world']
  if (!isWorldPort(world)) return { _tag: 'InvalidMobPathfindingInput', field: 'world' }
  const decodedCursor = Schema.decodeUnknownResult(NonNegativeTickCountSchema)(
    Object.hasOwn(input, 'searchCursor') ? input['searchCursor'] : 0,
  )
  if (Result.isFailure(decodedCursor)) return { _tag: 'InvalidMobPathfindingInput', field: 'searchCursor' }

  const providedSettings: unknown = Object.prototype.hasOwnProperty.call(input, 'settings')
    ? input['settings']
    : DEFAULT_MOB_PATHFINDING_SETTINGS
  const badField = invalidSettingsField(providedSettings)
  const decodedSettings = Schema.decodeUnknownResult(MobPathfindingSettingsSchema, {
    onExcessProperty: 'error',
  })(providedSettings)
  if (Result.isFailure(decodedSettings)) {
    return { _tag: 'InvalidMobPathfindingSettings', field: badField ?? 'settings' }
  }
  const settings: SearchSettings = decodedSettings.success
  const entries: Array<ValidatedPathEntry<unknown>> = []

  for (const rawRequest of requests) {
    if (!isRecord(rawRequest)) {
      entries.push({
        _tag: 'Outcome',
        source: rawRequest,
        outcome: { _tag: 'PathFailed', failure: { _tag: 'InvalidInput', field: 'request' } },
      })
      continue
    }
    const start = rawRequest['start']
    const goal = rawRequest['goal']
    const profile = rawRequest['profile']
    if (!isCell(start)) {
      entries.push({
        _tag: 'Outcome',
        source: rawRequest,
        outcome: { _tag: 'PathFailed', failure: { _tag: 'InvalidInput', field: 'start' } },
      })
      continue
    }
    if (!isCell(goal)) {
      entries.push({
        _tag: 'Outcome',
        source: rawRequest,
        outcome: { _tag: 'PathFailed', failure: { _tag: 'InvalidInput', field: 'goal' } },
      })
      continue
    }
    if (!isValidProfile(profile)) {
      entries.push({
        _tag: 'Outcome',
        source: rawRequest,
        outcome: { _tag: 'PathFailed', failure: { _tag: 'InvalidInput', field: 'profile' } },
      })
      continue
    }
    const decodedRequest = Schema.decodeUnknownResult(MobPathRequestSchema, {
      onExcessProperty: 'error',
    })(rawRequest)
    if (Result.isFailure(decodedRequest)) {
      entries.push({
        _tag: 'Outcome',
        source: rawRequest,
        outcome: { _tag: 'PathFailed', failure: { _tag: 'InvalidInput', field: 'request' } },
      })
      continue
    }
    entries.push({ _tag: 'Request', source: rawRequest, request: decodedRequest.success })
  }

  const planned = planValidatedEntries(entries, world, settings, decodedCursor.success)
  return {
    _tag: 'MobPathsPlanned',
    outcomes: planned.outcomes.map(({ outcome }) => outcome),
    searchesPerformed: planned.searchesPerformed,
    expandedNodes: planned.expandedNodes,
    nextSearchCursor: planned.nextSearchCursor,
  }
}
