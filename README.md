# makefun-best-maze-game

[![make.fun badge](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200)
[![make.fun rank](https://make.fun/badge/best-maze-game-20261212-1200/CarmyLevi/makefun-best-maze-game/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200)
[![make.fun reward](https://make.fun/badge/best-maze-game-20261212-1200/CarmyLevi/makefun-best-maze-game/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200)

**LABYRINTH // Neon Depths** — a complete maze game for the browser, built
for make.fun's best-maze-game bounty. Descend ten seeded neon depths —
cyan shallows, violet depths, amber vaults, crimson abyss: collect every
shard to open the portal at the maze's farthest point, while chasers hunt
you by shortest path and patrollers pace their loops. Fog closes in as you
descend, your map fills in as you walk, and every run is timed and counted
against the optimal route.

From depth 2, sealed **vaults** hide bonus shards (+400 each) behind brass
gates — one **brass key** per depth opens them all, and the detour is
priced live by the **turn ledger**: moves vs optimal-so-far, time vs par,
penalties banked, and the grade (S/A/B/C/D) your run is heading for.
Three **traps** guard the corridors: spikes (+3s and a knockback to your
last safe cell), mire (steps from it crawl), and alarms (the nearest
hunter speeds up for 5s).

## Play

```sh
node serve.ts
# open http://localhost:8080
```

No build step, no network, no libraries: `game/index.html` plus its ES
modules run offline in any desktop browser.

- **Move** — WASD / arrows / swipe, or click a cell to walk there
- **Dash** — Shift (drains stamina; green boost pads refill it)
- **Hint** — H reveals the shortest route (3 charges, each costs score)
- **B** breadcrumbs · **P** pause · **R** restart · **M** mute

Chain shards quickly for combo bonuses. A sentinel touch sends you back to
the entrance with a +5s penalty. Grab the brass key to open vaults;
spikes, mire and alarms are priced into the ledger the moment they bite.
Score rewards speed, few moves against the optimal route, vault bonuses
and clean runs — chase the **S** grade. Same seed, same labyrinth: share
a seed (`?seed=...`) and race the same maze, vaults and traps included.

## How it is built

- `game/src/maze-core.js` — pure rules: seeded generation (backtracker +
  braiding for escape loops), BFS pathfinding, entity placement (shards,
  hunters, vaults + brass key, three trap kinds), depth themes, the
  ten-level campaign curve, scoring and the turn-ledger projection.
  Node-testable, no DOM.
- `game/src/render-maze.js` — all canvas painting: lantern fog of war with
  an explored-memory map, minimap, turn ledger + trap legend panel, vault
  gates, hint trail, danger vignette, particles.
- `game/src/input-controls.js` — keyboard, mouse click-to-walk and touch.
- `game/src/audio-synth.js` — WebAudio-synthesized effects, no audio files.
- `game/src/main.js` — the game shell: state, hunters, timing and flow.
- `main.ts` — the make.fun hand-in: copies `game/` and `screenshots/` to
  `/output` and writes `dossier.json` with the vendored library.

```sh
node tests/maze-core.test.mjs
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

---

Entered on [make.fun](https://make.fun/bounty/best-maze-game-20261212-1200).
