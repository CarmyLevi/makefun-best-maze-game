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

  return { start: [0, 0], exit, shards, chasers, patrollers, boosts, solutionLength: farthest };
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

// --- campaign curve and scoring ----------------------------------------------
// Ten depths. Mazes grow, fog tightens, hunters multiply and quicken, and the
// tools stay the same — difficulty comes from the maze and its hunters, not
// from taking the player's abilities away.

export function levelConfig(level) {
  const L = Math.max(1, Math.min(10, level));
  const chaserStepMs = Math.max(170, 330 - L * 17);
  return {
    level: L,
    cols: 9 + L * 2,
    rows: 7 + L * 2,
    braid: Math.min(0.35, 0.08 + L * 0.03),
    shards: 2 + Math.floor(L / 2),
    chasers: L < 2 ? 0 : Math.min(3, 1 + Math.floor((L - 2) / 3)),
    patrollers: L < 4 ? 0 : L < 8 ? 1 : 2,
    boosts: 1 + Math.floor(L / 3),
    chaserStepMs,
    patrollerStepMs: Math.round(chaserStepMs * 0.82),
    fogRadius: L < 3 ? 0 : Math.max(3.4, 6.8 - L * 0.34),
    parSeconds: 18 + L * 10,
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
  const cleanBonus = run.hits === 0 ? 500 : 0;
  const efficiency = run.optimalMoves > 0 ? Math.min(1, run.optimalMoves / Math.max(1, run.moves)) : 0;
  const efficiencyBonus = Math.round(efficiency * 400);
  const movePenalty = run.moves * 2;
  const hintPenalty = (run.hintsUsed || 0) * cfg.hintCost;
  const hitPenalty = run.hits * 150;
  const total = Math.max(
    0,
    1000 + timeBonus + shardBonus + comboBonus + boostBonus + cleanBonus + efficiencyBonus - movePenalty - hintPenalty - hitPenalty,
  );
  const grade = total >= 3000 ? 'S' : total >= 2400 ? 'A' : total >= 1800 ? 'B' : total >= 1200 ? 'C' : 'D';
  return {
    total,
    grade,
    timeBonus,
    shardBonus,
    comboBonus,
    boostBonus,
    cleanBonus,
    efficiencyBonus,
    efficiencyPercent: Math.round(efficiency * 100),
    movePenalty,
    hintPenalty,
    hitPenalty,
  };
}
