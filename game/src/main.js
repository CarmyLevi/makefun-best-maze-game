// LABYRINTH // Neon Depths — game shell: state, timing, hunters, flow.
// Maze rules live in maze-core.js, painting in render-maze.js, sound in
// audio-synth.js and raw events in input-controls.js. This module wires them
// into a run: descend ten seeded depths, collect every shard to open the
// portal, and stay ahead of chasers that hunt by shortest path and patrollers
// that pace fixed loops. A run is timed and counted; both cost score.

import {
  hashSeed, rngFromSeed, generateMaze, openNeighbors, bfsPath, bfsDistances,
  placeEntities, optimalRouteLength, levelConfig, scoreRun,
  hintRoute, nearestHunterDistance, trapRule, optimalRemaining, ledgerState,
} from './maze-core.js';
import { drawScene, cellGeometry } from './render-maze.js';
import { sfx, setMuted, isMuted } from './audio-synth.js';
import { createInput } from './input-controls.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const overlay = document.getElementById('overlay');
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const scene = params.get('scene') || 'title';

const PLAYER_STEP_MS = 105;
const COMBO_WINDOW_MS = 6000;
const HIT_PENALTY_MS = 5000;
const INVULNERABLE_MS = 1600;

// --- run state ---------------------------------------------------------------
let state = 'title'; // title | play | pause | win | campaign
let level = 1;
let cfg;
let maze;
let entities;
let seedText;
let optimalMoves = 0;
let player;
let chasers = [];
let patrollers = [];
let shardsLeft = new Set();
let boostsLeft = new Set();
let visited = new Set();
let traps = [];
let trapByCell = new Map();
let vaultsOpenedSet = new Set();
let hasKey = false;
let keyTaken = false;
let trapHits = 0;
let penaltySeconds = 0;
let lastSafeCell = [0, 0];
let alarmArmed = true;
let wasOnMire = false;
let moves = 0;
let hits = 0;
let shardsGot = 0;
let boostsGot = 0;
let hintsUsed = 0;
let hintCharges = 0;
let hintTrail = null;
let hintTarget = null;
let hintUntil = 0;
let combo = 0;
let comboBonusTotal = 0;
let lastShardAt = -Infinity;
let elapsed = 0;
let startMs = 0;
let stamina = 1;
let boostFreeUntil = 0;
let invulnUntil = 0;
let breadcrumbs = true;
let particles = [];
let floaters = [];
let trail = [];
let shake = 0;
let dangerDistance = Infinity;
let lastDangerAt = 0;
let lastDangerSoundAt = 0;
let walkQueue = [];
let campaignScore = 0;
let lastResult = null;
let cachedLedger = null;
let unlockedLevel = Number(localStorage.getItem('labyrinth-unlocked') || 1);
// Screenshot scenes stage a frozen mid-run frame: hunters and the clock hold
// still so the shot is deterministic, and any real input unfreezes the run.
let sceneFrozen = false;

