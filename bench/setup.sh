set -euo pipefail
# mc-sim is checked out in ./sim, mx-gameplay in ./mx; both have their dependencies installed.
(cd sim && ./node_modules/.bin/tsc -p tsconfig.release.json --pretty false)
sed -i 's/const simResult = stepMobMovementsForTick({/const simResult = ((globalThis as any).__step ?? stepMobMovementsForTick)({/' mx/src/domain/entities/mob-frame.ts
# The runner is slower than the machine the deadline was chosen for; a cut-off trial cannot be compared.
sed -i 's/SEED_DEADLINE_MS = 900_000/SEED_DEADLINE_MS = 5_400_000/' mx/scripts/balance/policy-run.ts
grep -c __step mx/src/domain/entities/mob-frame.ts; grep 'SEED_DEADLINE_MS =' mx/scripts/balance/policy-run.ts
mkdir -p mx/probe mx/out; cp sim/bench/*.ts sim/bench/*.mjs mx/probe/
cp -a mx mx-new
D=node_modules/@nerima-games/mc-sim/dist
echo 'files that differ between the published 0.18.0 and this branch:'; diff -rq sim/dist "mx/$D" || true
cp --remove-destination sim/dist/domain/mob-pathfinding.js "mx-new/$D/domain/mob-pathfinding.js"
sha256sum "mx/$D/domain/mob-pathfinding.js" "mx-new/$D/domain/mob-pathfinding.js"
cp sim/dist/domain/mob-pathfinding.js "mx/$D/domain/mob-pathfinding.new.js"
lscpu | grep 'Model name'; node --version
