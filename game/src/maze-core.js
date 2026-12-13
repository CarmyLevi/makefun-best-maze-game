// LABYRINTH // Neon Depths — pure maze logic: no DOM, no canvas, no clock.
// The game shell (main.js) and the node tests both import this module, so every
// rule that decides a run — generation, pathfinding, placement, scoring — is
// testable without a browser. Walls are a bitmask per cell: N=1, E=2, S=4, W=8;
// a set bit means the wall stands, and both neighbours always agree on a wall.

export const WALL_N = 1;
export const WALL_E = 2;
export const WALL_S = 4;
export const WALL_W = 8;

export const DIRECTIONS = [
  { bit: WALL_N, dx: 0, dy: -1, opposite: WALL_S },
  { bit: WALL_E, dx: 1, dy: 0, opposite: WALL_W },
  { bit: WALL_S, dx: 0, dy: 1, opposite: WALL_N },
  { bit: WALL_W, dx: -1, dy: 0, opposite: WALL_E },
];

// --- seeded randomness -------------------------------------------------------
// A string seed hashes (FNV-1a) to a uint32, which feeds a mulberry32 stream.
// Same seed string, same stream, same labyrinth — runs are shareable by seed.

export function hashSeed(text) {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function rngFromSeed(seed) {
  let state = seed >>> 0;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- maze generation ---------------------------------------------------------
// Recursive-backtracker carving gives a perfect maze (exactly one route between
// any two cells). Braiding then knocks down a fraction of dead-end walls, which
// adds loops: escape routes a player can use to shake a chaser, at the price of
// more wrong turns that look right.

export function generateMaze(cols, rows, rng, braidRatio) {
  const cells = new Uint8Array(cols * rows).fill(WALL_N | WALL_E | WALL_S | WALL_W);
  const visited = new Uint8Array(cols * rows);
  const index = (x, y) => y * cols + x;
  const stack = [[0, 0]];
  visited[0] = 1;
  while (stack.length > 0) {
    const [x, y] = stack[stack.length - 1];
    const options = DIRECTIONS.filter((d) => {
      const nx = x + d.dx;
      const ny = y + d.dy;
      return nx >= 0 && ny >= 0 && nx < cols && ny < rows && !visited[index(nx, ny)];
    });
    if (options.length === 0) {
      stack.pop();
      continue;
    }
    const step = options[(rng() * options.length) | 0];
    const nx = x + step.dx;
    const ny = y + step.dy;
    cells[index(x, y)] &= ~step.bit;
    cells[index(nx, ny)] &= ~step.opposite;
    visited[index(nx, ny)] = 1;
    stack.push([nx, ny]);
  }
  if (braidRatio > 0) {
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const cell = cells[index(x, y)];
        const openings = DIRECTIONS.filter((d) => !(cell & d.bit)).length;
        if (openings !== 1 || rng() > braidRatio) continue;
        const removable = DIRECTIONS.filter((d) => {
          const nx = x + d.dx;
          const ny = y + d.dy;
          return (cell & d.bit) !== 0 && nx >= 0 && ny >= 0 && nx < cols && ny < rows;
        });
        if (removable.length === 0) continue;
        const step = removable[(rng() * removable.length) | 0];
        cells[index(x, y)] &= ~step.bit;
        cells[index(x + step.dx, y + step.dy)] &= ~step.opposite;
      }
    }
  }
  return { cols, rows, cells };
}

export function openNeighbors(maze, x, y) {
  const cell = maze.cells[y * maze.cols + x];
  const out = [];
  for (const d of DIRECTIONS) {
    if (!(cell & d.bit)) out.push([x + d.dx, y + d.dy]);
  }
  return out;
}

export function isDeadEnd(maze, x, y) {
  return openNeighbors(maze, x, y).length === 1;
}

// --- pathfinding -------------------------------------------------------------
// Breadth-first search over the open passages: distances for placement and
// danger sensing, and shortest paths for chasers, patrollers, hints and
// click-to-walk. BFS is exact here because every step costs the same.