function dailySeed() {
  const d = new Date();
  return `neon-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

function announce(text) {
  $('status').textContent = text;
}

function loadLevel(nextLevel, seed) {
  level = nextLevel;
  seedText = seed || params.get('seed') || dailySeed();
  cfg = levelConfig(level);
  const rng = rngFromSeed(hashSeed(`${seedText}-L${level}`));
  maze = generateMaze(cfg.cols, cfg.rows, rng, cfg.braid);
  entities = placeEntities(maze, rng, cfg);
  optimalMoves = optimalRouteLength(maze, entities);
  player = { cx: 0, cy: 0, x: 0, y: 0, tx: 0, ty: 0, moving: false, moveStart: 0, dir: [1, 0], dashing: false };
  chasers = entities.chasers.map(([x, y], i) => ({
    cx: x, cy: y, x, y, tx: x, ty: y, moving: false, moveStart: 0, phase: i * 0.37, kind: 'chaser',
  }));
  patrollers = entities.patrollers.map((p, i) => ({
    cx: p.spawn[0], cy: p.spawn[1], x: p.spawn[0], y: p.spawn[1],
    tx: p.spawn[0], ty: p.spawn[1], moving: false, moveStart: 0,
    phase: 0.5 + i * 0.41, kind: 'patroller', waypoints: p.waypoints, waypointIndex: 1 % p.waypoints.length,
  }));
  shardsLeft = new Set(entities.shards.map(([x, y]) => `${x},${y}`));
  boostsLeft = new Set(entities.boosts.map(([x, y]) => `${x},${y}`));
  traps = entities.traps || [];
  trapByCell = new Map(traps.map((t) => [`${t.x},${t.y}`, t]));
  vaultsOpenedSet = new Set();
  hasKey = false;
  keyTaken = false;
  trapHits = 0;
  penaltySeconds = 0;
  lastSafeCell = [0, 0];
  alarmArmed = true;
  visited = new Set(['0,0']);
  moves = 0;
  hits = 0;
  shardsGot = 0;
  boostsGot = 0;
  hintsUsed = 0;
  hintCharges = cfg.hintCharges;
  hintTrail = null;
  hintUntil = 0;
  combo = 0;
  comboBonusTotal = 0;
  lastShardAt = -Infinity;
  elapsed = 0;
  stamina = 1;
  boostFreeUntil = 0;
  invulnUntil = 0;
  particles = [];
  floaters = [];
  trail = [];
  shake = 0;
  dangerDistance = Infinity;
  walkQueue = [];
  startMs = performance.now();
  updateHud();
}

// --- movement ----------------------------------------------------------------
// Steps tween between cells with an ease, so movement answers at once and
// still reads as motion. Input during a step is queued (one step deep), and
// held keys chain steps without a gap. Click-to-walk fills the same queue
// from a BFS route; any manual step cancels the route.

function isSealedVault(x, y) {
  const key = `${x},${y}`;
  return (entities.vaults || []).some((v) => v.x === x && v.y === y) && !hasKey && !vaultsOpenedSet.has(key);
}

function canStep(x, y, dx, dy) {
  if (isSealedVault(x + dx, y + dy)) return false;
  return openNeighbors(maze, x, y).some(([nx, ny]) => nx === x + dx && ny === y + dy);
}

function trapAt(x, y) {
  return trapByCell.get(`${x},${y}`) || null;
}

function tryStep(dx, dy) {
  if (state !== 'play') return;
  sceneFrozen = false;
  walkQueue = [];
  player.dir = [dx, dy];
  if (player.moving) {
    player.queuedStep = [dx, dy];
    return;
  }
  startStep(dx, dy);
}

function startStep(dx, dy) {
  if (!canStep(player.cx, player.cy, dx, dy)) {
    if (isSealedVault(player.cx + dx, player.cy + dy)) {
      addFloater(player.cx + dx, player.cy + dy, 'SEALED — FIND THE KEY', '#ffb347', performance.now());
      announce('The vault is sealed. Find the brass key.');
    }
    sfx.bump();
    return;
  }
  player.tx = player.cx + dx;
  player.ty = player.cy + dy;
  player.moving = true;
  player.moveStart = performance.now();
  player.dashing = input.dashHeld() && (stamina > 0.05 || performance.now() < boostFreeUntil);
  moves++;
  $('hMoves').textContent = moves;
  sfx.step();
}

function finishStep(now) {
  player.cx = player.tx;
  player.cy = player.ty;
  player.x = player.cx;
  player.y = player.cy;
  player.moving = false;
  visited.add(`${player.cx},${player.cy}`);
  trail.push([player.cx, player.cy]);
  if (trail.length > 14) trail.shift();
  collectAtPlayer(now);
  if (state !== 'play') return;
  if (walkQueue.length > 0) {
    const [nx, ny] = walkQueue.shift();
    player.dir = [nx - player.cx, ny - player.cy];
    startStep(nx - player.cx, ny - player.cy);
    return;
  }
  if (player.queuedStep) {
    const [dx, dy] = player.queuedStep;
    player.queuedStep = null;
    startStep(dx, dy);
    return;
  }
  const held = input.heldDirection();
  if (held) startStep(held[0], held[1]);
}

function walkTo(goalX, goalY) {
  if (state !== 'play') return;
  sceneFrozen = false;
  const path = bfsPath(maze, player.cx, player.cy, goalX, goalY);
  if (!path || path.length === 0) return;
  walkQueue = path;
  if (!player.moving) {
    const [nx, ny] = walkQueue.shift();
    player.dir = [nx - player.cx, ny - player.cy];
    startStep(nx - player.cx, ny - player.cy);
  }
}

// Traps resolve the moment a step lands: spikes charge +3s and throw the
// player back to the last safe cell, mire only slows the steps taken from
// it, and an alarm wakes the nearest hunter into a 5-second speed burst
// (re-armed once the player leaves the tile). Every trap hit is banked in
// the ledger, so a risky shortcut shows its price immediately.
function resolveTrap(now) {
  const trap = trapAt(player.cx, player.cy);
  if (!trap) {
    lastSafeCell = [player.cx, player.cy];
    alarmArmed = true;
    wasOnMire = false;
    return;
  }
  if (trap.kind === 'mire' && !wasOnMire) {
    wasOnMire = true;
    sfx.mire();
    addFloater(player.cx, player.cy, 'MIRE — SLOW', '#5cc878', now);
  }
  const rule = trapRule(trap.kind);
  if (trap.kind === 'spike') {
    trapHits++;
    penaltySeconds += rule.timePenaltyMs / 1000;
    startMs -= rule.timePenaltyMs;
    shake = 8;
    sfx.spike();
    burst(player.cx, player.cy, '#ff5c5c', 18);
    addFloater(player.cx, player.cy, 'SPIKES +3s', '#ff5c5c', now);
    announce('Spikes! Three seconds added, knocked back.');
    player.cx = lastSafeCell[0];
    player.cy = lastSafeCell[1];
    player.x = player.cx;
    player.y = player.cy;
    player.tx = player.cx;
    player.ty = player.cy;
    player.moving = false;
    player.queuedStep = null;
    walkQueue = [];
    invulnUntil = now + 700;
    updateHud();
  } else if (trap.kind === 'alarm' && alarmArmed) {
    alarmArmed = false;
    trapHits++;
    sfx.alarm();
    burst(player.cx, player.cy, '#ffb347', 16);
    addFloater(player.cx, player.cy, 'ALARM!', '#ffb347', now);
    const dist = bfsDistances(maze, player.cx, player.cy);
    let nearest = null;
    let best = Infinity;
    for (const hunter of [...chasers, ...patrollers]) {
      const d = dist[hunter.cy * maze.cols + hunter.cx];
      if (d >= 0 && d < best) {
        best = d;
        nearest = hunter;
      }
    }
    if (nearest) nearest.alertUntil = now + rule.alertMs;
    announce('Alarm! The nearest sentinel speeds up.');
    updateHud();
  }
}

function collectAtPlayer(now) {
  const key = `${player.cx},${player.cy}`;
  // The brass key opens every vault gate for the rest of the level.
  if (entities.key && !keyTaken && player.cx === entities.key[0] && player.cy === entities.key[1]) {
    keyTaken = true;
    hasKey = true;
    burst(player.cx, player.cy, '#ffd94d', 20);
    addFloater(player.cx, player.cy, 'BRASS KEY', '#ffd94d', now);
    sfx.key();
    announce('Brass key taken. Vault gates are open.');
    updateHud();
  }
  // Stepping into a vault with the key banks its bonus shard once.
  const vault = (entities.vaults || []).find((v) => v.x === player.cx && v.y === player.cy);
  if (vault && hasKey && !vaultsOpenedSet.has(key)) {
    vaultsOpenedSet.add(key);
    burst(player.cx, player.cy, '#ffb347', 26);
    addFloater(player.cx, player.cy, `VAULT +${cfg.vaultBonus}`, '#ffb347', now);
    sfx.vault();
    announce(`Vault opened. Bonus ${cfg.vaultBonus} banked.`);
    updateHud();
  }
  resolveTrap(now);
  if (state !== 'play') return;
  if (shardsLeft.has(key)) {
    shardsLeft.delete(key);
    shardsGot++;
    combo = now - lastShardAt <= COMBO_WINDOW_MS ? combo + 1 : 1;
    lastShardAt = now;
    const comboBonus = (combo - 1) * 100;
    comboBonusTotal += comboBonus;
    burst(player.cx, player.cy, '#ffd94d', 16);
    addFloater(player.cx, player.cy, combo > 1 ? `+${250 + comboBonus} COMBO x${combo}` : '+250', '#ffd94d', now);
    sfx.shard(combo);
    if (shardsLeft.size === 0) {
      sfx.portalOpen();
      addFloater(entities.exit[0], entities.exit[1], 'PORTAL OPEN', '#37f5ff', now);
      announce('All shards collected. The portal is open.');
    } else {
      announce(`Shard collected. ${shardsLeft.size} to go.`);
    }
    updateHud();
  }
  if (boostsLeft.has(key)) {
    boostsLeft.delete(key);
    boostsGot++;
    stamina = 1;
    boostFreeUntil = now + 1500;
    burst(player.cx, player.cy, '#7affaa', 14);
    addFloater(player.cx, player.cy, 'BOOST +50', '#7affaa', now);
    sfx.boost();
  }
  if (player.cx === entities.exit[0] && player.cy === entities.exit[1] && shardsLeft.size === 0) {
    winLevel();
  }
}

// --- hunters -----------------------------------------------------------------
// Chasers take the BFS shortest path to the player every step: relentless,
// but braid loops and dashing break their line. Patrollers pace a fixed
// waypoint loop at higher speed: faster, but their route can be timed.

function chaserStep(hunter, now) {
  const path = bfsPath(maze, hunter.cx, hunter.cy, player.cx, player.cy);
  if (!path || path.length === 0) return;
  hunter.tx = path[0][0];
  hunter.ty = path[0][1];
  hunter.moving = true;
  hunter.moveStart = now;
}

function patrollerStep(hunter, now) {
  const [wx, wy] = hunter.waypoints[hunter.waypointIndex];
  if (hunter.cx === wx && hunter.cy === wy) {
    hunter.waypointIndex = (hunter.waypointIndex + 1) % hunter.waypoints.length;
  }
  const [gx, gy] = hunter.waypoints[hunter.waypointIndex];
  const path = bfsPath(maze, hunter.cx, hunter.cy, gx, gy);
  if (!path || path.length === 0) return;
  hunter.tx = path[0][0];
  hunter.ty = path[0][1];
  hunter.moving = true;
  hunter.moveStart = now;
}

function updateHunter(hunter, stepMs, now, stepFn) {
  if (!hunter.moving) stepFn(hunter, now);
  if (!hunter.moving) return;
  const t = Math.min(1, (now - hunter.moveStart) / stepMs);
  hunter.x = hunter.cx + (hunter.tx - hunter.cx) * t;
  hunter.y = hunter.cy + (hunter.ty - hunter.cy) * t;
  if (t >= 1) {
    hunter.cx = hunter.tx;
    hunter.cy = hunter.ty;
    hunter.x = hunter.cx;
    hunter.y = hunter.cy;
    hunter.moving = false;
  }
}

function onHit(now) {
  hits++;
  shake = 11;
  sfx.hit();
  burst(player.cx, player.cy, '#ff3ec8', 22);
  addFloater(player.cx, player.cy, 'CAUGHT +5s', '#ff3ec8', now);
  player.cx = 0;
  player.cy = 0;
  player.x = 0;
  player.y = 0;
  player.tx = 0;
  player.ty = 0;
  player.moving = false;
  player.queuedStep = null;
  walkQueue = [];
  trail = [];
  invulnUntil = now + INVULNERABLE_MS;
  startMs -= HIT_PENALTY_MS;
  announce('Caught by a sentinel. Back to the entrance, five seconds added.');
  updateHud();
}

function burst(cx, cy, color, count) {
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 0.4 + Math.random() * 1.6;
    particles.push({ x: cx + 0.5, y: cy + 0.5, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: 1, color });
  }
}

function addFloater(x, y, text, color, now) {
  floaters.push({ x, y, text, color, born: now });
  if (floaters.length > 6) floaters.shift();
}

// --- hints -------------------------------------------------------------------
// A hint reveals the shortest route to the nearest shard (or the exit) for a
// few seconds. Charges are limited and each use costs score, so a hint is a
// tool that changes the route, not a substitute for reading the maze.

function useHint() {
  if (state !== 'play' || hintCharges <= 0) return;
  const route = hintRoute(maze, player.cx, player.cy, shardsLeft, entities.exit);
  if (!route) return;
  hintCharges--;
  hintsUsed++;
  hintTrail = route.path;
  hintTarget = route.target;
  hintUntil = performance.now() + 2600;
  sfx.hint();
  addFloater(player.cx, player.cy, `HINT -${cfg.hintCost}`, '#ffd94d', performance.now());
  updateHud();
}

// --- flow --------------------------------------------------------------------

function liveScore() {
  return scoreRun(cfg, {
    seconds: elapsed / 1000,
    moves,
    hits,
    shardsGot,
    comboBonus: comboBonusTotal,
    boostsGot,
    vaultsOpened: vaultsOpenedSet.size,
    hintsUsed,
    trapHits,
    optimalMoves,
  });
}

function currentLedger() {
  return ledgerState(cfg, {
    seconds: elapsed / 1000,
    moves,
    hits,
    shardsGot,
    shardsTotal: cfg.shards,
    comboBonus: comboBonusTotal,
    boostsGot,
    vaultsOpened: vaultsOpenedSet.size,
    vaultsTotal: (entities.vaults || []).length,
    hintsUsed,
    trapHits,
    penaltySeconds: penaltySeconds + hits * (HIT_PENALTY_MS / 1000),
    optimalMoves,
    optimalRemaining: optimalRemaining(maze, entities, player.cx, player.cy, shardsLeft),
  });
}

function winLevel() {
  lastResult = liveScore();
  campaignScore += lastResult.total;
  const bestKey = `labyrinth-best-L${level}`;
  const previousBest = Number(localStorage.getItem(bestKey) || 0);
  if (lastResult.total > previousBest) localStorage.setItem(bestKey, String(lastResult.total));
  if (level + 1 > unlockedLevel) {
    unlockedLevel = Math.min(10, level + 1);
    localStorage.setItem('labyrinth-unlocked', String(unlockedLevel));
  }
  sfx.win();
  burst(entities.exit[0], entities.exit[1], '#37f5ff', 42);
  state = level >= 10 ? 'campaign' : 'win';
  announce(`Level ${level} clear. Score ${lastResult.total}, grade ${lastResult.grade}.`);
  showWin();
  updateHud();
}

function showOverlay(html) {
  overlay.innerHTML = html;
  overlay.classList.remove('hidden');
}

function hideOverlay() {
  overlay.classList.add('hidden');
}

function depthsHtml() {
  let dots = '';
  for (let i = 1; i <= 10; i++) {
    const cls = i < unlockedLevel ? 'done' : i === unlockedLevel ? 'now' : '';
    dots += `<span class="${cls}" data-level="${i}" title="Depth ${i}">${i}</span>`;
  }
  return `<div class="depths">${dots}</div>`;
}

function showTitle() {
  state = 'title';
  showOverlay(`
    <h2>LABYRINTH</h2>
    <p>Ten neon depths — cyan shallows to the crimson abyss. Collect every <b style="color:#ffd94d">shard</b>, open the portal, and stay ahead of the sentinels: chasers hunt by shortest path, patrollers pace their loops, and the fog closes in as you descend.</p>
    <p style="margin-top:6px">🗝 One <b style="color:#ffd94d">brass key</b> per depth opens its sealed <b style="color:#ffb347">vaults</b> (+400 each) · <b style="color:#ff5c5c">spikes</b> +3s & knockback · <b style="color:#5cc878">mire</b> slows you · <b style="color:#ffb347">alarms</b> wake hunters · the <b>turn ledger</b> prices every move against the optimal route, live.</p>
    ${depthsHtml()}
    <p>Seed <b style="color:#37f5ff">${seedText}</b> · same seed, same labyrinth · share <b>?seed=${seedText}</b> and race it · click a depth to start there</p>
    <div class="btns">
      <button class="primary" id="startBtn">▶ DESCEND</button>
      <button id="dailyBtn">Daily seed</button>
      <button id="howBtn">How to play</button>
    </div>`);
  $('startBtn').onclick = () => { sfx.click(); campaignScore = 0; loadLevel(Math.min(unlockedLevel, 10)); state = 'play'; hideOverlay(); };
  $('dailyBtn').onclick = () => { sfx.click(); loadLevel(1, dailySeed()); showTitle(); };
  $('howBtn').onclick = showHow;
  overlay.querySelectorAll('.depths span').forEach((dot) => {
    dot.style.cursor = 'pointer';
    dot.onclick = () => {
      const target = Number(dot.dataset.level);
      if (target <= unlockedLevel) {
        sfx.click();
        campaignScore = 0;
        loadLevel(target);
        state = 'play';
        hideOverlay();
      }
    };
  });
}

function showHow() {
  showOverlay(`
    <h2>HOW TO PLAY</h2>
    <p><b>Move</b> WASD / arrows / swipe, or <b>click a cell</b> to walk there. <b>Dash</b> Shift (drains stamina; green boost pads refill it). <b>H</b> hint reveals the shortest route — 3 charges, each costs score. <b>B</b> breadcrumbs, <b>P</b> pause, <b>R</b> restart, <b>M</b> mute.</p>
    <p style="margin-top:8px">Grab all shards to unlock the portal at the maze's farthest point. Chain shards quickly for combo bonuses. A sentinel touch sends you back to the entrance with a +5s penalty. Score rewards speed, few moves against the optimal route, and clean runs — chase the <b style="color:#ffd94d">S</b> grade.</p>
    <p style="margin-top:8px"><b style="color:#ffd94d">Vaults & key:</b> from depth 2, sealed brass vaults hide bonus shards (+400). One brass key per depth opens every gate — detour or skip, the ledger shows the price. <b style="color:#ff5c5c">Spikes</b> cost +3s and knock you back to your last safe cell; <b style="color:#5cc878">mire</b> makes steps from it crawl; <b style="color:#ffb347">alarms</b> speed the nearest hunter for 5s. The <b>turn ledger</b> (right panel) tracks moves vs optimal, time vs par, penalties and your projected grade. Each depth band wears its own colour: cyan, violet, amber, crimson.</p>
    <div class="btns"><button class="primary" id="backBtn">Back</button></div>`);
  $('backBtn').onclick = showTitle;
}

function showWin() {
  const r = lastResult;
  const done = state === 'campaign';
  showOverlay(`
    <div class="grade">${r.grade}</div>
    <h2>${done ? 'CAMPAIGN COMPLETE' : `LEVEL ${level} CLEAR`}</h2>
    <p>Score <b style="color:#37f5ff">${r.total.toLocaleString()}</b> · time ${(elapsed / 1000).toFixed(1)}s vs par ${cfg.parSeconds}s · moves ${moves} vs optimal ${optimalMoves} · route efficiency ${r.efficiencyPercent}%<br>
    time bonus +${r.timeBonus} · shards +${r.shardBonus}${r.comboBonus ? ` · combo +${r.comboBonus}` : ''}${r.boostBonus ? ` · boosts +${r.boostBonus}` : ''}${r.vaultBonus ? ` · <span style="color:#ffb347">vault bonus +${r.vaultBonus} (${vaultsOpenedSet.size} opened)</span>` : ''}${r.cleanBonus ? ` · clean run +${r.cleanBonus}` : ''} · efficiency +${r.efficiencyBonus}<br>
    penalties: moves −${r.movePenalty}${r.hintPenalty ? ` · hints −${r.hintPenalty}` : ''}${r.hitPenalty ? ` · hits −${r.hitPenalty}` : ''}${r.trapPenalty ? ` · traps −${r.trapPenalty}` : ''} · time penalties +${penaltySeconds + hits * 5}s · hits ${hits} · traps sprung ${trapHits}<br>
    Campaign total <b style="color:#ffd94d">${campaignScore.toLocaleString()}</b></p>
    <div class="btns">
      ${done ? '<button class="primary" id="againBtn">↻ NEW RUN</button>' : '<button class="primary" id="nextBtn">▼ DESCEND DEEPER</button>'}
      <button id="retryBtn">Retry level</button>
      <button id="titleBtn">Title</button>
    </div>`);
  const next = $('nextBtn');
  if (next) next.onclick = () => { sfx.click(); loadLevel(level + 1); state = 'play'; hideOverlay(); };
  const again = $('againBtn');
  if (again) again.onclick = () => { sfx.click(); campaignScore = 0; loadLevel(1); state = 'play'; hideOverlay(); };
  $('retryBtn').onclick = () => { sfx.click(); campaignScore -= r.total; loadLevel(level); state = 'play'; hideOverlay(); };
  $('titleBtn').onclick = () => { sfx.click(); showTitle(); };
}

function showPause() {
  showOverlay(`<h2>PAUSED</h2><p>Level ${level} · seed ${seedText} · time ${(elapsed / 1000).toFixed(1)}s · moves ${moves}</p>
    <div class="btns"><button class="primary" id="resumeBtn">▶ Resume</button><button id="restartBtn2">Restart</button><button id="titleBtn2">Title</button></div>`);
  $('resumeBtn').onclick = () => { sfx.click(); state = 'play'; startMs = performance.now() - elapsed; hideOverlay(); };
  $('restartBtn2').onclick = () => { sfx.click(); loadLevel(level); state = 'play'; hideOverlay(); };
  $('titleBtn2').onclick = () => { sfx.click(); showTitle(); };
}

function updateHud() {
  $('hLevel').textContent = level;
  $('hTime').textContent = (elapsed / 1000).toFixed(1);
  $('hShards').textContent = `${shardsGot}/${cfg.shards}`;
  $('hMoves').textContent = moves;
  $('hHints').textContent = hintCharges;
  $('hKey').textContent = hasKey ? '🗝 KEY' : (entities.vaults || []).length ? '🔒 no key' : '—';
  $('hVaults').textContent = `${vaultsOpenedSet.size}/${(entities.vaults || []).length}`;
  $('hGrade').textContent = state === 'title' ? '—' : currentLedger().projectedGrade;
  // On the title screen no run exists yet, so the score reads zero; in a run
  // it is the live projection, bleeding away as time and moves accumulate.
  $('hScore').textContent = state === 'title' ? '0' : liveScore().total.toLocaleString();
}

// --- input wiring --------------------------------------------------------------

function cellFromPoint(px, py) {
  const geo = cellGeometry(canvas, maze);
  const x = Math.floor((px - geo.originX) / geo.size);
  const y = Math.floor((py - geo.originY) / geo.size);
  if (x < 0 || y < 0 || x >= maze.cols || y >= maze.rows) return null;
  return [x, y];
}

const input = createInput(canvas, {
  onStep: (dx, dy) => tryStep(dx, dy),
  onWalkTo: (x, y) => walkTo(x, y),
  onHint: () => useHint(),
  onToggleBreadcrumbs: () => { breadcrumbs = !breadcrumbs; },
  onToggleMute: () => { setMuted(!isMuted()); $('muteBtn').textContent = isMuted() ? '🔇 Muted' : '🔊 Sound'; },
  onTogglePause: () => {
    if (state === 'play') { state = 'pause'; showPause(); }
    else if (state === 'pause') { state = 'play'; startMs = performance.now() - elapsed; hideOverlay(); }
  },
  onRestart: () => {
    if (state === 'play' || state === 'pause') { loadLevel(level); state = 'play'; hideOverlay(); }
  },
  onConfirm: () => {
    if (state === 'title') { campaignScore = 0; loadLevel(Math.min(unlockedLevel, 10)); state = 'play'; hideOverlay(); }
    else if (state === 'win') { loadLevel(level + 1); state = 'play'; hideOverlay(); }
    else if (state === 'campaign') { campaignScore = 0; loadLevel(1); state = 'play'; hideOverlay(); }
  },
  onDashTap: () => sfx.dash(),
}, cellFromPoint);

$('hintBtn').onclick = () => useHint();
$('pauseBtn').onclick = () => {
  if (state === 'play') { state = 'pause'; showPause(); }
  else if (state === 'pause') { state = 'play'; startMs = performance.now() - elapsed; hideOverlay(); }
};
$('restartBtn').onclick = () => {
  if (state === 'play' || state === 'pause') { loadLevel(level); state = 'play'; hideOverlay(); }
};
$('muteBtn').onclick = () => { setMuted(!isMuted()); $('muteBtn').textContent = isMuted() ? '🔇 Muted' : '🔊 Sound'; };
$('fullBtn').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
};

// --- main loop -----------------------------------------------------------------

function easeStep(t) {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function tick(now) {
  if (state === 'play' && !sceneFrozen) {
    elapsed = now - startMs;
    $('hTime').textContent = (elapsed / 1000).toFixed(1);
    $('hScore').textContent = liveScore().total.toLocaleString();
    if (player.dashing && player.moving && now >= boostFreeUntil) stamina = Math.max(0, stamina - 0.012);
    else stamina = Math.min(1, stamina + 0.006);
    $('stamina').style.width = `${stamina * 100}%`;

    if (player.moving) {
      // Mire drags at the step taken from it: the tile you stand on sets the
      // pace of leaving it, dash or not.
      const standing = trapAt(player.cx, player.cy);
      const mireFactor = standing && standing.kind === 'mire' ? trapRule('mire').moveMultiplier : 1;
      const duration = (player.dashing ? PLAYER_STEP_MS / 2 : PLAYER_STEP_MS) * mireFactor;
      const t = Math.min(1, (now - player.moveStart) / duration);
      const eased = easeStep(t);
      player.x = player.cx + (player.tx - player.cx) * eased;
      player.y = player.cy + (player.ty - player.cy) * eased;
      if (t >= 1) finishStep(now);
    }

    for (const hunter of chasers) updateHunter(hunter, hunter.alertUntil && now < hunter.alertUntil ? cfg.chaserStepMs * 0.55 : cfg.chaserStepMs, now, chaserStep);
    for (const hunter of patrollers) updateHunter(hunter, hunter.alertUntil && now < hunter.alertUntil ? cfg.patrollerStepMs * 0.55 : cfg.patrollerStepMs, now, patrollerStep);
    for (const hunter of [...chasers, ...patrollers]) {
      const dx = hunter.x - player.x;
      const dy = hunter.y - player.y;
      if (dx * dx + dy * dy < 0.22 && now >= invulnUntil) {
        onHit(now);
        break;
      }
    }

    if (now - lastDangerAt > 150) {
      lastDangerAt = now;
      cachedLedger = currentLedger();
      $('hGrade').textContent = cachedLedger.projectedGrade;
      dangerDistance = nearestHunterDistance(maze, player.cx, player.cy, [...chasers, ...patrollers]);
      if (dangerDistance <= 3 && now - lastDangerSoundAt > 750) {
        lastDangerSoundAt = now;
        sfx.danger();
      }
    }
  }

  particles = particles.filter((p) => (p.life -= 0.02) > 0);
  for (const p of particles) {
    p.x += p.vx * 0.06;
    p.y += p.vy * 0.06;
    p.vx *= 0.94;
    p.vy *= 0.94;
  }
  floaters = floaters.filter((f) => now - f.born < 1100);
  if (shake > 0) {
    shake *= 0.85;
    if (shake < 0.4) shake = 0;
  }

  drawScene(ctx, canvas, {
    state, cfg, maze, entities, player, chasers, patrollers,
    shardsLeft, boostsLeft, visited, breadcrumbs, particles, floaters, trail,
    hintTrail, hintTarget, hintUntil, invulnUntil, dangerDistance, shake,
    traps, vaultsOpenedSet, hasKey, keyTaken,
    ledger: state === 'title' ? null : cachedLedger || currentLedger(),
  }, now);
  requestAnimationFrame(tick);
}

// --- screenshot scenes ---------------------------------------------------------
// Deterministic staged runs for shots.json: the same seed always stages the
// same frame, so screenshots are real renders of this code in a known state.

function stageWalk(cells) {
  for (const [x, y] of cells) visited.add(`${x},${y}`);
  const last = cells[cells.length - 1] || [0, 0];
  player.cx = last[0];
  player.cy = last[1];
  player.x = last[0];
  player.y = last[1];
  player.tx = last[0];
  player.ty = last[1];
  trail = cells.slice(-12);
}

function placeHunterNear(hunter, stepsAway) {
  const route = bfsPath(maze, player.cx, player.cy, entities.exit[0], entities.exit[1]) || [];
  const spot = route[Math.min(stepsAway, route.length - 1)];
  if (!spot || !hunter) return;
  hunter.cx = spot[0];
  hunter.cy = spot[1];
  hunter.x = spot[0];
  hunter.y = spot[1];
  hunter.tx = spot[0];
  hunter.ty = spot[1];
  hunter.moving = false;
}

// Staging helpers: place a hunter on the BFS ring exactly `stepsAway` maze
// steps from the player (deterministic scan), and mark explored memory
// around walked ground so the minimap reads as a real run's map.
function placeHunterAtRing(hunter, stepsAway, taken) {
  if (!hunter) return;
  const dist = bfsDistances(maze, player.cx, player.cy);
  for (let y = 0; y < maze.rows; y++) {
    for (let x = 0; x < maze.cols; x++) {
      if (dist[y * maze.cols + x] !== stepsAway) continue;
      const key = `${x},${y}`;
      if (taken.has(key)) continue;
      taken.add(key);
      hunter.cx = x;
      hunter.cy = y;
      hunter.x = x;
      hunter.y = y;
      hunter.tx = x;
      hunter.ty = y;
      hunter.moving = false;
      visited.add(key);
      return;
    }
  }
}

function expandExplored(cells) {
  for (const [x, y] of cells) {
    visited.add(`${x},${y}`);
    for (const [nx, ny] of openNeighbors(maze, x, y)) visited.add(`${nx},${ny}`);
  }
}

function stageTrapNear(kind, stepsAway, taken) {
  const trap = traps.find((t) => t.kind === kind);
  if (!trap) return;
  const dist = bfsDistances(maze, player.cx, player.cy);
  for (let y = 0; y < maze.rows; y++) {
    for (let x = 0; x < maze.cols; x++) {
      if (dist[y * maze.cols + x] !== stepsAway) continue;
      const key = `${x},${y}`;
      if (taken.has(key) || shardsLeft.has(key)) continue;
      taken.add(key);
      trapByCell.delete(`${trap.x},${trap.y}`);
      trap.x = x;
      trap.y = y;
      trapByCell.set(key, trap);
      visited.add(key);
      return;
    }
  }
}

function stageKeyAndVault() {
  hasKey = true;
  keyTaken = true;
  const vault = (entities.vaults || [])[0];
  if (vault) {
    vaultsOpenedSet.add(`${vault.x},${vault.y}`);
    const path = bfsPath(maze, player.cx, player.cy, vault.gateX, vault.gateY) || [];
    expandExplored([...path, [vault.x, vault.y]]);
  }
}

// Walk the greedy shard route for staging: collect shards the route passes,
// so the staged frame shows real progress — shards banked, map filled, and a
// hint trail with somewhere left to go.
function stageRouteWalk(fraction) {
  const walked = [[0, 0]];
  let [x, y] = [0, 0];
  const remaining = new Set(shardsLeft);
  while (remaining.size > 0) {
    const route = hintRoute(maze, x, y, remaining, entities.exit);
    if (!route) break;
    for (const cell of route.path) walked.push(cell);
    [x, y] = route.target;
    remaining.delete(`${x},${y}`);
  }
  const toExit = bfsPath(maze, x, y, entities.exit[0], entities.exit[1]) || [];
  for (const cell of toExit) walked.push(cell);
  const cut = Math.max(8, Math.floor(walked.length * fraction));
  const slice = walked.slice(0, cut);
  stageWalk(slice);
  expandExplored(slice);
  for (const [cx, cy] of slice) {
    const key = `${cx},${cy}`;
    if (shardsLeft.has(key)) {
      shardsLeft.delete(key);
      shardsGot++;
    }
    if (boostsLeft.has(key)) {
      boostsLeft.delete(key);
      boostsGot++;
    }
    if (entities.key && cx === entities.key[0] && cy === entities.key[1]) {
      keyTaken = true;
      hasKey = true;
    }
  }
  return slice.length;
}

function stageCoverScene() {
  state = 'play';
  hideOverlay();
  sceneFrozen = true;
  const walked = stageRouteWalk(0.55);
  expandExplored(trail);
  // Keep one shard in play near the action so the goal is on screen.
  if (shardsLeft.size === 0) {
    const dist = bfsDistances(maze, player.cx, player.cy);
    let best = null;
    let bestDist = Infinity;
    for (const [sx, sy] of entities.shards) {
      const d = dist[sy * maze.cols + sx];
      if (d >= 3 && d < bestDist) {
        bestDist = d;
        best = [sx, sy];
      }
    }
    if (best) {
      shardsLeft.add(`${best[0]},${best[1]}`);
      shardsGot = Math.max(0, shardsGot - 1);
    }
  }
  moves = walked + 9;
  elapsed = 31400;
  startMs = performance.now() - elapsed;
  stamina = 0.68;
  combo = 2;
  comboBonusTotal = 100;
  trapHits = 1;
  penaltySeconds = 3;
  stageKeyAndVault();
  const taken = new Set([`${player.cx},${player.cy}`]);
  placeHunterAtRing(chasers[0], 3, taken);
  placeHunterAtRing(chasers[1] || patrollers[0], 5, taken);
  if (patrollers[0] && chasers[1]) placeHunterAtRing(patrollers[0], 6, taken);
  stageTrapNear('spike', 2, taken);
  stageTrapNear('alarm', 4, taken);
  dangerDistance = 3;
  useHint();
  hintUntil = performance.now() + 60000;
  sceneFrozen = true;
  burst(player.cx, player.cy, '#ffd94d', 14);
  addFloater(player.cx - 2, player.cy, '+350 COMBO x2', '#ffd94d', performance.now());
  cachedLedger = currentLedger();
  updateHud();
}

function stageFogScene() {
  state = 'play';
  hideOverlay();
  sceneFrozen = true;
  const walked = stageRouteWalk(0.48);
  expandExplored(trail);
  moves = walked + 14;
  elapsed = 58400;
  startMs = performance.now() - elapsed;
  trapHits = 2;
  penaltySeconds = 3;
  stageKeyAndVault();
  const taken = new Set([`${player.cx},${player.cy}`]);
  stageTrapNear('spike', 2, taken);
  stageTrapNear('mire', 3, taken);
  stageTrapNear('alarm', 3, taken);
  placeHunterAtRing(chasers[0], 4, taken);
  placeHunterAtRing(chasers[1] || patrollers[0], 6, taken);
  dangerDistance = 2;
  burst(player.cx, player.cy, '#ffb347', 10);
  addFloater(player.cx, player.cy, 'ALARM!', '#ffb347', performance.now());
  cachedLedger = currentLedger();
  updateHud();
}

function stageWinScene() {
  state = 'play';
  hideOverlay();
  stageRouteWalk(1);
  expandExplored(trail);
  hasKey = true;
  keyTaken = true;
  for (const vault of entities.vaults || []) vaultsOpenedSet.add(`${vault.x},${vault.y}`);
  trapHits = 1;
  penaltySeconds = 3;
  elapsed = 42100;
  moves = optimalMoves + 18;
  hits = 0;
  comboBonusTotal = 300;
  boostsGot = Math.max(boostsGot, 1);
  hintsUsed = 1;
  hintCharges = cfg.hintCharges - 1;
  startMs = performance.now() - elapsed;
  cachedLedger = currentLedger();
  winLevel();
}

loadLevel(Number(params.get('level') || 1));
if (scene === 'cover' || scene === 'play') stageCoverScene();
else if (scene === 'fog') stageFogScene();
else if (scene === 'win') stageWinScene();
else {
  if (scene === 'title' && params.get('seed')) unlockedLevel = Math.max(unlockedLevel, 3);
  showTitle();
}
requestAnimationFrame(tick);
