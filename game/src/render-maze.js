// LABYRINTH // Neon Depths — all canvas drawing lives here: the maze, its
// hunters and treasures, fog of war with an explored-memory map, the minimap,
// particles and floating score text. main.js owns state and timing; this
// module only reads a view object and paints it, so a frame is a pure
// function of the run so far.

import { WALL_N, WALL_E, WALL_S, WALL_W } from './maze-core.js';

// The canvas keeps a right-hand instrument column (map, turn ledger, trap
// legend) so the maze, the run's memory and its price are all on one screen.
export const PANEL_WIDTH = 252;

export function cellGeometry(canvas, maze) {
  const areaW = canvas.width - PANEL_WIDTH - 28;
  const size = Math.min(areaW / maze.cols, (canvas.height - 24) / maze.rows);
  return {
    size,
    originX: (areaW - size * maze.cols) / 2 + 6,
    originY: (canvas.height - size * maze.rows) / 2,
  };
}

function themeOf(view) {
  return (view.cfg && view.cfg.theme) || { name: 'CYAN SHALLOWS', wall: '#37f5ff', wallDim: '55,245,255', accent: '#37f5ff', floor: '#0b1030', floorDeep: '#05060f', panel: '#2b3d7d' };
}

export function cellCenter(geo, x, y) {
  return [geo.originX + (x + 0.5) * geo.size, geo.originY + (y + 0.5) * geo.size];
}

// How clearly a cell shows: 1 inside the sight radius, a dim memory where the
// player has already walked (the map fills as you go), a faint silhouette
// where they have not. With fog off, everything is fully lit.
export function cellVisibility(view, x, y) {
  const radius = view.cfg.fogRadius;
  if (radius <= 0 || view.state === 'title') return 1;
  const dx = x - view.player.x;
  const dy = y - view.player.y;
  const distance = Math.sqrt(dx * dx + dy * dy);
  if (distance <= radius * 0.72) return 1;
  if (distance <= radius) return 0.8;
  return view.visited.has(`${x},${y}`) ? 0.5 : 0.2;
}

function drawFloor(ctx, canvas, view, geo) {
  const theme = themeOf(view);
  const gradient = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, 60, canvas.width / 2, canvas.height / 2, Math.max(canvas.width, canvas.height) * 0.72);
  gradient.addColorStop(0, theme.floor);
  gradient.addColorStop(1, theme.floorDeep);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // A faint checker over the whole board keeps even unexplored ground legible
  // as maze floor, so no half of the frame ever reads as empty black.
  for (let y = 0; y < view.maze.rows; y++) {
    for (let x = 0; x < view.maze.cols; x++) {
      const alpha = cellVisibility(view, x, y);
      const checker = (x + y) % 2 === 0 ? 0.028 : 0.012;
      ctx.fillStyle = `rgba(${theme.wallDim},${checker + alpha * 0.02})`;
      ctx.fillRect(geo.originX + x * geo.size + 1, geo.originY + y * geo.size + 1, geo.size - 2, geo.size - 2);
    }
  }
  // Explored floor tiles glow in the depth's colour, so progress through the
  // maze is visible at a glance even outside the fog radius.
  for (const key of view.visited) {
    const [x, y] = key.split(',').map(Number);
    const alpha = cellVisibility(view, x, y);
    ctx.fillStyle = `rgba(${theme.wallDim},${0.07 + alpha * 0.07})`;
    ctx.fillRect(geo.originX + x * geo.size + 1, geo.originY + y * geo.size + 1, geo.size - 2, geo.size - 2);
  }
  // Vault chambers keep a brass wash once their ground is known, opened or not.
  for (const vault of view.entities.vaults || []) {
    const alpha = cellVisibility(view, vault.x, vault.y);
    if (alpha < 0.3 && !view.visited.has(`${vault.x},${vault.y}`)) continue;
    ctx.fillStyle = 'rgba(255,179,71,0.13)';
    ctx.fillRect(geo.originX + vault.x * geo.size + 1, geo.originY + vault.y * geo.size + 1, geo.size - 2, geo.size - 2);
  }
}

