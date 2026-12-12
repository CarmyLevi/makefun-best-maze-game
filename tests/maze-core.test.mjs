// Node tests for maze-core: run `node tests/maze-core.test.mjs` from the repo root.
import assert from 'node:assert';
import {
  WALL_E, WALL_S, WALL_W, WALL_N,
  hashSeed, rngFromSeed, generateMaze, openNeighbors, bfsDistances, bfsPath,
  placeEntities, optimalRouteLength, levelConfig, scoreRun, hintRoute,
  nearestHunterDistance, isDeadEnd,
} from '../game/src/maze-core.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('ok -', name);
}

function passageCount(maze) {
  let passages = 0;
  for (let y = 0; y < maze.rows; y++) {
    for (let x = 0; x < maze.cols; x++) {
      const c = maze.cells[y * maze.cols + x];
      if (!(c & WALL_E) && x + 1 < maze.cols) passages++;
      if (!(c & WALL_S) && y + 1 < maze.rows) passages++;
    }
  }
  return passages;
}

check('seeded rng is deterministic', () => {
  const a = rngFromSeed(hashSeed('neon-20261212'));
  const b = rngFromSeed(hashSeed('neon-20261212'));
  for (let i = 0; i < 50; i++) assert.strictEqual(a(), b());
});

check('perfect maze: every cell reachable, walls symmetric', () => {
  for (const [cols, rows] of [[11, 9], [21, 17], [29, 27]]) {
    const rng = rngFromSeed(1234 + cols);
    const maze = generateMaze(cols, rows, rng, 0);
    const dist = bfsDistances(maze, 0, 0);
    assert.ok([...dist].every((d) => d >= 0), `unreachable cell in ${cols}x${rows}`);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const c = maze.cells[y * cols + x];
        if (x + 1 < cols) assert.strictEqual(!!(c & WALL_E), !!(maze.cells[y * cols + x + 1] & WALL_W));
        if (y + 1 < rows) assert.strictEqual(!!(c & WALL_S), !!(maze.cells[(y + 1) * cols + x] & WALL_N));
      }
    }
    assert.strictEqual(passageCount(maze), cols * rows - 1);
  }
});

check('braiding adds loops but keeps full connectivity', () => {
  const rng = rngFromSeed(777);
  const maze = generateMaze(21, 17, rng, 0.35);
  const dist = bfsDistances(maze, 0, 0);
  assert.ok([...dist].every((d) => d >= 0));
  assert.ok(passageCount(maze) > maze.cols * maze.rows - 1, 'braid should add passages');
});

check('bfsPath returns a valid step-by-step route', () => {
  const rng = rngFromSeed(42);
  const maze = generateMaze(15, 13, rng, 0.2);
  const path = bfsPath(maze, 0, 0, 14, 12);
  assert.ok(path && path.length > 0);
  let [px, py] = [0, 0];
  for (const [x, y] of path) {
    assert.strictEqual(Math.abs(x - px) + Math.abs(y - py), 1, 'steps must be adjacent');
    assert.ok(openNeighbors(maze, px, py).some(([nx, ny]) => nx === x && ny === y), 'step must not cross a wall');
    [px, py] = [x, y];
  }
  assert.deepStrictEqual([px, py], [14, 12]);
});

check('placeEntities: exit is farthest, entities distinct and reachable', () => {
  const rng = rngFromSeed(20261212);
  const maze = generateMaze(25, 21, rng, 0.2);
  const ent = placeEntities(maze, rng, { shards: 4, chasers: 3, patrollers: 2, boosts: 3 });
  const dist = bfsDistances(maze, 0, 0);
  assert.strictEqual(dist[ent.exit[1] * maze.cols + ent.exit[0]], Math.max(...dist));
  const keys = new Set(['0,0', ent.exit.join(',')]);
  const spots = [...ent.shards, ...ent.chasers, ...ent.patrollers.map((p) => p.spawn), ...ent.boosts];
  for (const s of spots) {
    assert.ok(!keys.has(s.join(',')), 'entity overlap');
    keys.add(s.join(','));
    assert.ok(dist[s[1] * maze.cols + s[0]] >= 4, 'entity too close to start');
  }
  assert.strictEqual(ent.shards.length, 4);
  assert.strictEqual(ent.chasers.length, 3);
  assert.strictEqual(ent.patrollers.length, 2);
  assert.strictEqual(ent.boosts.length, 3);
  for (const p of ent.patrollers) assert.ok(p.waypoints.length >= 2, 'patroller needs a loop');
  assert.ok(ent.solutionLength >= maze.cols + maze.rows, 'solution should be non-trivial');
});

