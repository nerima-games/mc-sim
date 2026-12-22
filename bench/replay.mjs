// Usage: replay.mjs <mc-sim dist A> <mc-sim dist B> <corpus.json> : replays recorded searches, compares results, port queries and CPU.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { loadavg } from 'node:os'
const [a, b, file] = process.argv.slice(2)
const corpus = JSON.parse(readFileSync(file, 'utf8'))
const load = async d => (await import(pathToFileURL(d).href)).planMobPathsForTick
const impl = { old: await load(a), new: await load(b) }
const counts = { old: 0, new: 0 }
const jobs = corpus.map(({ mob, answers }) => {
  const m = new Map(Object.entries(answers))
  const start = { x: Math.floor(mob.body.x), y: Math.floor(mob.body.y - mob.profile.height / 2 + 1e-9), z: Math.floor(mob.body.z) }
  const port = who => { const q = p => c => { counts[who]++; const v = m.get(`${p}${c.x},${c.y},${c.z}`); if (v === undefined) throw new Error('query outside the recording'); return v }; return { isPassable: q('i'), hasSupport: q('S'), hazardAt: q('z') } }
  return { requests: [{ start, goal: mob.goal, profile: mob.profile }], old: port('old'), new: port('new') }
})
const run = who => { const c = process.cpuUsage(); const r = jobs.map(j => impl[who]({ requests: j.requests, world: j[who] })); const u = process.cpuUsage(c); return { r, ms: (u.user + u.system) / 1000 } }
const first = { old: run('old'), new: run('new') }
let differ = 0; first.old.r.forEach((r, i) => { if (JSON.stringify(r) !== JSON.stringify(first.new.r[i])) differ++ })
const queries = { ...counts }
const t = { old: [], new: [] }
for (let i = 0; i < 12; i++) for (const who of i % 2 ? ['old', 'new'] : ['new', 'old']) t[who].push(run(who).ms)
const med = x => x.toSorted((p, q) => p - q)[x.length >> 1]
console.log(JSON.stringify({ file, searches: jobs.length, differ, queries, medianCpuMs: { old: med(t.old), new: med(t.new) }, ratio: med(t.old) / med(t.new), load: loadavg()[0] }))