export function bfsDistances(maze, startX, startY) {
  const { cols, rows } = maze;
  const dist = new Int32Array(cols * rows).fill(-1);
  const queue = [startX, startY];
  dist[startY * cols + startX] = 0;
  for (let head = 0; head < queue.length; head += 2) {
    const x = queue[head];
    const y = queue[head + 1];
    const here = dist[y * cols + x];
    for (const [nx, ny] of openNeighbors(maze, x, y)) {
      if (dist[ny * cols + nx] === -1) {
        dist[ny * cols + nx] = here + 1;
        queue.push(nx, ny);
      }
    }
  }
  return dist;
}

export function bfsPath(maze, startX, startY, goalX, goalY) {
  const { cols } = maze;
  const previous = new Int32Array(maze.cols * maze.rows).fill(-2);
  const queue = [startX, startY];
  previous[startY * cols + startX] = -1;
  for (let head = 0; head < queue.length; head += 2) {
    const x = queue[head];
    const y = queue[head + 1];
    if (x === goalX && y === goalY) break;
    for (const [nx, ny] of openNeighbors(maze, x, y)) {
      if (previous[ny * cols + nx] === -2) {
        previous[ny * cols + nx] = y * cols + x;
        queue.push(nx, ny);
      }
    }
  }
  if (previous[goalY * cols + goalX] === -2) return null;
  const path = [];
  let current = goalY * cols + goalX;
  while (current !== -1 && current !== startY * cols + startX) {
    path.push([current % cols, (current / cols) | 0]);
    current = previous[current];
  }
  return path.reverse();
}

// The route a hint should reveal: to the nearest shard still uncollected, or
// to the exit once every shard is in hand. Returns the path and its target.
export function hintRoute(maze, playerX, playerY, shardKeys, exit) {
  let best = null;
  for (const key of shardKeys) {
    const [sx, sy] = key.split(',').map(Number);
    const path = bfsPath(maze, playerX, playerY, sx, sy);
    if (path && (best === null || path.length < best.path.length)) {
      best = { path, target: [sx, sy], targetKind: 'shard' };
    }
  }
  if (best !== null) return best;
  const path = bfsPath(maze, playerX, playerY, exit[0], exit[1]);
  return path ? { path, target: exit, targetKind: 'exit' } : null;
}

// How close the nearest hunter is, in maze steps — the danger sense that makes
// a dead end feel dangerous before the sentinel rounds the corner.
export function nearestHunterDistance(maze, playerX, playerY, hunters) {
  if (hunters.length === 0) return Infinity;
  const dist = bfsDistances(maze, playerX, playerY);
  let nearest = Infinity;
  for (const h of hunters) {
    const d = dist[h.cy * maze.cols + h.cx];
    if (d >= 0 && d < nearest) nearest = d;
  }
  return nearest;
}

// --- entity placement --------------------------------------------------------
// The exit sits on the farthest reachable cell, so the way out is always worth
// the walk. Shards spread across distance bands so a run zig-zags the whole
// maze instead of beelining. Chasers spawn in the far half; patrollers get a
// loop of waypoints to pace; boost pads hide in dead ends, rewarding the
// player who checks a wrong turn instead of only punishing it.