function drawBreadcrumbs(ctx, view, geo) {
  if (!view.breadcrumbs) return;
  ctx.fillStyle = 'rgba(55,245,255,0.16)';
  for (const key of view.visited) {
    const [x, y] = key.split(',').map(Number);
    const [cx, cy] = cellCenter(geo, x, y);
    ctx.beginPath();
    ctx.arc(cx, cy, geo.size * 0.08, 0, 7);
    ctx.fill();
  }
}

function drawBoostPads(ctx, view, geo, now) {
  for (const key of view.boostsLeft) {
    const [x, y] = key.split(',').map(Number);
    if (cellVisibility(view, x, y) < 0.3) continue;
    const [cx, cy] = cellCenter(geo, x, y);
    const pulse = 0.5 + 0.5 * Math.sin(now / 240 + x + y);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = `rgba(122,255,170,${0.55 + pulse * 0.4})`;
    ctx.lineWidth = 2;
    ctx.shadowColor = '#7affaa';
    ctx.shadowBlur = 8 + pulse * 6;
    ctx.beginPath();
    ctx.arc(0, 0, geo.size * 0.3, 0, 7);
    ctx.stroke();
    ctx.fillStyle = '#7affaa';
    ctx.beginPath();
    ctx.moveTo(-geo.size * 0.05, -geo.size * 0.16);
    ctx.lineTo(geo.size * 0.12, -geo.size * 0.02);
    ctx.lineTo(geo.size * 0.02, -geo.size * 0.02);
    ctx.lineTo(geo.size * 0.07, geo.size * 0.16);
    ctx.lineTo(-geo.size * 0.12, geo.size * 0.02);
    ctx.lineTo(-geo.size * 0.02, geo.size * 0.02);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

function drawPortal(ctx, view, geo, now) {
  const [ex, ey] = view.entities.exit;
  const [cx, cy] = cellCenter(geo, ex, ey);
  const open = view.shardsLeft.size === 0;
  const visibility = cellVisibility(view, ex, ey);
  // The way out always beacons faintly through the fog: it is worth finding,
  // and the palette keeps it findable.
  const alpha = open ? Math.max(visibility, 0.6) : Math.max(visibility, 0.42);
  const pulse = 0.5 + 0.5 * Math.sin(now / 300);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(cx, cy);
  ctx.rotate(now / 900);
  ctx.strokeStyle = open ? '#37f5ff' : '#5a6bb0';
  ctx.lineWidth = 2.5;
  ctx.shadowColor = open ? '#37f5ff' : 'transparent';
  ctx.shadowBlur = open ? 14 + pulse * 10 : 0;
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(0, 0, geo.size * (0.15 + i * 0.09), i * 1.2, i * 1.2 + 4.2);
    ctx.stroke();
  }
  ctx.restore();
  // The exit is labelled from the first frame — locked grey while shards
  // remain, bright cyan once the portal opens — so the goal reads at a glance.
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = open ? '#37f5ff' : '#8fa3d9';
  ctx.font = `bold ${Math.max(9, geo.size * 0.32)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('EXIT', cx, cy - geo.size * 0.42);
  ctx.restore();
}

function drawShards(ctx, view, geo, now) {
  for (const key of view.shardsLeft) {
    const [x, y] = key.split(',').map(Number);
    const visibility = cellVisibility(view, x, y);
    if (visibility < 0.3 && !view.visited.has(key)) continue;
    const [cx, cy] = cellCenter(geo, x, y);
    const bob = Math.sin(now / 280 + x * 1.7 + y) * geo.size * 0.05;
    ctx.save();
    ctx.globalAlpha = Math.max(visibility, 0.45);
    ctx.translate(cx, cy + bob);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#ffd94d';
    ctx.shadowColor = '#ffd94d';
    ctx.shadowBlur = 12;
    const s = geo.size * 0.16;
    ctx.fillRect(-s, -s, s * 2, s * 2);
    ctx.restore();
  }
}

function drawWalls(ctx, view, geo) {
  const theme = themeOf(view);
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(2.4, geo.size * 0.11);
  // Walls draw per segment with the cell's visibility, so explored corridors
  // stay readable in memory while unseen ones fade into the dark. Unseen
  // walls still hold a silhouette: the maze's shape is always on screen.
  for (let y = 0; y < view.maze.rows; y++) {
    for (let x = 0; x < view.maze.cols; x++) {
      const cell = view.maze.cells[y * view.maze.cols + x];
      const alpha = cellVisibility(view, x, y);
      ctx.strokeStyle = `rgba(${theme.wallDim},${0.2 + alpha * 0.8})`;
      ctx.shadowColor = `rgba(${theme.wallDim},0.55)`;
      ctx.shadowBlur = alpha > 0.7 ? 7 : 0;
      const px = geo.originX + x * geo.size;
      const py = geo.originY + y * geo.size;
      ctx.beginPath();
      if (cell & WALL_N) { ctx.moveTo(px, py); ctx.lineTo(px + geo.size, py); }
      if (cell & WALL_W) { ctx.moveTo(px, py); ctx.lineTo(px, py + geo.size); }
      if (y === view.maze.rows - 1 && (cell & WALL_S)) { ctx.moveTo(px, py + geo.size); ctx.lineTo(px + geo.size, py + geo.size); }
      if (x === view.maze.cols - 1 && (cell & WALL_E)) { ctx.moveTo(px + geo.size, py); ctx.lineTo(px + geo.size, py + geo.size); }
      ctx.stroke();
    }
  }
  ctx.shadowBlur = 0;
}

function drawHintTrail(ctx, view, geo, now) {
  if (!view.hintTrail || now > view.hintUntil) return;
  const fade = Math.min(1, (view.hintUntil - now) / 600);
  ctx.save();
  ctx.globalAlpha = 0.85 * fade;
  ctx.strokeStyle = '#ffd94d';
  ctx.lineWidth = Math.max(2, geo.size * 0.12);
  ctx.setLineDash([geo.size * 0.22, geo.size * 0.16]);
  ctx.lineDashOffset = -now / 40;
  ctx.shadowColor = '#ffd94d';
  ctx.shadowBlur = 8;
  ctx.beginPath();
  const [sx, sy] = cellCenter(geo, view.player.cx, view.player.cy);
  ctx.moveTo(sx, sy);
  for (const [x, y] of view.hintTrail) {
    const [cx, cy] = cellCenter(geo, x, y);
    ctx.lineTo(cx, cy);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  const [tx, ty] = view.hintTarget;
  const [tcx, tcy] = cellCenter(geo, tx, ty);
  ctx.beginPath();
  ctx.arc(tcx, tcy, geo.size * (0.3 + 0.06 * Math.sin(now / 150)), 0, 7);
  ctx.stroke();
  ctx.restore();
}

function drawParticles(ctx, view, geo) {
  for (const p of view.particles) {
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(geo.originX + p.x * geo.size, geo.originY + p.y * geo.size, geo.size * 0.07 * p.life + 1, 0, 7);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawHunter(ctx, geo, hunter, now, isPatroller) {
  const [cx, cy] = cellCenter(geo, hunter.x, hunter.y);
  const wobble = Math.sin(now / 160 + hunter.phase * 9) * geo.size * 0.03;
  const alerted = hunter.alertUntil && now < hunter.alertUntil;
  ctx.save();
  ctx.translate(cx, cy + wobble);
  // A dark halo ring keeps hunters readable against bright walls at any size.
  ctx.strokeStyle = alerted ? '#ffd94d' : 'rgba(255,62,200,0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, geo.size * (alerted ? 0.44 : 0.4), 0, 7);
  ctx.stroke();
  ctx.fillStyle = isPatroller ? '#ff9f43' : '#ff3ec8';
  ctx.shadowColor = isPatroller ? '#ff9f43' : '#ff3ec8';
  ctx.shadowBlur = 16;
  ctx.beginPath();
  if (isPatroller) {
    // Patrollers are diamonds: predictable, mechanical, faster.
    ctx.moveTo(0, -geo.size * 0.34);
    ctx.lineTo(geo.size * 0.31, 0);
    ctx.lineTo(0, geo.size * 0.34);
    ctx.lineTo(-geo.size * 0.31, 0);
  } else {
    // Chasers are fangs: they hunt by shortest path and never stop.
    ctx.moveTo(0, -geo.size * 0.35);
    ctx.lineTo(geo.size * 0.29, geo.size * 0.24);
    ctx.lineTo(0, geo.size * 0.09);
    ctx.lineTo(-geo.size * 0.29, geo.size * 0.24);
  }
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(-geo.size * 0.09, -geo.size * 0.05, geo.size * 0.045, 0, 7);
  ctx.arc(geo.size * 0.09, -geo.size * 0.05, geo.size * 0.045, 0, 7);
  ctx.fill();
  if (alerted) {
    ctx.fillStyle = '#ffd94d';
    ctx.font = `bold ${Math.max(11, geo.size * 0.4)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('!', 0, -geo.size * 0.48);
  }
  ctx.restore();
}

function drawPlayer(ctx, view, geo, now) {
  // A short fading trail makes movement read as motion, not teleporting.
  view.trail.forEach((point, i) => {
    const alpha = (i / Math.max(1, view.trail.length)) * 0.3;
    ctx.fillStyle = `rgba(55,245,255,${alpha})`;
    ctx.beginPath();
    ctx.arc(geo.originX + (point[0] + 0.5) * geo.size, geo.originY + (point[1] + 0.5) * geo.size, geo.size * 0.13, 0, 7);
    ctx.fill();
  });
  const invulnerable = now < view.invulnUntil;
  if (invulnerable && Math.floor(now / 90) % 2 !== 0) return;
  const [cx, cy] = cellCenter(geo, view.player.x, view.player.y);
  ctx.save();
  ctx.translate(cx, cy);
  // Lantern ring: a pulsing halo in the depth's colour marks the player from
  // across the frame — the eye should land here first, always.
  const pulse = 0.5 + 0.5 * Math.sin(now / 260);
  ctx.strokeStyle = themeOf(view).accent;
  ctx.lineWidth = 2.4;
  ctx.shadowColor = themeOf(view).accent;
  ctx.shadowBlur = 12 + pulse * 8;
  ctx.beginPath();
  ctx.arc(0, 0, geo.size * (0.42 + pulse * 0.04), 0, 7);
  ctx.stroke();
  ctx.fillStyle = '#eaf6ff';
  ctx.shadowBlur = 18;
  ctx.beginPath();
  ctx.arc(0, 0, geo.size * 0.31, 0, 7);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#0b1030';
  ctx.beginPath();
  ctx.arc(view.player.dir[0] * geo.size * 0.1, view.player.dir[1] * geo.size * 0.1, geo.size * 0.11, 0, 7);
  ctx.fill();
  // The brass key rides on the sprite once carried, so vault state reads
  // without checking the HUD.
  if (view.hasKey) {
    ctx.fillStyle = '#ffd94d';
    ctx.shadowColor = '#ffd94d';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(geo.size * 0.26, -geo.size * 0.26, geo.size * 0.09, 0, 7);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillRect(geo.size * 0.3, -geo.size * 0.29, geo.size * 0.16, geo.size * 0.05);
  }
  ctx.restore();
}

// The lantern: fog depths darken radially beyond the sight radius, so the
// lit circle around the player reads as carried light and hunters surface at
// its edge. Explored memory stays faintly readable through it.
function drawLanternFog(ctx, canvas, view, geo) {
  const radius = view.cfg.fogRadius;
  if (radius <= 0 || view.state === 'title') return;
  const [px, py] = cellCenter(geo, view.player.x, view.player.y);
  const inner = radius * geo.size * 0.62;
  const outer = radius * geo.size * 1.5;
  const gradient = ctx.createRadialGradient(px, py, inner, px, py, outer);
  gradient.addColorStop(0, 'rgba(2,2,10,0)');
  gradient.addColorStop(0.55, 'rgba(2,2,10,0.28)');
  gradient.addColorStop(1, 'rgba(2,2,10,0.62)');
  ctx.fillStyle = gradient;
  ctx.fillRect(geo.originX - 12, geo.originY - 12, view.maze.cols * geo.size + 24, view.maze.rows * geo.size + 24);
  // A warm core glow sells the lantern itself.
  const glow = ctx.createRadialGradient(px, py, 4, px, py, inner);
  glow.addColorStop(0, `rgba(${themeOf(view).wallDim},0.10)`);
  glow.addColorStop(1, `rgba(${themeOf(view).wallDim},0)`);
  ctx.fillStyle = glow;
  ctx.fillRect(px - inner, py - inner, inner * 2, inner * 2);
}

function drawDangerVignette(ctx, canvas, view, now) {
  if (view.state !== 'play' || view.dangerDistance > 5) return;
  const closeness = 1 - view.dangerDistance / 6;
  const pulse = 0.5 + 0.5 * Math.sin(now / 180);
  const gradient = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, canvas.height * 0.46, canvas.width / 2, canvas.height / 2, canvas.height * 0.78);
  gradient.addColorStop(0, 'rgba(255,62,200,0)');
  gradient.addColorStop(1, `rgba(255,62,200,${0.04 + closeness * 0.13 * (0.6 + pulse * 0.4)})`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}

function drawFloaters(ctx, view, geo, now) {
  ctx.save();
  ctx.font = `bold ${Math.max(11, geo.size * 0.42)}px sans-serif`;
  ctx.textAlign = 'center';
  for (const floater of view.floaters) {
    const age = (now - floater.born) / 1100;
    if (age >= 1) continue;
    ctx.globalAlpha = 1 - age;
    ctx.fillStyle = floater.color;
    ctx.shadowColor = floater.color;
    ctx.shadowBlur = 8;
    const [cx, cy] = cellCenter(geo, floater.x, floater.y);
    ctx.fillText(floater.text, cx, cy - geo.size * (0.3 + age * 0.7));
  }
  ctx.restore();
}

// --- vaults, key, traps --------------------------------------------------------
// Vault gates are brass bars across the chamber's mouth: sealed until the
// level's brass key is carried, then open for good. Traps wear distinct
// icons — red spikes, green mire rings, amber alarm bells — matched in the
// legend so the maze teaches its own hazards.

function drawTraps(ctx, view, geo, now) {
  for (const trap of view.traps || []) {
    const visibility = cellVisibility(view, trap.x, trap.y);
    if (visibility < 0.3 && !view.visited.has(`${trap.x},${trap.y}`)) continue;
    const [cx, cy] = cellCenter(geo, trap.x, trap.y);
    const s = geo.size;
    ctx.save();
    ctx.globalAlpha = Math.max(visibility, 0.5);
    ctx.translate(cx, cy);
    if (trap.kind === 'spike') {
      ctx.fillStyle = 'rgba(255,70,70,0.16)';
      ctx.fillRect(-s * 0.42, -s * 0.42, s * 0.84, s * 0.84);
      ctx.fillStyle = '#ff5c5c';
      ctx.shadowColor = '#ff5c5c';
      ctx.shadowBlur = 6;
      for (const ox of [-0.24, 0, 0.24]) {
        ctx.beginPath();
        ctx.moveTo(ox * s - s * 0.09, s * 0.2);
        ctx.lineTo(ox * s, -s * 0.22);
        ctx.lineTo(ox * s + s * 0.09, s * 0.2);
        ctx.closePath();
        ctx.fill();
      }
    } else if (trap.kind === 'mire') {
      ctx.fillStyle = 'rgba(80,200,120,0.2)';
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.4, 0, 7);
      ctx.fill();
      ctx.strokeStyle = '#5cc878';
      ctx.lineWidth = 2;
      const wob = Math.sin(now / 300 + trap.x) * s * 0.03;
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.26 + wob, 0, 7);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.13, 0, 7);
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(255,179,71,0.15)';
      ctx.fillRect(-s * 0.42, -s * 0.42, s * 0.84, s * 0.84);
      ctx.fillStyle = '#ffb347';
      ctx.shadowColor = '#ffb347';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(0, -s * 0.05, s * 0.16, Math.PI, 0);
      ctx.fill();
      ctx.fillRect(-s * 0.2, -s * 0.05, s * 0.4, s * 0.07);
      ctx.beginPath();
      ctx.arc(0, s * 0.12, s * 0.05, 0, 7);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawVaultsAndKey(ctx, view, geo, now) {
  for (const vault of view.entities.vaults || []) {
    const key = `${vault.x},${vault.y}`;
    const opened = view.vaultsOpenedSet && view.vaultsOpenedSet.has(key);
    const visibility = cellVisibility(view, vault.x, vault.y);
    if (visibility < 0.3 && !view.visited.has(key) && !view.visited.has(`${vault.gateX},${vault.gateY}`)) continue;
    const [cx, cy] = cellCenter(geo, vault.x, vault.y);
    const s = geo.size;
    ctx.save();
    ctx.globalAlpha = Math.max(visibility, 0.55);
    // Bonus shard glows inside an unopened vault: the prize is the lure.
    if (!opened) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#ffd94d';
      ctx.shadowColor = '#ffd94d';
      ctx.shadowBlur = 14;
      const bs = s * 0.15;
      ctx.fillRect(-bs, -bs, bs * 2, bs * 2);
      ctx.restore();
    }
    // Brass gate bars on the chamber mouth, between gate cell and vault cell.
    const [gx, gy] = cellCenter(geo, vault.gateX, vault.gateY);
    const midX = (cx + gx) / 2;
    const midY = (cy + gy) / 2;
    const vertical = vault.gateX !== vault.x;
    ctx.strokeStyle = opened ? 'rgba(255,217,77,0.35)' : '#ffb347';
    ctx.lineWidth = 3;
    ctx.shadowColor = '#ffb347';
    ctx.shadowBlur = opened ? 0 : 8;
    ctx.beginPath();
    for (const off of [-0.22, 0, 0.22]) {
      if (vertical) {
        ctx.moveTo(midX + off * s, midY - s * 0.4);
        ctx.lineTo(midX + off * s, midY + s * 0.4);
      } else {
        ctx.moveTo(midX - s * 0.4, midY + off * s);
        ctx.lineTo(midX + s * 0.4, midY + off * s);
      }
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = opened ? '#9db8e8' : '#ffd94d';
    ctx.font = `bold ${Math.max(9, s * 0.3)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(opened ? 'VAULT ✓' : 'VAULT', cx, cy - s * 0.44);
    ctx.restore();
  }
  // The brass key: one per level, opens every vault gate.
  if (view.entities.key && !view.hasKey && !view.keyTaken) {
    const [kx, ky] = view.entities.key;
    const visibility = cellVisibility(view, kx, ky);
    if (visibility >= 0.3 || view.visited.has(`${kx},${ky}`)) {
      const [cx, cy] = cellCenter(geo, kx, ky);
      const s = geo.size;
      const bob = Math.sin(now / 240) * s * 0.05;
      ctx.save();
      ctx.globalAlpha = Math.max(visibility, 0.6);
      ctx.translate(cx, cy + bob);
      ctx.strokeStyle = '#ffd94d';
      ctx.lineWidth = 3;
      ctx.shadowColor = '#ffd94d';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(-s * 0.12, 0, s * 0.14, 0, 7);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(s * 0.02, 0);
      ctx.lineTo(s * 0.3, 0);
      ctx.moveTo(s * 0.22, 0);
      ctx.lineTo(s * 0.22, s * 0.12);
      ctx.moveTo(s * 0.3, 0);
      ctx.lineTo(s * 0.3, s * 0.16);
      ctx.stroke();
      ctx.fillStyle = '#ffd94d';
      ctx.font = `bold ${Math.max(9, s * 0.28)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('KEY', 0, -s * 0.34);
      ctx.restore();
    }
  }
}

// The minimap is the run's memory: explored cells fill in as you walk, shards
// and the exit appear once their ground is known, hunters show only where you
// have been — the map rewards exploring and never replaces it. Vaults, the
// key and seen traps join the map on the same terms.
export function drawMinimap(ctx, canvas, view) {
  const theme = themeOf(view);
  const mapWidth = PANEL_WIDTH - 36;
  const mapHeight = Math.round((mapWidth * view.maze.rows) / view.maze.cols);
  const mx = canvas.width - PANEL_WIDTH + 18;
  const my = 34;
  ctx.save();
  ctx.fillStyle = 'rgba(5,8,22,0.88)';
  ctx.fillRect(mx - 8, my - 26, mapWidth + 16, mapHeight + 40);
  ctx.strokeStyle = theme.panel;
  ctx.strokeRect(mx - 8, my - 26, mapWidth + 16, mapHeight + 40);
  ctx.fillStyle = theme.accent;
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`MAP · ${theme.name}`, mx, my - 12);
  const sx = mapWidth / view.maze.cols;
  const sy = mapHeight / view.maze.rows;
  ctx.fillStyle = 'rgba(120,150,220,0.16)';
  ctx.fillRect(mx, my, mapWidth, mapHeight);
  ctx.fillStyle = '#3a5fb0';
  for (const key of view.visited) {
    const [x, y] = key.split(',').map(Number);
    ctx.fillRect(mx + x * sx, my + y * sy, sx, sy);
  }
  ctx.fillStyle = '#ffb347';
  for (const vault of view.entities.vaults || []) {
    if (view.cfg.fogRadius > 0 && !view.visited.has(`${vault.x},${vault.y}`) && !view.visited.has(`${vault.gateX},${vault.gateY}`)) continue;
    ctx.fillRect(mx + vault.x * sx, my + vault.y * sy, sx, sy);
  }
  if (view.entities.key && !view.hasKey && !view.keyTaken) {
    const [kx, ky] = view.entities.key;
    if (view.cfg.fogRadius <= 0 || view.visited.has(`${kx},${ky}`)) {
      ctx.fillStyle = '#ffd94d';
      ctx.fillRect(mx + kx * sx, my + ky * sy, sx, sy);
    }
  }
  ctx.fillStyle = '#ffd94d';
  for (const key of view.shardsLeft) {
    const [x, y] = key.split(',').map(Number);
    // A shard joins the map once its ground is explored or currently in sight.
    if (view.cfg.fogRadius > 0 && !view.visited.has(key) && cellVisibility(view, x, y) < 0.7) continue;
    ctx.fillRect(mx + x * sx, my + y * sy, sx, sy);
  }
  const exitKey = `${view.entities.exit[0]},${view.entities.exit[1]}`;
  ctx.fillStyle = view.shardsLeft.size === 0 ? theme.accent : '#5a6bb0';
  if (view.cfg.fogRadius <= 0 || view.visited.has(exitKey)) {
    ctx.fillRect(mx + view.entities.exit[0] * sx, my + view.entities.exit[1] * sy, sx, sy);
  }
  ctx.fillStyle = '#ff3ec8';
  for (const hunter of [...view.chasers, ...view.patrollers]) {
    if (view.cfg.fogRadius > 0 && !view.visited.has(`${hunter.cx},${hunter.cy}`)) continue;
    ctx.fillRect(mx + hunter.x * sx, my + hunter.y * sy, Math.max(3, sx * 0.8), Math.max(3, sy * 0.8));
  }
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(mx + (view.player.x + 0.5) * sx, my + (view.player.y + 0.5) * sy, 3.4, 0, 7);
  ctx.fill();
  ctx.restore();
  return my + mapHeight + 22;
}

