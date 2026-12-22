// Usage: full.ts <seed> <policy> <variant> [profile] : one complete balance trial, as `main.ts --shard` runs it.
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { Session } from 'node:inspector/promises'
import { stepMobMovementsForTick } from '@nerima-games/mc-sim'
import { Effect } from 'effect'
import { collectPolicyShard, measurePolicySeed } from '../scripts/balance/policy-run.js'

const [seedText, policy, variant, profile] = process.argv.slice(2) as [string, 'exposed' | 'shelter', string, string | undefined]
const seed = Number(seedText)
const s = { calls: 0, searches: 0, expanded: 0, repeatedFailures: 0, outcomes: {} as Record<string, number> }
let stepMs = 0
let searchingStepMs = 0
const failed = new Map<string, number[]>()
;(globalThis as any).__step = (input: any) => {
  const t = performance.now()
  const r: any = stepMobMovementsForTick(input)
  const ms = performance.now() - t
  stepMs += ms
  s.calls += 1
  if (r._tag !== 'MobMovementCompleted') return r
  if (r.searchesPerformed > 0) searchingStepMs += ms
  s.searches += r.searchesPerformed; s.expanded += r.expandedNodes
  const o = r.outcomes[0], m = input.mobs[0], b = m.body
  const key = o._tag === 'MobAdvanced' ? (r.searchesPerformed ? 'found' : 'followed') : o.failure.failure?._tag ?? o.failure._tag
  s.outcomes[key] = (s.outcomes[key] ?? 0) + 1
  if (o._tag === 'MobAdvanced') { failed.delete(m.id); return r }
  const now = [b.x, b.y, b.z, b.vx, b.vy, b.vz, m.goal.x, m.goal.y, m.goal.z, m.profile.width, m.profile.height]
  const before = failed.get(m.id)
  if (before !== undefined && before.every((v, i) => v === now[i])) s.repeatedFailures += 1
  failed.set(m.id, now)
  return r
}
const session = new Session()
if (profile) { session.connect(); await session.post('Profiler.enable'); await session.post('Profiler.setSamplingInterval', { interval: 2000 }); await session.post('Profiler.start') }
const c = process.cpuUsage(), w = performance.now()
const shard: any = await collectPolicyShard(seed, seed + 1, policy, (value) => measurePolicySeed(value, policy, Effect.runPromise as any))
const u = process.cpuUsage(c), wallMs = performance.now() - w
if (profile) { const { profile: p } = await session.post('Profiler.stop') as any; writeFileSync(`out/${variant}-full.cpuprofile`, JSON.stringify(p)) }
const trial = shard.trials[0]
console.log(JSON.stringify({
  kind: 'full', variant, seed, policy, status: trial.status, ticks: trial.observation.operations.length,
  cpuMs: Math.round((u.user + u.system) / 1000), wallMs: Math.round(wallMs), stepMs: Math.round(stepMs), searchingStepMs: Math.round(searchingStepMs),
  maxRssMb: Math.round(process.resourceUsage().maxRSS / 1024), stats: s, sha256: createHash('sha256').update(JSON.stringify(shard)).digest('hex'),
}))