export function placeEntities(maze, rng, counts) {
  const { cols, rows } = maze;
  const dist = bfsDistances(maze, 0, 0);
  let exit = [cols - 1, rows - 1];
  let farthest = -1;
  const byDistance = [];
  const deadEnds = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const d = dist[y * cols + x];
      if (d > farthest) {
        farthest = d;
        exit = [x, y];
      }
      if (d >= 4) byDistance.push([x, y, d]);
      if (d >= 6 && isDeadEnd(maze, x, y)) deadEnds.push([x, y]);
    }
  }
  byDistance.sort((a, b) => a[2] - b[2]);
  const used = new Set(['0,0', `${exit[0]},${exit[1]}`]);
  const claim = (x, y) => {
    const key = `${x},${y}`;
    if (used.has(key)) return false;
    used.add(key);
    return true;
  };
  const pickFromBand = (lo, hi) => {
    for (let tries = 0; tries < 48; tries++) {
      const span = Math.max(1, hi - lo);
      const candidate = byDistance[(lo + rng() * span) | 0];
      if (!candidate) break;
      if (claim(candidate[0], candidate[1])) return [candidate[0], candidate[1]];
    }
    return null;
  };

  const shards = [];
  for (let i = 0; i < counts.shards; i++) {
    const lo = Math.floor((byDistance.length * i) / counts.shards);
    const hi = Math.floor((byDistance.length * (i + 1)) / counts.shards);
    const spot = pickFromBand(lo, Math.max(lo + 1, hi));
    if (spot) shards.push(spot);
  }

  const chasers = [];
  for (let i = 0; i < counts.chasers; i++) {
    const spot = pickFromBand(Math.floor(byDistance.length * 0.55), byDistance.length);
    if (spot) chasers.push(spot);
  }

  const patrollers = [];
  for (let i = 0; i < counts.patrollers; i++) {
    const spawn = pickFromBand(Math.floor(byDistance.length * 0.4), byDistance.length);
    if (!spawn) continue;
    const waypoints = [spawn];
    for (let w = 0; w < 3; w++) {
      const spot = pickFromBand(Math.floor(byDistance.length * 0.3), byDistance.length);
      if (spot) waypoints.push(spot);
    }
    patrollers.push({ spawn, waypoints });
  }

  // Wraiths spawn in the far band like chasers, but they do not path the
  // corridors: they drift straight through walls toward the player, slowly.
  // A wall stops a chaser; nothing stops a wraith except distance and time,
  // so camping a dead end stops being safe once one is loose.
  const wraiths = [];
  for (let i = 0; i < (counts.wraiths || 0); i++) {
    const spot = pickFromBand(Math.floor(byDistance.length * 0.6), byDistance.length);
    if (spot) wraiths.push(spot);
  }

  const boosts = [];
  const shuffledDeadEnds = [...deadEnds];
  for (let i = shuffledDeadEnds.length - 1; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0;
    [shuffledDeadEnds[i], shuffledDeadEnds[j]] = [shuffledDeadEnds[j], shuffledDeadEnds[i]];
  }
  for (const [x, y] of shuffledDeadEnds) {
    if (boosts.length >= counts.boosts) break;
    if (claim(x, y)) boosts.push([x, y]);
  }
  while (boosts.length < counts.boosts) {
    const spot = pickFromBand(Math.floor(byDistance.length * 0.25), byDistance.length);
    if (!spot) break;
    boosts.push(spot);
  }

  // Vaults: sealed side chambers in dead ends. A dead end is the honest place
  // for one — sealing it can never block the route to the exit, so the key is
  // a choice about bonus score, never a lock on finishing. One brass key per
  // level opens every vault gate; each vault holds a bonus shard worth
  // cfg.vaultBonus. The key sits in the maze's middle band, reachable early
  // enough that a vault detour is a real decision, not an afterthought.
  const vaults = [];
  const vaultTarget = counts.vaults || 0;
  for (const [x, y] of shuffledDeadEnds) {
    if (vaults.length >= vaultTarget) break;
    if (claim(x, y)) {
      const gate = openNeighbors(maze, x, y)[0] || [x, y];
      vaults.push({ x, y, gateX: gate[0], gateY: gate[1] });
    }
  }
  while (vaults.length < vaultTarget) {
    const spot = pickFromBand(Math.floor(byDistance.length * 0.6), byDistance.length);
    if (!spot) break;
    vaults.push({ x: spot[0], y: spot[1], gateX: spot[0], gateY: spot[1] });
  }
  let key = null;
  if (vaults.length > 0) {
    key = pickFromBand(Math.floor(byDistance.length * 0.25), Math.floor(byDistance.length * 0.55));
  }

  // Traps seed onto ordinary corridor cells (never the start, exit, or an
  // entity cell): visible hazards the route must respect, priced by kind.
  const traps = [];
  const trapCounts = counts.traps || {};
  for (const kind of TRAP_KINDS) {
    const want = trapCounts[kind] || 0;
    for (let i = 0; i < want; i++) {
      const spot = pickFromBand(Math.floor(byDistance.length * 0.2), byDistance.length);
      if (spot) traps.push({ x: spot[0], y: spot[1], kind });
    }
  }

  return { start: [0, 0], exit, shards, chasers, patrollers, wraiths, boosts, vaults, key, traps, solutionLength: farthest };
}

