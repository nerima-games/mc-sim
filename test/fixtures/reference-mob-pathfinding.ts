import { NonNegativeTickCount } from '@nerima-games/mc-kernel'
import type {
  MobPathCell,
  MobPathOutcome,
  MobPathProfile,
  MobPathRequest,
  MobPathStep,
  MobPathWorldPort,
  MobPathfindingSettings,
} from '../../src/domain/mob-pathfinding.js'

/** The search as released in mc-sim 0.18.0 plus the headroom rule for jumps, kept as the oracle for the optimized one. */
type SearchSettings = MobPathfindingSettings
type PositionKey = string

type PathNode = Readonly<{ step: MobPathStep; parent: PathNode | undefined }>

type QueueEntry = Readonly<{
  cell: MobPathCell
  key: PositionKey
  g: number
  h: number
  path: PathNode
}>

type Transition = MobPathStep

const keyOf = (cell: MobPathCell): PositionKey => `${cell.x},${cell.y},${cell.z}`

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isCell = (value: unknown): value is MobPathCell =>
  isRecord(value) &&
  Number.isSafeInteger(value['x']) &&
  Number.isSafeInteger(value['y']) &&
  Number.isSafeInteger(value['z'])

const makeCell = (x: number, y: number, z: number): MobPathCell | undefined => {
  const cell = { x, y, z }
  return isCell(cell) ? cell : undefined
}

const offsetCell = (cell: MobPathCell, dx: number, dy: number, dz: number): MobPathCell | undefined =>
  makeCell(cell.x + dx, cell.y + dy, cell.z + dz)

const compareEntries = (left: QueueEntry, right: QueueEntry): number =>
  left.g + left.h - (right.g + right.h) ||
  left.h - right.h ||
  left.cell.z - right.cell.z ||
  left.cell.x - right.cell.x ||
  left.cell.y - right.cell.y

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

const footprintCells = (cell: MobPathCell, profile: MobPathProfile): ReadonlyArray<MobPathCell> => {
  const halfWidth = profile.width / 2
  const minX = Math.floor(cell.x + 0.5 - halfWidth + 1e-10)
  const maxX = Math.floor(cell.x + 0.5 + halfWidth - 1e-10)
  const minZ = Math.floor(cell.z + 0.5 - halfWidth + 1e-10)
  const maxZ = Math.floor(cell.z + 0.5 + halfWidth - 1e-10)
  const cells: Array<MobPathCell> = []
  for (let x = minX; x <= maxX; x += 1) {
    for (let z = minZ; z <= maxZ; z += 1) {
      const footprint = makeCell(x, cell.y, z)
      if (footprint === undefined) return []
      cells.push(footprint)
    }
  }
  return cells
}

const occupiedCells = (cell: MobPathCell, profile: MobPathProfile): ReadonlyArray<MobPathCell> => {
  const footprint = footprintCells(cell, profile)
  if (footprint.length === 0) return []
  const heightInBlocks = Math.ceil(profile.height)
  const cells: Array<MobPathCell> = []
  for (const base of footprint) {
    for (let offset = 0; offset < heightInBlocks; offset += 1) {
      const occupied = offsetCell(base, 0, offset, 0)
      if (occupied === undefined) return []
      cells.push(occupied)
    }
  }
  return cells
}

const isBodyClear = (cell: MobPathCell, profile: MobPathProfile, world: MobPathWorldPort): boolean => {
  const cells = occupiedCells(cell, profile)
  return cells.length > 0 && cells.every((occupied) => world.isPassable(occupied) && world.hazardAt(occupied) === null)
}

const hasSafeSupport = (cell: MobPathCell, profile: MobPathProfile, world: MobPathWorldPort): boolean => {
  const footprint = footprintCells(cell, profile)
  return footprint.length > 0 && footprint.every((foot) => {
    const support = offsetCell(foot, 0, -1, 0)
    return support !== undefined && world.hasSupport(support) && world.hazardAt(support) === null
  })
}

type SearchChecks = Readonly<{
  isBodyClear: (cell: MobPathCell) => boolean
  canStand: (cell: MobPathCell) => boolean
}>

const wallDirections = [
  { x: 0, z: -1 },
  { x: 1, z: 0 },
  { x: 0, z: 1 },
  { x: -1, z: 0 },
] as const

const climbWall = (
  cell: MobPathCell,
  profile: MobPathProfile,
  world: MobPathWorldPort,
): Readonly<{ x: -1 | 0 | 1; z: -1 | 0 | 1 }> | undefined => {
  const wallCells = occupiedCells(cell, profile)
  for (const wall of wallDirections) {
    const touchesWall = wallCells.some((occupied) => {
      const side = offsetCell(occupied, wall.x, 0, wall.z)
      return side !== undefined && !world.isPassable(side) && world.hasSupport(side)
    })
    if (touchesWall) return wall
  }
  return undefined
}

const pathStep = (cell: MobPathCell, action: 'start' | 'walk' | 'jump' | 'fall'): MobPathStep => ({ ...cell, action })

const climbStep = (
  cell: MobPathCell,
  wall: Readonly<{ x: -1 | 0 | 1; z: -1 | 0 | 1 }>,
): MobPathStep => ({ ...cell, action: 'climb', wall })