// The turn ledger: the run priced live — moves against the optimal route so
// far, time against par, penalties banked, and the grade this run is heading
// for. Below it, the trap legend teaches the icons the maze is using.
export function drawLedger(ctx, canvas, view, top) {
  const theme = themeOf(view);
  const L = view.ledger;
  const x = canvas.width - PANEL_WIDTH + 10;
  const w = PANEL_WIDTH - 20;
  ctx.save();
  ctx.fillStyle = 'rgba(5,8,22,0.88)';
  ctx.fillRect(x, top, w, 224);
  ctx.strokeStyle = theme.panel;
  ctx.strokeRect(x, top, w, 224);
  ctx.fillStyle = theme.accent;
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('TURN LEDGER', x + 10, top + 18);
  ctx.font = '12px sans-serif';
  ctx.fillStyle = '#a9bde8';
  const rows = [
    [`Moves`, `${L.moves} / opt ${L.optimalSoFar} so far`],
    [`Route left`, `${L.optimalRemaining} optimal steps`],
    [`Time`, `${L.seconds.toFixed(1)}s / par ${L.parSeconds}s`],
    [`Shards`, `${L.shardsGot}/${L.shardsTotal}`],
    [`Vaults`, `${L.vaultsOpened}/${L.vaultsTotal}${view.hasKey ? ' · KEY ✓' : ''}`],
    [`Penalties`, `+${L.penaltySeconds}s · traps ${L.trapHits} · hits ${L.hits}`],
    [`Projected`, `${L.projectedMoves} moves · ${L.projectedSeconds}s`],
  ];
  rows.forEach(([label, value], i) => {
    const y = top + 42 + i * 18;
    ctx.fillStyle = '#7f93c4';
    ctx.fillText(label, x + 10, y);
    ctx.fillStyle = '#eaf4ff';
    ctx.textAlign = 'right';
    ctx.fillText(value, x + w - 10, y);
    ctx.textAlign = 'left';
  });
  // Projected grade, big enough to chase.
  const gy = top + 42 + rows.length * 18 + 10;
  ctx.fillStyle = '#7f93c4';
  ctx.font = '11px sans-serif';
  ctx.fillText('PROJECTED GRADE', x + 10, gy + 14);
  ctx.fillStyle = L.projectedGrade === 'S' ? '#ffd94d' : '#eaf4ff';
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(L.projectedGrade, x + w - 10, gy + 26);
  ctx.textAlign = 'left';
  ctx.font = '11.5px sans-serif';
  ctx.fillStyle = '#a9bde8';
  ctx.fillText(`score → ${L.projectedTotal.toLocaleString()}`, x + 10, gy + 34);

  const ly = top + 234;
  ctx.fillStyle = 'rgba(5,8,22,0.88)';
  ctx.fillRect(x, ly, w, 108);
  ctx.strokeStyle = theme.panel;
  ctx.strokeRect(x, ly, w, 108);
  ctx.fillStyle = theme.accent;
  ctx.font = 'bold 11px sans-serif';
  ctx.fillText('LEGEND', x + 10, ly + 18);
  ctx.font = '11.5px sans-serif';
  const legend = [
    ['#ff5c5c', '▲▲ spikes — +3s, knocked back'],
    ['#5cc878', '◎ mire — slow steps'],
    ['#ffb347', '🔔 alarm — hunter speeds up'],
    ['#ffd94d', '◆ vault — brass key opens, +400'],
  ];
  legend.forEach(([color, text], i) => {
    ctx.fillStyle = color;
    ctx.fillText(text, x + 10, ly + 40 + i * 17);
  });
  ctx.restore();
}