// The shortest possible winning route length: start -> every shard (nearest
// first) -> exit. The efficiency score grades the player's moves against it.
export function optimalRouteLength(maze, entities) {
  let total = 0;
  let [x, y] = entities.start;
  const remaining = entities.shards.map(([sx, sy]) => [sx, sy]);
  while (remaining.length > 0) {
    const dist = bfsDistances(maze, x, y);
    let bestIndex = 0;
    let bestDist = Infinity;
    remaining.forEach(([sx, sy], i) => {
      const d = dist[sy * maze.cols + sx];
      if (d >= 0 && d < bestDist) {
        bestDist = d;
        bestIndex = i;
      }
    });
    total += bestDist;
    [x, y] = remaining.splice(bestIndex, 1)[0];
  }
  const toExit = bfsPath(maze, x, y, entities.exit[0], entities.exit[1]);
  return total + (toExit ? toExit.length : 0);
}

// --- depth themes --------------------------------------------------------------
// Each depth band wears its own neon: cyan shallows, violet mid-depths, amber
// vault levels, crimson at the bottom. The theme drives wall glow, floor tint
// and UI accents, so descending reads as entering a new place, not a bigger
// copy of the last one.

export const THEMES = [
  { name: 'CYAN SHALLOWS', wall: '#37f5ff', wallDim: '55,245,255', accent: '#37f5ff', floor: '#0b1030', floorDeep: '#05060f', panel: '#2b3d7d' },
  { name: 'VIOLET DEPTHS', wall: '#a78bff', wallDim: '167,139,255', accent: '#c4b5fd', floor: '#140b30', floorDeep: '#070412', panel: '#4c3a8f' },
  { name: 'AMBER VAULTS', wall: '#ffb347', wallDim: '255,179,71', accent: '#ffd94d', floor: '#241206', floorDeep: '#0d0602', panel: '#8f5a2b' },
  { name: 'CRIMSON ABYSS', wall: '#ff5c7a', wallDim: '255,92,122', accent: '#ff8fa3', floor: '#26060f', floorDeep: '#0e0206', panel: '#8f2b44' },
];

export function themeForLevel(level) {
  const L = Math.max(1, level);
  if (L <= 3) return THEMES[0];
  if (L <= 6) return THEMES[1];
  if (L <= 8) return THEMES[2];
  if (L <= 10) return THEMES[3];
  // Endless depths cycle the four neons again, marked with an infinity sign:
  // the descent never repeats a maze, but its colours come back around.
  const theme = THEMES[(L - 11) % THEMES.length];
  return { ...theme, name: `${theme.name} ∞` };
}

// --- traps ---------------------------------------------------------------------
// Three trap kinds, each with one clear rule the player can learn and route
// around: spikes cost time and ground, mire costs speed, alarms cost safety.

export const TRAP_KINDS = ['spike', 'mire', 'alarm'];

export const TRAP_RULES = {
  spike: { label: 'SPIKES', timePenaltyMs: 3000, knockback: true, moveMultiplier: 1, alertMs: 0 },
  mire: { label: 'MIRE', timePenaltyMs: 0, knockback: false, moveMultiplier: 2.3, alertMs: 0 },
  alarm: { label: 'ALARM', timePenaltyMs: 0, knockback: false, moveMultiplier: 1, alertMs: 5000 },
};

export function trapRule(kind) {
  return TRAP_RULES[kind] || null;
}

