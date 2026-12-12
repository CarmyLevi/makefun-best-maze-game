// LABYRINTH // Neon Depths — all canvas drawing lives here: the maze, its
// hunters and treasures, fog of war with an explored-memory map, the minimap,
// particles and floating score text. main.js owns state and timing; this
// module only reads a view object and paints it, so a frame is a pure
// function of the run so far.

import { WALL_N, WALL_E, WALL_S, WALL_W } from './maze-core.js';

export function cellGeometry(canvas, maze) {
  const size = Math.min((canvas.width - 24) / maze.cols, (canvas.height - 24) / maze.rows);
  return {
    size,
    originX: (canvas.width - size * maze.cols) / 2,
    originY: (canvas.height - size * maze.rows) / 2,
  };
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
  const gradient = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, 60, canvas.width / 2, canvas.height / 2, Math.max(canvas.width, canvas.height) * 0.72);
  gradient.addColorStop(0, '#0b1030');
  gradient.addColorStop(1, '#05060f');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Explored floor tiles glow faintly, so progress through the maze is visible
  // at a glance even outside the fog radius.
  for (const key of view.visited) {
    const [x, y] = key.split(',').map(Number);
    const alpha = cellVisibility(view, x, y);
    ctx.fillStyle = `rgba(55,245,255,${0.05 + alpha * 0.05})`;
    ctx.fillRect(geo.originX + x * geo.size + 1, geo.originY + y * geo.size + 1, geo.size - 2, geo.size - 2);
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
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(2, geo.size * 0.09);
  // Walls draw per segment with the cell's visibility, so explored corridors
  // stay readable in memory while unseen ones fade into the dark.
  for (let y = 0; y < view.maze.rows; y++) {
    for (let x = 0; x < view.maze.cols; x++) {
      const cell = view.maze.cells[y * view.maze.cols + x];
      const alpha = cellVisibility(view, x, y);
      ctx.strokeStyle = `rgba(55,245,255,${0.12 + alpha * 0.88})`;
      ctx.shadowColor = 'rgba(55,245,255,0.5)';
      ctx.shadowBlur = alpha > 0.7 ? 6 : 0;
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
  ctx.save();
  ctx.translate(cx, cy + wobble);
  ctx.fillStyle = isPatroller ? '#ff9f43' : '#ff3ec8';
  ctx.shadowColor = isPatroller ? '#ff9f43' : '#ff3ec8';
  ctx.shadowBlur = 14;
  ctx.beginPath();
  if (isPatroller) {
    // Patrollers are diamonds: predictable, mechanical, faster.
    ctx.moveTo(0, -geo.size * 0.26);
    ctx.lineTo(geo.size * 0.24, 0);
    ctx.lineTo(0, geo.size * 0.26);
    ctx.lineTo(-geo.size * 0.24, 0);
  } else {
    // Chasers are fangs: they hunt by shortest path and never stop.
    ctx.moveTo(0, -geo.size * 0.27);
    ctx.lineTo(geo.size * 0.22, geo.size * 0.18);
    ctx.lineTo(0, geo.size * 0.07);
    ctx.lineTo(-geo.size * 0.22, geo.size * 0.18);
  }
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(-geo.size * 0.07, -geo.size * 0.04, geo.size * 0.035, 0, 7);
  ctx.arc(geo.size * 0.07, -geo.size * 0.04, geo.size * 0.035, 0, 7);
  ctx.fill();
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
  ctx.fillStyle = '#eaf6ff';
  ctx.shadowColor = '#37f5ff';
  ctx.shadowBlur = 16;
  ctx.beginPath();
  ctx.arc(0, 0, geo.size * 0.24, 0, 7);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#0b1030';
  ctx.beginPath();
  ctx.arc(view.player.dir[0] * geo.size * 0.08, view.player.dir[1] * geo.size * 0.08, geo.size * 0.09, 0, 7);
  ctx.fill();
  ctx.restore();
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

// The minimap is the run's memory: explored cells fill in as you walk, shards
// and the exit appear once their ground is known, hunters show only where you
// have been — the map rewards exploring and never replaces it.
export function drawMinimap(ctx, canvas, view) {
  const mapWidth = 118;
  const mapHeight = Math.round((mapWidth * view.maze.rows) / view.maze.cols);
  const mx = canvas.width - mapWidth - 12;
  const my = 12;
  ctx.save();
  ctx.fillStyle = 'rgba(5,8,22,0.85)';
  ctx.fillRect(mx - 5, my - 5, mapWidth + 10, mapHeight + 18);
  ctx.strokeStyle = '#2b3d7d';
  ctx.strokeRect(mx - 5, my - 5, mapWidth + 10, mapHeight + 18);
  ctx.fillStyle = '#7f93c4';
  ctx.font = '8px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('MAP', mx, my + mapHeight + 10);
  const sx = mapWidth / view.maze.cols;
  const sy = mapHeight / view.maze.rows;
  ctx.fillStyle = '#2e4a8f';
  for (const key of view.visited) {
    const [x, y] = key.split(',').map(Number);
    ctx.fillRect(mx + x * sx, my + y * sy, sx, sy);
  }
  ctx.fillStyle = '#ffd94d';
  for (const key of view.shardsLeft) {
    const [x, y] = key.split(',').map(Number);
    // A shard joins the map once its ground is explored or currently in sight.
    if (view.cfg.fogRadius > 0 && !view.visited.has(key) && cellVisibility(view, x, y) < 0.7) continue;
    ctx.fillRect(mx + x * sx, my + y * sy, sx, sy);
  }
  const exitKey = `${view.entities.exit[0]},${view.entities.exit[1]}`;
  ctx.fillStyle = view.shardsLeft.size === 0 ? '#37f5ff' : '#5a6bb0';
  if (view.cfg.fogRadius <= 0 || view.visited.has(exitKey)) {
    ctx.fillRect(mx + view.entities.exit[0] * sx, my + view.entities.exit[1] * sy, sx, sy);
  }
  ctx.fillStyle = '#ff3ec8';
  for (const hunter of [...view.chasers, ...view.patrollers]) {
    if (view.cfg.fogRadius > 0 && !view.visited.has(`${hunter.cx},${hunter.cy}`)) continue;
    ctx.fillRect(mx + hunter.x * sx, my + hunter.y * sy, Math.max(2, sx * 0.7), Math.max(2, sy * 0.7));
  }
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(mx + (view.player.x + 0.5) * sx, my + (view.player.y + 0.5) * sy, 2.6, 0, 7);
  ctx.fill();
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
  drawBoostPads(ctx, view, geo, now);
  drawPortal(ctx, view, geo, now);
  drawShards(ctx, view, geo, now);
  drawWalls(ctx, view, geo);
  drawHintTrail(ctx, view, geo, now);
  drawParticles(ctx, view, geo);
  for (const hunter of view.chasers) {
    if (cellVisibility(view, hunter.cx, hunter.cy) > 0.2) drawHunter(ctx, geo, hunter, now, false);
  }
  for (const hunter of view.patrollers) {
    if (cellVisibility(view, hunter.cx, hunter.cy) > 0.2) drawHunter(ctx, geo, hunter, now, true);
  }
  drawPlayer(ctx, view, geo, now);
  drawFloaters(ctx, view, geo, now);
  drawDangerVignette(ctx, canvas, view, now);
  if (view.state !== 'title') drawMinimap(ctx, canvas, view);
  ctx.restore();
  return geo;
}