export function drawScene(ctx, canvas, view, now) {
  const geo = cellGeometry(canvas, view.maze);
  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (view.shake > 0) {
    ctx.translate((Math.random() - 0.5) * view.shake, (Math.random() - 0.5) * view.shake);
  }
  drawFloor(ctx, canvas, view, geo);
  drawBreadcrumbs(ctx, view, geo);
  drawTraps(ctx, view, geo, now);
  drawBoostPads(ctx, view, geo, now);
  drawPortal(ctx, view, geo, now);
  drawShards(ctx, view, geo, now);
  drawVaultsAndKey(ctx, view, geo, now);
  drawWalls(ctx, view, geo);
  drawHintTrail(ctx, view, geo, now);
  drawParticles(ctx, view, geo);
  for (const hunter of view.chasers) {
    if (cellVisibility(view, hunter.cx, hunter.cy) > 0.2) drawHunter(ctx, geo, hunter, now, false);
  }
  for (const hunter of view.patrollers) {
    if (cellVisibility(view, hunter.cx, hunter.cy) > 0.2) drawHunter(ctx, geo, hunter, now, true);
  }
  drawLanternFog(ctx, canvas, view, geo);
  drawPlayer(ctx, view, geo, now);
  drawFloaters(ctx, view, geo, now);
  drawDangerVignette(ctx, canvas, view, now);
  const ledgerTop = drawMinimap(ctx, canvas, view);
  if (view.ledger) drawLedger(ctx, canvas, view, ledgerTop);
  ctx.restore();
  return geo;
}