// --- campaign curve and scoring ----------------------------------------------
// Ten depths. Mazes grow, fog tightens, hunters multiply and quicken, and the
// tools stay the same — difficulty comes from the maze and its hunters, not
// from taking the player's abilities away. From depth 2, sealed vault chambers
// and traps join the maze: risk the player chooses, priced in the ledger.

export function levelConfig(level) {
  const L = Math.max(1, level);
  const endless = L > 10;
  // Difficulty tier: the campaign's own depth up to 10, then a slow endless
  // climb that caps, so depth 40 is hard but never absurd.
  const tier = endless ? 10 + Math.min(6, L - 10) : L;
  const chaserStepMs = Math.max(170, 330 - tier * 17);
  return {
    level: L,
    endless,
    depthLabel: endless ? `DEPTH ${L} ∞` : `DEPTH ${L}`,
    cols: endless ? Math.min(41, 29 + (L - 10) * 2) : 9 + L * 2,
    rows: endless ? Math.min(37, 27 + (L - 10) * 2) : 7 + L * 2,
    braid: Math.min(0.35, 0.08 + tier * 0.03),
    shards: endless ? Math.min(9, 7 + Math.floor((L - 10) / 2)) : 2 + Math.floor(L / 2),
    chasers: L < 2 ? 0 : endless ? Math.min(5, 3 + Math.floor((L - 10) / 2)) : Math.min(3, 1 + Math.floor((L - 2) / 3)),
    patrollers: L < 4 ? 0 : L < 8 ? 1 : endless ? Math.min(3, 2 + Math.floor((L - 9) / 3)) : 2,
    // Wraiths join at depth 5: one slow wall-phasing hunter, then two, and
    // up to three in the endless depths. Their step is slow on purpose —
    // the threat is that no wall ever stops them.
    wraiths: L < 5 ? 0 : L < 8 ? 1 : endless ? Math.min(3, 2 + Math.floor((L - 10) / 3)) : 2,
    wraithStepMs: Math.max(620, 980 - tier * 30),
    boosts: 1 + Math.floor(tier / 3),
    vaults: L < 2 ? 0 : L < 6 ? 2 : 3,
    traps: {
      spike: L < 2 ? 0 : 2 + Math.floor(tier / 3),
      mire: L < 3 ? 0 : 2 + Math.floor(tier / 4),
      alarm: L < 4 ? 0 : 1 + Math.floor(tier / 4),
    },
    vaultBonus: 400,
    theme: themeForLevel(L),
    chaserStepMs,
    patrollerStepMs: Math.round(chaserStepMs * 0.82),
    fogRadius: L < 3 ? 0 : endless ? Math.max(3.0, 3.4 - (L - 10) * 0.05) : Math.max(3.4, 6.8 - L * 0.34),
    parSeconds: endless ? 118 + (L - 10) * 14 : 18 + L * 10,
    hintCharges: 3,
    hintCost: 75,
  };
}

// A run is timed and counted, and both cost: seconds against par, moves
// against the optimal route, hints and hits straight off the total. Shards
// chained quickly build a combo, so a bold route through danger outscores a
// timid one. Grades run S (a near-perfect descent) down to D.
export function scoreRun(cfg, run) {
  const timeBonus = Math.max(0, Math.round((cfg.parSeconds * 2 - run.seconds) * 10));
  const shardBonus = run.shardsGot * 250;
  const comboBonus = run.comboBonus || 0;
  const boostBonus = (run.boostsGot || 0) * 50;
  const vaultBonus = (run.vaultsOpened || 0) * (cfg.vaultBonus || 400);
  const cleanBonus = run.hits === 0 ? 500 : 0;
  const efficiency = run.optimalMoves > 0 ? Math.min(1, run.optimalMoves / Math.max(1, run.moves)) : 0;
  const efficiencyBonus = Math.round(efficiency * 400);
  const movePenalty = run.moves * 2;
  const hintPenalty = (run.hintsUsed || 0) * cfg.hintCost;
  const hitPenalty = run.hits * 150;
  const trapPenalty = (run.trapHits || 0) * 40;
  const total = Math.max(
    0,
    1000 + timeBonus + shardBonus + comboBonus + boostBonus + vaultBonus + cleanBonus + efficiencyBonus - movePenalty - hintPenalty - hitPenalty - trapPenalty,
  );
  const grade = total >= 3000 ? 'S' : total >= 2400 ? 'A' : total >= 1800 ? 'B' : total >= 1200 ? 'C' : 'D';
  return {
    total,
    grade,
    timeBonus,
    shardBonus,
    comboBonus,
    boostBonus,
    vaultBonus,
    cleanBonus,
    efficiencyBonus,
    efficiencyPercent: Math.round(efficiency * 100),
    movePenalty,
    hintPenalty,
    hitPenalty,
    trapPenalty,
  };
}

