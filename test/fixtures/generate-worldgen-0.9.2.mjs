import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { ChunkAxis, chunkCoord } from '@nerima-games/mc-kernel'
import { StoragePort, loadFrom, makeInMemoryStorage, saveTo } from '@nerima-games/mc-save'
import { CHUNK_FORMAT, chunkSaveKey } from '@nerima-games/mc-worldgen'
import { Effect, Option } from 'effect'

const versionFile = new URL('../package.json', import.meta.resolve('@nerima-games/mc-worldgen'))
const { version } = JSON.parse(readFileSync(versionFile, 'utf8'))
if (version !== '0.9.2') throw new Error(`expected mc-worldgen 0.9.2, got ${version}`)
const [input, output] = process.argv.slice(2)
if (!input || !output) throw new Error('expected input and output paths')
const source = JSON.parse(gunzipSync(readFileSync(input)).toString('utf8'))
const result = await Effect.runPromise(Effect.gen(function* () {
  const storage = yield* makeInMemoryStorage
  const key = chunkSaveKey({ worldId: 'legacy-world', dimension: 'overworld' }, chunkCoord(ChunkAxis(0), ChunkAxis(0)))
  yield* storage.put(key, source)
  const chunk = Option.getOrThrow(yield* loadFrom(CHUNK_FORMAT, key).pipe(Effect.provideService(StoragePort, storage)))
  yield* saveTo(CHUNK_FORMAT, key, chunk).pipe(Effect.provideService(StoragePort, storage))
  return Option.getOrThrow(yield* storage.get(key))
}))
if (result.version !== 3) throw new Error(`unexpected version ${result.version}`)
const bytes = gzipSync(JSON.stringify(result))
writeFileSync(output, bytes)
process.stdout.write(`mc-worldgen ${version}: version=${result.version}, bytes=${bytes.length}\n`)
