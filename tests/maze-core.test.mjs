// Node tests for maze-core: run `node tests/maze-core.test.mjs` from the repo root.
import assert from 'node:assert';
import {
  WALL_E, WALL_S, WALL_W, WALL_N,
  hashSeed, rngFromSeed, generateMaze, openNeighbors, bfsDistances, bfsPath,
  placeEntities, optimalRouteLength, levelConfig, scoreRun, hintRoute,
  nearestHunterDistance, isDeadEnd, themeForLevel, trapRule, TRAP_KINDS,
  optimalRemaining, ledgerState,
  optimalRoutePath, ghostCellAt, wraithNextCell, exploredPercent, runMedals,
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

check('vaults: sealed dead-end chambers, one brass key, never blocking the exit', () => {
  const cfg = levelConfig(7);
  const rng = rngFromSeed(hashSeed('20261212-L7'));
  const maze = generateMaze(cfg.cols, cfg.rows, rng, cfg.braid);
  const ent = placeEntities(maze, rng, cfg);
  assert.strictEqual(ent.vaults.length, 3, 'depth 7 should seed 3 vaults');
  assert.ok(ent.key, 'a level with vaults must place the brass key');
  const dist = bfsDistances(maze, 0, 0);
  const occupied = new Set(['0,0', ent.exit.join(','), ent.key.join(','), ...ent.shards.map((s) => s.join(',')), ...ent.boosts.map((s) => s.join(','))]);
  for (const vault of ent.vaults) {
    assert.ok(!occupied.has(`${vault.x},${vault.y}`), 'vault overlaps another entity');
    assert.ok(dist[vault.y * maze.cols + vault.x] >= 6, 'vault too close to start');
    // The gate cell is a real neighbour of the chamber.
    assert.ok(openNeighbors(maze, vault.x, vault.y).some(([x, y]) => x === vault.gateX && y === vault.gateY), 'vault gate must open onto the chamber');
    // Sealing every vault (treating them as walls) still leaves the exit and
    // every shard reachable: vaults are bonus, never a lock on finishing.
    const sealed = new Set(ent.vaults.map((v) => `${v.x},${v.y}`));
    const seen = new Set(['0,0']);
    const queue = [[0, 0]];
    while (queue.length) {
      const [x, y] = queue.shift();
      for (const [nx, ny] of openNeighbors(maze, x, y)) {
        const k = `${nx},${ny}`;
        if (!seen.has(k) && !sealed.has(k)) {
          seen.add(k);
          queue.push([nx, ny]);
        }
      }
    }
    assert.ok(seen.has(ent.exit.join(',')), 'exit must stay reachable with vaults sealed');
    for (const shard of ent.shards) assert.ok(seen.has(shard.join(',')), 'shards must stay reachable with vaults sealed');
    assert.ok(seen.has(ent.key.join(',')), 'key must stay reachable with vaults sealed');
  }
  // Depth 1 has no vaults and no key.
  const cfg1 = levelConfig(1);
  const rng1 = rngFromSeed(hashSeed('20261212-L1'));
  const maze1 = generateMaze(cfg1.cols, cfg1.rows, rng1, cfg1.braid);
  const ent1 = placeEntities(maze1, rng1, cfg1);
  assert.strictEqual(ent1.vaults.length, 0);
  assert.strictEqual(ent1.key, null);
});

check('traps: three kinds, distinct rules, seeded placement off entities', () => {
  assert.deepStrictEqual([...TRAP_KINDS].sort(), ['alarm', 'mire', 'spike']);
  assert.strictEqual(trapRule('spike').timePenaltyMs, 3000);
  assert.strictEqual(trapRule('spike').knockback, true);
  assert.ok(trapRule('mire').moveMultiplier > 2, 'mire must slow steps');
  assert.strictEqual(trapRule('mire').timePenaltyMs, 0);
  assert.ok(trapRule('alarm').alertMs >= 4000, 'alarm must wake a hunter');
  assert.strictEqual(trapRule('bogus'), null);
  const cfg = levelConfig(8);
  const rng = rngFromSeed(hashSeed('20261212-L8'));
  const maze = generateMaze(cfg.cols, cfg.rows, rng, cfg.braid);
  const ent = placeEntities(maze, rng, cfg);
  const byKind = { spike: 0, mire: 0, alarm: 0 };
  const taken = new Set(['0,0', ent.exit.join(','), ent.key.join(','), ...ent.shards.map((s) => s.join(',')), ...ent.boosts.map((s) => s.join(',')), ...ent.vaults.map((v) => `${v.x},${v.y}`)]);
  for (const trap of ent.traps) {
    byKind[trap.kind]++;
    assert.ok(!taken.has(`${trap.x},${trap.y}`), 'trap overlaps another entity');
    taken.add(`${trap.x},${trap.y}`);
  }
  assert.strictEqual(byKind.spike, cfg.traps.spike);
  assert.strictEqual(byKind.mire, cfg.traps.mire);
  assert.strictEqual(byKind.alarm, cfg.traps.alarm);
  // Deterministic: same seed, same traps and vaults.
  const rngB = rngFromSeed(hashSeed('20261212-L8'));
  const mazeB = generateMaze(cfg.cols, cfg.rows, rngB, cfg.braid);
  const entB = placeEntities(mazeB, rngB, cfg);
  assert.deepStrictEqual(entB.traps, ent.traps);
  assert.deepStrictEqual(entB.vaults, ent.vaults);
  assert.deepStrictEqual(entB.key, ent.key);
});

check('depth themes shift by band: cyan, violet, amber, crimson', () => {
  assert.strictEqual(themeForLevel(1).name, 'CYAN SHALLOWS');
  assert.strictEqual(themeForLevel(3).name, 'CYAN SHALLOWS');
  assert.strictEqual(themeForLevel(4).name, 'VIOLET DEPTHS');
  assert.strictEqual(themeForLevel(6).name, 'VIOLET DEPTHS');
  assert.strictEqual(themeForLevel(7).name, 'AMBER VAULTS');
  assert.strictEqual(themeForLevel(8).name, 'AMBER VAULTS');
  assert.strictEqual(themeForLevel(9).name, 'CRIMSON ABYSS');
  assert.strictEqual(themeForLevel(10).name, 'CRIMSON ABYSS');
  const walls = new Set([1, 4, 7, 9].map((L) => themeForLevel(L).wall));
  assert.strictEqual(walls.size, 4, 'each band needs its own wall colour');
  assert.strictEqual(levelConfig(5).theme.name, 'VIOLET DEPTHS');
});

check('ledger: optimal remaining shrinks along the route, grade projects honestly', () => {
  const cfg = levelConfig(5);
  const rng = rngFromSeed(hashSeed('20261212-L5'));
  const maze = generateMaze(cfg.cols, cfg.rows, rng, cfg.braid);
  const ent = placeEntities(maze, rng, cfg);
  const optimal = optimalRouteLength(maze, ent);
  const shardKeys = new Set(ent.shards.map(([x, y]) => `${x},${y}`));
  assert.strictEqual(optimalRemaining(maze, ent, 0, 0, shardKeys), optimal, 'remaining at start equals the full optimal route');
  assert.strictEqual(optimalRemaining(maze, ent, ent.exit[0], ent.exit[1], new Set()), 0, 'nothing remains at the exit with all shards');
  const clean = ledgerState(cfg, {
    seconds: 20, moves: 40, hits: 0, shardsGot: 2, shardsTotal: cfg.shards,
    comboBonus: 100, boostsGot: 0, vaultsOpened: 1, vaultsTotal: 2,
    hintsUsed: 0, trapHits: 0, penaltySeconds: 0,
    optimalMoves: optimal, optimalRemaining: optimal - 38,
  });
  assert.strictEqual(clean.optimalSoFar, 38);
  assert.strictEqual(clean.projectedMoves, 40 + optimal - 38);
  assert.ok(['S', 'A'].includes(clean.projectedGrade), `clean run should project S/A, got ${clean.projectedGrade}`);
  const sloppy = ledgerState(cfg, {
    seconds: 160, moves: 300, hits: 2, shardsGot: 1, shardsTotal: cfg.shards,
    comboBonus: 0, boostsGot: 0, vaultsOpened: 0, vaultsTotal: 2,
    hintsUsed: 3, trapHits: 4, penaltySeconds: 22,
    optimalMoves: optimal, optimalRemaining: optimal - 30,
  });
  assert.ok(sloppy.projectedTotal < clean.projectedTotal, 'penalties and detours must lower the projection');
  assert.ok(['C', 'D'].includes(sloppy.projectedGrade), `sloppy run should project C/D, got ${sloppy.projectedGrade}`);
  // Vault bonus is priced into the score.
  const withVault = scoreRun(cfg, { seconds: 40, moves: 80, hits: 0, shardsGot: 4, vaultsOpened: 2, trapHits: 1, optimalMoves: 75 });
  const withoutVault = scoreRun(cfg, { seconds: 40, moves: 80, hits: 0, shardsGot: 4, vaultsOpened: 0, trapHits: 1, optimalMoves: 75 });
  assert.strictEqual(withVault.vaultBonus, 800);
  assert.strictEqual(withVault.total - withoutVault.total, 800);
  assert.strictEqual(withVault.trapPenalty, 40);
});

check('wraiths: placed from depth 5, drift through walls toward the player', () => {
  assert.strictEqual(levelConfig(4).wraiths, 0);
  assert.strictEqual(levelConfig(5).wraiths, 1);
  assert.strictEqual(levelConfig(8).wraiths, 2);
  assert.strictEqual(levelConfig(10).wraiths, 2);
  assert.ok(levelConfig(5).wraithStepMs > levelConfig(5).chaserStepMs * 2, 'wraiths are slow by design');
  const cfg = levelConfig(8);
  const rng = rngFromSeed(hashSeed('20261212-L8'));
  const maze = generateMaze(cfg.cols, cfg.rows, rng, cfg.braid);
  const ent = placeEntities(maze, rng, cfg);
  assert.strictEqual(ent.wraiths.length, 2);
  const taken = new Set(['0,0', ent.exit.join(','), ...ent.shards.map((s) => s.join(',')), ...ent.chasers.map((s) => s.join(','))]);
  for (const w of ent.wraiths) assert.ok(!taken.has(w.join(',')), 'wraith overlaps another entity');
  // The drift ignores walls: from a corner to the far corner it takes
  // exactly Manhattan steps, each one closing the distance by one.
  let [wx, wy] = [0, 0];
  const [px, py] = [maze.cols - 1, maze.rows - 1];
  let steps = 0;
  while (wx !== px || wy !== py) {
    const before = Math.abs(px - wx) + Math.abs(py - wy);
    [wx, wy] = wraithNextCell(maze, wx, wy, px, py);
    assert.ok(wx >= 0 && wy >= 0 && wx < maze.cols && wy < maze.rows, 'wraith left the maze');
    assert.strictEqual(Math.abs(px - wx) + Math.abs(py - wy), before - 1, 'every wraith step closes one cell');
    steps++;
    assert.ok(steps <= px + py, 'wraith must not wander');
  }
  assert.strictEqual(steps, px + py);
  // Deterministic: same position, same next cell; on the player, it stays.
  assert.deepStrictEqual(wraithNextCell(maze, 3, 3, 9, 9), wraithNextCell(maze, 3, 3, 9, 9));
  assert.deepStrictEqual(wraithNextCell(maze, 5, 5, 5, 5), [5, 5]);
});

check('endless depths: past 10 the maze keeps growing, themes cycle with ∞', () => {
  const d11 = levelConfig(11);
  assert.strictEqual(d11.endless, true);
  assert.strictEqual(levelConfig(10).endless, false);
  assert.ok(d11.cols > levelConfig(10).cols && d11.rows > levelConfig(10).rows);
  assert.ok(d11.parSeconds > levelConfig(10).parSeconds);
  assert.ok(d11.wraiths >= 2 && d11.chasers >= 3);
  assert.ok(d11.fogRadius > 0 && d11.fogRadius <= levelConfig(10).fogRadius);
  assert.strictEqual(d11.depthLabel, 'DEPTH 11 ∞');
  assert.ok(themeForLevel(11).name.endsWith('∞'));
  assert.strictEqual(themeForLevel(11).wall, themeForLevel(1).wall, 'endless themes cycle the four neons');
  assert.strictEqual(themeForLevel(14).wall, themeForLevel(9).wall);
  // Growth caps: depth 60 is no bigger than the caps allow.
  const d60 = levelConfig(60);
  assert.ok(d60.cols <= 41 && d60.rows <= 37 && d60.chasers <= 5 && d60.wraiths <= 3 && d60.shards <= 9);
  assert.ok(d60.chaserStepMs >= 170 && d60.wraithStepMs >= 620 && d60.fogRadius >= 3.0);
  // Campaign values are untouched by the endless branch.
  assert.strictEqual(levelConfig(10).chasers, 3);
  assert.strictEqual(levelConfig(10).parSeconds, 118);
  assert.strictEqual(levelConfig(5).wraiths, 1);
});

check('par ghost: optimal route path matches the priced route, ghost walks it at par pace', () => {
  const cfg = levelConfig(6);
  const rng = rngFromSeed(hashSeed('20261212-L6'));
  const maze = generateMaze(cfg.cols, cfg.rows, rng, cfg.braid);
  const ent = placeEntities(maze, rng, cfg);
  const path = optimalRoutePath(maze, ent);
  assert.strictEqual(path.length, optimalRouteLength(maze, ent), 'ghost route is the priced optimal route');
  assert.deepStrictEqual(path[path.length - 1], ent.exit, 'ghost route ends at the exit');
  const visitedCells = new Set(path.map(([x, y]) => `${x},${y}`));
  for (const shard of ent.shards) assert.ok(visitedCells.has(shard.join(',')), 'ghost route collects every shard');
  let [px, py] = ent.start;
  for (const [x, y] of path) {
    assert.strictEqual(Math.abs(x - px) + Math.abs(y - py), 1, 'ghost steps are adjacent');
    assert.ok(openNeighbors(maze, px, py).some(([nx, ny]) => nx === x && ny === y), 'ghost never crosses a wall');
    [px, py] = [x, y];
  }
  const start = ghostCellAt(path, 0, cfg.parSeconds);
  assert.strictEqual(start.index, 0);
  assert.strictEqual(start.done, false);
  const half = ghostCellAt(path, (cfg.parSeconds * 1000) / 2, cfg.parSeconds);
  assert.ok(half.index > path.length * 0.4 && half.index < path.length * 0.6, 'half of par, half the route');
  const end = ghostCellAt(path, cfg.parSeconds * 1000, cfg.parSeconds);
  assert.strictEqual(end.done, true);
  assert.deepStrictEqual(end.cell, ent.exit);
  assert.strictEqual(ghostCellAt([], 1000, cfg.parSeconds), null);
});

check('medals and explored percent price the run style honestly', () => {
  const cfg = levelConfig(5);
  const rng = rngFromSeed(5);
  const maze = generateMaze(11, 9, rng, 0);
  assert.strictEqual(exploredPercent(maze, 0), 0);
  assert.strictEqual(exploredPercent(maze, 99), 100);
  assert.strictEqual(exploredPercent(maze, 50), 51);
  const perfect = runMedals(cfg, { hits: 0, trapHits: 0, vaultsOpened: 2, vaultsTotal: 2, seconds: 40, ghostBeaten: true, exploredPercent: 92, comboBonus: 400 });
  assert.strictEqual(perfect.length, 6);
  assert.ok(perfect.every((m) => m.earned), 'a perfect run earns every medal');
  const rough = runMedals(cfg, { hits: 2, trapHits: 3, vaultsOpened: 0, vaultsTotal: 2, seconds: 200, ghostBeaten: false, exploredPercent: 40, comboBonus: 0 });
  assert.ok(rough.every((m) => !m.earned), 'a rough run earns none');
  const noVaults = runMedals(cfg, { hits: 0, trapHits: 0, vaultsOpened: 0, vaultsTotal: 0, seconds: 30, ghostBeaten: true, exploredPercent: 90, comboBonus: 300 });
  assert.strictEqual(noVaults.find((m) => m.id === 'vault').earned, false, 'no vaults on the depth, no vault medal');
  assert.strictEqual(noVaults.find((m) => m.id === 'combo').earned, true);
  assert.strictEqual(noVaults.find((m) => m.id === 'ghost').earned, true);
});

console.log(`\n${passed} checks passed`);