// --- the turn ledger -------------------------------------------------------------
// The ledger prices the run so far against the run it could still become:
// moves spent vs the optimal moves the remaining route still needs, time
// against par, penalties banked, and the grade the run is heading for if the
// rest is played cleanly at optimal pace. It is the score's honest forecast,
// updated every step — a player can watch an S slip to an A the moment a
// detour stops paying for itself.

export function optimalRemaining(maze, entities, playerX, playerY, shardKeys) {
  let total = 0;
  let [x, y] = [playerX, playerY];
  const remaining = [...shardKeys].map((key) => key.split(',').map(Number));
  while (remaining.length > 0) {
    const dist = bfsDistances(maze, x, y);
    let bestIndex = 0;
    let bestDist = Infinity;
    remaining.forEach(([sx, sy], i) => {
      const d = dist[sy * maze.cols + sx];
      if (d >= 0 && d < bestDist) {
        bestDist = d;
        bestIndex = i;
      }
    });
    if (bestDist === Infinity) return Infinity;
    total += bestDist;
    [x, y] = remaining.splice(bestIndex, 1)[0];
  }
  const toExit = bfsPath(maze, x, y, entities.exit[0], entities.exit[1]);
  return toExit ? total + toExit.length : Infinity;
}

export function ledgerState(cfg, run) {
  const remaining = Math.max(0, run.optimalRemaining || 0);
  const optimalSoFar = Math.max(0, (run.optimalMoves || 0) - remaining);
  const projectedMoves = run.moves + remaining;
  // Optimal pace: a step every ~0.32s of play (step tween plus reading time).
  const projectedSeconds = run.seconds + remaining * 0.32;
  const projected = scoreRun(cfg, {
    seconds: projectedSeconds,
    moves: projectedMoves,
    hits: run.hits,
    shardsGot: run.shardsTotal,
    comboBonus: run.comboBonus || 0,
    boostsGot: run.boostsGot || 0,
    vaultsOpened: run.vaultsOpened || 0,
    hintsUsed: run.hintsUsed || 0,
    trapHits: run.trapHits || 0,
    optimalMoves: run.optimalMoves,
  });
  return {
    moves: run.moves,
    optimalSoFar,
    optimalRemaining: remaining,
    optimalMoves: run.optimalMoves || 0,
    seconds: run.seconds,
    parSeconds: cfg.parSeconds,
    shardsGot: run.shardsGot,
    shardsTotal: run.shardsTotal,
    vaultsOpened: run.vaultsOpened || 0,
    vaultsTotal: run.vaultsTotal || 0,
    penaltySeconds: run.penaltySeconds || 0,
    trapHits: run.trapHits || 0,
    hits: run.hits,
    projectedTotal: projected.total,
    projectedGrade: projected.grade,
    projectedMoves,
    projectedSeconds: Math.round(projectedSeconds * 10) / 10,
  };
}

// --- the par ghost ---------------------------------------------------------------
// The optimal route made visible: a translucent runner walks the greedy
// optimal route (nearest shard first, then the exit) at exactly par pace.
// Beat it to the portal and the run was faster than par; fall behind it and
// the ledger's projected grade stops being abstract — the ghost is right
// there, ahead of you. The route is the same measure optimalRouteLength
// prices, returned as cells so the ghost can walk it.