check('boost pads prefer dead ends', () => {
  const rng = rngFromSeed(99);
  const maze = generateMaze(21, 17, rng, 0.1);
  const ent = placeEntities(maze, rng, { shards: 3, chasers: 1, patrollers: 0, boosts: 3 });
  const deadEndBoosts = ent.boosts.filter(([x, y]) => isDeadEnd(maze, x, y));
  assert.ok(deadEndBoosts.length >= 1, 'at least one boost should hide in a dead end');
});

check('hintRoute aims at the nearest shard, then the exit', () => {
  const rng = rngFromSeed(7);
  const maze = generateMaze(15, 13, rng, 0.2);
  const ent = placeEntities(maze, rng, { shards: 3, chasers: 0, patrollers: 0, boosts: 0 });
  const shardKeys = new Set(ent.shards.map(([x, y]) => `${x},${y}`));
  const route = hintRoute(maze, 0, 0, shardKeys, ent.exit);
  assert.strictEqual(route.targetKind, 'shard');
  assert.deepStrictEqual(route.path[route.path.length - 1], route.target);
  const exitRoute = hintRoute(maze, 0, 0, new Set(), ent.exit);
  assert.strictEqual(exitRoute.targetKind, 'exit');
  assert.strictEqual(exitRoute.path.length, ent.solutionLength);
});

check('optimalRouteLength covers every shard then the exit', () => {
  const rng = rngFromSeed(20261212);
  const maze = generateMaze(19, 15, rng, 0.2);
  const ent = placeEntities(maze, rng, { shards: 3, chasers: 1, patrollers: 1, boosts: 1 });
  const optimal = optimalRouteLength(maze, ent);
  assert.ok(optimal > ent.solutionLength, 'collecting shards must lengthen the route');
  // Walking the greedy nearest-shard route by hand must match the measure.
  let total = 0;
  let [x, y] = ent.start;
  const remaining = [...ent.shards];
  while (remaining.length) {
    const dist = bfsDistances(maze, x, y);
    remaining.sort((a, b) => dist[a[1] * maze.cols + a[0]] - dist[b[1] * maze.cols + b[0]]);
    const [sx, sy] = remaining.shift();
    total += dist[sy * maze.cols + sx];
    [x, y] = [sx, sy];
  }
  total += bfsPath(maze, x, y, ent.exit[0], ent.exit[1]).length;
  assert.strictEqual(optimal, total);
});

check('nearestHunterDistance measures maze steps, not pixels', () => {
  const rng = rngFromSeed(31);
  const maze = generateMaze(13, 11, rng, 0);
  const path = bfsPath(maze, 0, 0, 12, 10);
  const hunter = { cx: path[4][0], cy: path[4][1] };
  assert.strictEqual(nearestHunterDistance(maze, 0, 0, [hunter]), 5);
  assert.strictEqual(nearestHunterDistance(maze, 0, 0, []), Infinity);
});

check('levelConfig scales monotonically', () => {
  let prev = levelConfig(1);
  for (let L = 2; L <= 10; L++) {
    const c = levelConfig(L);
    assert.ok(c.cols >= prev.cols && c.rows >= prev.rows);
    assert.ok(c.chasers + c.patrollers >= prev.chasers + prev.patrollers);
    assert.ok(c.chaserStepMs <= prev.chaserStepMs);
    assert.ok(c.patrollerStepMs < c.chaserStepMs, 'patrollers are faster but predictable');
    prev = c;
  }
  assert.strictEqual(levelConfig(1).chasers, 0);
  assert.strictEqual(levelConfig(1).fogRadius, 0);
  assert.ok(levelConfig(10).fogRadius > 0);
  assert.strictEqual(levelConfig(10).chasers, 3);
  assert.strictEqual(levelConfig(10).patrollers, 2);
});

check('scoreRun grades sensibly and prices hints, hits and combos', () => {
  const cfg = levelConfig(5);
  const fast = scoreRun(cfg, { seconds: 30, moves: 70, hits: 0, shardsGot: 4, comboBonus: 300, boostsGot: 1, hintsUsed: 0, optimalMoves: 65 });
  const slow = scoreRun(cfg, { seconds: 300, moves: 400, hits: 3, shardsGot: 4, comboBonus: 0, boostsGot: 0, hintsUsed: 3, optimalMoves: 65 });
  assert.ok(fast.total > slow.total);
  assert.ok(['S', 'A'].includes(fast.grade));
  assert.strictEqual(fast.cleanBonus, 500);
  assert.strictEqual(slow.cleanBonus, 0);
  assert.strictEqual(slow.hintPenalty, 3 * cfg.hintCost);
  assert.strictEqual(slow.hitPenalty, 450);
  assert.ok(fast.efficiencyPercent > slow.efficiencyPercent);
  assert.ok(fast.efficiencyPercent <= 100);
});

console.log(`\n${passed} checks passed`);
