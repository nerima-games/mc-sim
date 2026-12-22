set -euo pipefail
# usage: run.sh short | full <seed> <policy> | profile <seed> <policy>
dir() { [ "$1" = old ] && echo mx || echo mx-new; }
case "$1" in
  short)
    for v in old new; do (cd "$(dir $v)" && node --import tsx probe/probe.ts record 0 600 600 600 $v-record); done
    for i in 1 2 3; do (cd mx && node probe/replay.mjs node_modules/@nerima-games/mc-sim/dist/domain/mob-pathfinding.js node_modules/@nerima-games/mc-sim/dist/domain/mob-pathfinding.new.js out/old-record.corpus.json); done
    ;;
  full)
    for v in old new new old old new; do (cd "$(dir $v)" && node --import tsx probe/full.ts "$2" "$3" $v); done
    ;;
  profile)
    for v in old new; do (cd "$(dir $v)" && node --import tsx probe/full.ts "$2" "$3" $v profile && node probe/top.mjs out/$v-full.cpuprofile); done
    ;;
esac