const fallTransitionsFrom = (
  sameLevel: MobPathCell,
  checks: SearchChecks,
  settings: SearchSettings,
): ReadonlyArray<Transition> => {
  const transitions: Array<Transition> = []
  for (let fall = 1; fall <= settings.maxFallDistance; fall += 1) {
    const landing = offsetCell(sameLevel, 0, -fall, 0)
    if (landing === undefined) continue
    let descentIsClear = true
    for (let offset = 1; offset <= fall; offset += 1) {
      const descentCell = offsetCell(sameLevel, 0, -offset, 0)
      if (descentCell === undefined || !checks.isBodyClear(descentCell)) {
        descentIsClear = false
        break
      }
    }
    if (descentIsClear && checks.canStand(landing)) transitions.push(pathStep(landing, 'fall'))
  }
  return transitions
}

const transitionsFrom = (
  cell: MobPathCell,
  profile: MobPathProfile,
  world: MobPathWorldPort,
  settings: SearchSettings,
  checks: SearchChecks,
): ReadonlyArray<Transition> => {
  const transitions: Array<Transition> = []
  const directions = [
    { x: 1, z: 0 },
    { x: -1, z: 0 },
    { x: 0, z: 1 },
    { x: 0, z: -1 },
  ] as const

  const above = offsetCell(cell, 0, 1, 0)
  const canJump = (profile.kind === 'spider' || (profile.kind === 'ground' && profile.canJump)) &&
    above !== undefined && checks.isBodyClear(above)

  for (const direction of directions) {
    const sameLevel = offsetCell(cell, direction.x, 0, direction.z)
    if (sameLevel === undefined) continue
    if (checks.canStand(sameLevel)) transitions.push(pathStep(sameLevel, 'walk'))

    if (canJump) {
      const stepUp = offsetCell(sameLevel, 0, 1, 0)
      if (stepUp !== undefined && checks.canStand(stepUp)) transitions.push(pathStep(stepUp, 'jump'))
    }

    transitions.push(...fallTransitionsFrom(sameLevel, checks, settings))
  }

  if (profile.kind === 'spider') {
    const up = offsetCell(cell, 0, 1, 0)
    if (up !== undefined && checks.isBodyClear(up)) {
      const wall = climbWall(up, profile, world) ?? climbWall(cell, profile, world)
      if (wall !== undefined) transitions.push(climbStep(up, wall))
    }
  }

  return transitions
}

export const referenceSearchPath = (
  request: MobPathRequest,
  world: MobPathWorldPort,
  settings: SearchSettings,
): MobPathOutcome => {
  const { start, goal, profile } = request
  const bodyCache = new Map<PositionKey, boolean>()
  const standCache = new Map<PositionKey, boolean>()
  const checks: SearchChecks = {
    isBodyClear: (cell) => {
      const key = keyOf(cell)
      const cached = bodyCache.get(key)
      if (cached !== undefined) return cached
      const value = isBodyClear(cell, profile, world)
      bodyCache.set(key, value)
      return value
    },
    canStand: (cell) => {
      const key = keyOf(cell)
      const cached = standCache.get(key)
      if (cached !== undefined) return cached
      const value = checks.isBodyClear(cell) && hasSafeSupport(cell, profile, world)
      standCache.set(key, value)
      return value
    },
  }
  if (!checks.isBodyClear(start)) return { _tag: 'PathFailed', failure: { _tag: 'NoPath' } }

  const startKey = keyOf(start)
  const goalKey = keyOf(goal)
  const startPath = { step: pathStep(start, 'start'), parent: undefined }
  const open = new MinHeap()
  const bestG = new Map<PositionKey, number>([[startKey, 0]])
  const closed = new Set<PositionKey>()
  open.push({ cell: start, key: startKey, g: 0, h: heuristic(start, goal, settings.maxFallDistance), path: startPath })
  let expandedNodes = 0

  while (expandedNodes < settings.maxNodesPerSearch) {
    const current = open.pop()
    if (current === undefined) break
    if (closed.has(current.key)) continue
    if (current.key === goalKey) {
      const path: Array<MobPathStep> = []
      for (let node: PathNode | undefined = current.path; node !== undefined; node = node.parent) path.push(node.step)
      path.reverse()
      return { _tag: 'PathFound', path, expandedNodes: NonNegativeTickCount(expandedNodes + 1) }
    }

    closed.add(current.key)
    expandedNodes += 1
    for (const next of transitionsFrom(current.cell, profile, world, settings, checks)) {
      const nextKey = keyOf(next)
      if (closed.has(nextKey)) continue
      const nextG = current.g + 1 + Math.abs(next.y - current.cell.y)
      const previousG = bestG.get(nextKey)
      if (previousG !== undefined && previousG <= nextG) continue
      bestG.set(nextKey, nextG)
      open.push({
        cell: { x: next.x, y: next.y, z: next.z },
        key: nextKey,
        g: nextG,
        h: heuristic(next, goal, settings.maxFallDistance),
        path: { step: next, parent: current.path },
      })
    }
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
