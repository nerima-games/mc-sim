// Usage: probe.ts <mode: profile|hash|record> <seed> <exploreTicks> <dayTicks> <nightTicks> <tag>
import { createHash } from 'node:crypto'
import { Session } from 'node:inspector/promises'
import { writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { ChunkAxis, RandomSeed, chunkCoord } from '@nerima-games/mc-kernel'
import { stepMobMovementsForTick } from '@nerima-games/mc-sim'
import { Effect } from 'effect'
import { makeGeneratedWorld } from '../src/domain/in-memory-world.js'
import { makeHeadlessRuntime } from '../src/headless/runtime.js'
import { exploreForFirstLog, observeNight } from '../scripts/balance/observation.js'

const [mode, seedS, ex, day, nightS, tag] = process.argv.slice(2) as [string, string, string, string, string, string]
const seed = Number(seedS)
const g = globalThis as any
const hash = createHash('sha256')
const stats = { calls: 0, searches: 0, expanded: 0, repeatedFail: 0, out: {} as Record<string, number> }
const corpus: unknown[] = []
const lastFail = new Map<string, string>()
if (mode !== 'profile') {
  g.__step = (input: any) => {
    const record = mode === 'record' && stats.calls % 7 === 0
    const answers: Record<string, unknown> = {}
    const wrap = (name: string) => (cell: any) => { const v = input.world[name](cell); answers[`${({ isPassable: 'i', hasSupport: 'S', hazardAt: 'z' } as any)[name]}${cell.x},${cell.y},${cell.z}`] = v; return v }
    const world = record ? { ...input.world, isPassable: wrap('isPassable'), hasSupport: wrap('hasSupport'), hazardAt: wrap('hazardAt').bind(null) } : input.world
    const r: any = stepMobMovementsForTick({ ...input, world })
    stats.calls += 1
    if (r._tag === 'MobMovementCompleted') {
      stats.searches += r.searchesPerformed; stats.expanded += r.expandedNodes
      const o = r.outcomes[0]
      const k = o._tag === 'MobAdvanced' ? (r.searchesPerformed ? 'found' : 'cached') : o.failure.failure?._tag ?? o.failure._tag
      stats.out[k] = (stats.out[k] ?? 0) + 1
      const m = input.mobs[0]
      const sig = JSON.stringify([m.body, m.goal, m.profile])
      if (o._tag !== 'MobAdvanced') { if (lastFail.get(m.id) === sig) stats.repeatedFail += 1; lastFail.set(m.id, sig) } else lastFail.delete(m.id)
    }
    hash.update(JSON.stringify([input.mobs, r]))
    if (record && r.searchesPerformed > 0) corpus.push({ mob: input.mobs[0], answers, result: r })
    return r
  }
}
const session = new Session(); session.connect()
if (mode === 'profile') { await session.post('Profiler.enable'); await session.post('Profiler.setSamplingInterval', { interval: 1000 }) }
const out: any[] = []
const phase = async (name: string, run: () => Promise<any>, ticks: number) => {
  if (ticks === 0) return
  if (mode === 'profile') await session.post('Profiler.start')
  const c = process.cpuUsage(), t = performance.now(), l = loadavg()[0]
  const r = await run()
  const u = process.cpuUsage(c)
  const n = r?.operations?.length ?? 0
  out.push({ name, ticks: n, cpuMs: Math.round((u.user + u.system) / 1000), wallMs: Math.round(performance.now() - t), load: l, cpuPerTick: (u.user + u.system) / 1000 / Math.max(1, n) })
  if (mode === 'profile') { const { profile } = await session.post('Profiler.stop') as any; writeFileSync(`out/${tag}-${name}.cpuprofile`, JSON.stringify(profile)) }
  hash.update(JSON.stringify(r)); console.error(JSON.stringify(out.at(-1)))
}
const run = <A,>(e: Effect.Effect<A, any, any>) => Effect.runPromise(e as Effect.Effect<A, any>)
let world: any, runtime: any
await phase('init', async () => {
  world = await run(makeGeneratedWorld({ seed }))
  for (let x = -3; x <= 2; x += 1) for (let z = -3; z <= 2; z += 1) await run(Effect.orDie(world.chunkStore.load(chunkCoord(ChunkAxis(x), ChunkAxis(z)))) as any)
  runtime = await run(makeHeadlessRuntime(world, RandomSeed(seed), { forDimension: () => world.chunkStore }))
  return { operations: [] }
}, 1)
await phase('explore', () => run(exploreForFirstLog(runtime, world.chunkStore, Number(ex))), Number(ex))
await phase('day', () => run(observeNight(runtime, Number(day))), Number(day))
if (Number(nightS) > 0) {
  await run(world.time.setTimeOfDay(0.8))
  await phase('night', () => run(observeNight(runtime, Number(nightS))), Number(nightS))
}
const obs: any = await run(runtime.observe)
hash.update(JSON.stringify([obs.pose, obs.time, obs.tick]))
console.log(JSON.stringify({ tag, mode, seed, out, stats, corpus: corpus.length, rss: process.memoryUsage().rss, digest: hash.digest('hex') }))
if (mode === 'record') writeFileSync(`out/${tag}.corpus.json`, JSON.stringify(corpus))
session.disconnect()