export function optimalRoutePath(maze, entities) {
  const path = [];
  let [x, y] = entities.start;
  const remaining = entities.shards.map(([sx, sy]) => [sx, sy]);
  while (remaining.length > 0) {
    const dist = bfsDistances(maze, x, y);
    let bestIndex = 0;
    let bestDist = Infinity;
    remaining.forEach(([sx, sy], i) => {
      const d = dist[sy * maze.cols + sx];
      if (d >= 0 && d < bestDist) {
        bestDist = d;
        bestIndex = i;
      }
    });
    const [sx, sy] = remaining.splice(bestIndex, 1)[0];
    const leg = bfsPath(maze, x, y, sx, sy) || [];
    for (const cell of leg) path.push(cell);
    [x, y] = [sx, sy];
  }
  const toExit = bfsPath(maze, x, y, entities.exit[0], entities.exit[1]) || [];
  for (const cell of toExit) path.push(cell);
  return path;
}

// Where the par ghost stands at a moment in the run: it covers the whole
// optimal route in exactly parSeconds, so its index is the run's clock made
// into a position. `done` means the ghost has already finished.
export function ghostCellAt(path, elapsedMs, parSeconds) {
  if (!path || path.length === 0) return null;
  const fraction = Math.min(1, Math.max(0, elapsedMs / (parSeconds * 1000)));
  const index = Math.min(path.length - 1, Math.floor(fraction * path.length));
  return { cell: path[index], index, fraction, done: fraction >= 1 };
}

// --- wraiths ---------------------------------------------------------------------
// A wraith drifts one cell per step straight toward the player, through
// walls: the neighbour (in bounds) with the smallest Manhattan distance to
// the player, ties broken toward the axis with more ground to cover, then
// in fixed N,E,S,W order so the drift is deterministic and learnable.

export function wraithNextCell(maze, wx, wy, px, py) {
  if (wx === px && wy === py) return [wx, wy];
  let best = null;
  let bestScore = Infinity;
  for (const d of DIRECTIONS) {
    const nx = wx + d.dx;
    const ny = wy + d.dy;
    if (nx < 0 || ny < 0 || nx >= maze.cols || ny >= maze.rows) continue;
    const manhattan = Math.abs(px - nx) + Math.abs(py - ny);
    // Prefer closing the longer axis first: a small deterministic bias.
    const axisBias = (d.dx !== 0 && Math.abs(px - wx) >= Math.abs(py - wy)) || (d.dy !== 0 && Math.abs(py - wy) > Math.abs(px - wx)) ? -0.5 : 0;
    const score = manhattan + axisBias;
    if (score < bestScore) {
      bestScore = score;
      best = [nx, ny];
    }
  }
  return best || [wx, wy];
}

// --- exploration and medals --------------------------------------------------------
// The map fills as you walk; exploredPercent is that fill as a number the
// HUD, the objectives panel and the EXPLORER medal all read.

export function exploredPercent(maze, visitedCount) {
  return Math.round((100 * visitedCount) / (maze.cols * maze.rows));
}

// Six medals price the ways a run can be good beyond its raw score: clean,
// greedy, fast, ghost-beating, thorough, and stylish. Each is earned or
// not, from the same run facts the score reads — no hidden state.
export function runMedals(cfg, run) {
  return [
    { id: 'clean', label: 'CLEAN RUN', earned: run.hits === 0 && (run.trapHits || 0) === 0 },
    { id: 'vault', label: 'VAULT RAIDER', earned: (run.vaultsTotal || 0) > 0 && run.vaultsOpened === run.vaultsTotal },
    { id: 'speed', label: 'SPEEDSTER', earned: run.seconds <= cfg.parSeconds },
    { id: 'ghost', label: 'GHOST BEATER', earned: !!run.ghostBeaten },
    { id: 'explorer', label: 'EXPLORER', earned: (run.exploredPercent || 0) >= 85 },
    { id: 'combo', label: 'COMBO MASTER', earned: (run.comboBonus || 0) >= 300 },
  ];
}
