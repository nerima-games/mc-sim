import { readFileSync } from 'node:fs'
for (const f of process.argv.slice(2)) {
  const p = JSON.parse(readFileSync(f)); const N = new Map(p.nodes.map(n => [n.id, n])); const self = new Map()
  p.samples.forEach((s, i) => self.set(s, (self.get(s) ?? 0) + p.timeDeltas[i]))
  const parent = new Map(); for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id)
  const name = n => { const c = n.callFrame; return `${c.functionName || '(anon)'} ${c.url.split('node_modules/').at(-1).split('/mx/').at(-1)}:${c.lineNumber + 1}` }
  const S = new Map(), T = new Map(); let total = 0, busy = 0
  for (const [id, t] of self) { const n = N.get(id); const nm = name(n); total += t; if (n.callFrame.functionName !== '(idle)') busy += t; S.set(nm, (S.get(nm) ?? 0) + t)
    const seen = new Set(); for (let i = id; i !== undefined; i = parent.get(i)) { const k = name(N.get(i)); if (!seen.has(k)) { seen.add(k); T.set(k, (T.get(k) ?? 0) + t) } } }
  const pr = (m, k) => [...m].sort((a, b) => b[1] - a[1]).slice(0, k).forEach(([n, t]) => console.log(`  ${(100 * t / busy).toFixed(1)}% ${n}`))
  console.log(f, 'busy ms', Math.round(busy / 1000)); console.log(' SELF'); pr(S, 22)
  console.log(' INCLUSIVE'); [...T].filter(([n]) => !/effect@|\(root\)|node:|\(anon\)|\(program\)/.test(n)).sort((a, b) => b[1] - a[1]).slice(0, 40).forEach(([n, t]) => console.log(`  ${(100 * t / busy).toFixed(1)}% ${n}`))
}
