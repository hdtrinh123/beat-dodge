// Beat Dodge — prototype
// Grid-snap movement on 5x5. Bullets are physics objects; you weave between cells.
// 10 levels of escalating difficulty, debug panel for jumping around.

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = canvas.width;
const H = canvas.height;
const CX = W / 2;
const CY = H / 2;

// ---------- levels ----------
const LEVELS = [
  { name: 'Stretch',     bpm: 80,  spawnInterval: 4,   leadBeats: 5, bulletSpeed: [160, 180], burstCount: [4, 6],   weights: { burst: 0.4,  aimed: 0.6 },                                                  multiChance: 0,    durationBeats: 32 },
  { name: 'Step Up',     bpm: 85,  spawnInterval: 3,   leadBeats: 5, bulletSpeed: [180, 210], burstCount: [5, 7],   weights: { burst: 0.4,  aimed: 0.4,  wall: 0.2 },                                     multiChance: 0,    durationBeats: 40 },
  { name: 'Crossfire',   bpm: 90,  spawnInterval: 3,   leadBeats: 4, bulletSpeed: [200, 230], burstCount: [6, 8],   weights: { burst: 0.35, aimed: 0.3,  wall: 0.2,  spread: 0.15 },                      multiChance: 0.05, durationBeats: 48 },
  { name: 'Quickstep',   bpm: 95,  spawnInterval: 2,   leadBeats: 4, bulletSpeed: [220, 250], burstCount: [7, 9],   weights: { burst: 0.3,  aimed: 0.25, wall: 0.2,  spread: 0.15, stream: 0.1 },         multiChance: 0.10, durationBeats: 48 },
  { name: 'Crowded',     bpm: 100, spawnInterval: 2,   leadBeats: 4, bulletSpeed: [240, 270], burstCount: [8, 11],  weights: { burst: 0.3,  aimed: 0.2,  wall: 0.2,  spread: 0.15, stream: 0.15 },        multiChance: 0.20, durationBeats: 56 },
  { name: 'Tempo Up',    bpm: 105, spawnInterval: 2,   leadBeats: 4, bulletSpeed: [250, 280], burstCount: [9, 12],  weights: { burst: 0.3,  aimed: 0.2,  wall: 0.2,  spread: 0.15, stream: 0.15 },        multiChance: 0.25, durationBeats: 56 },
  { name: 'Squeeze',     bpm: 110, spawnInterval: 1.5, leadBeats: 3, bulletSpeed: [260, 290], burstCount: [10, 13], weights: { burst: 0.3,  aimed: 0.15, wall: 0.2,  spread: 0.15, stream: 0.2 },         multiChance: 0.30, durationBeats: 56 },
  { name: 'Storm',       bpm: 115, spawnInterval: 1.5, leadBeats: 3, bulletSpeed: [280, 310], burstCount: [11, 14], weights: { burst: 0.3,  aimed: 0.15, wall: 0.2,  spread: 0.15, stream: 0.2 },         multiChance: 0.35, durationBeats: 64 },
  { name: 'Maelstrom',   bpm: 120, spawnInterval: 1,   leadBeats: 3, bulletSpeed: [290, 320], burstCount: [12, 15], weights: { burst: 0.3,  aimed: 0.1,  wall: 0.2,  spread: 0.2,  stream: 0.2 },         multiChance: 0.40, durationBeats: 64 },
  { name: 'Bullet Hell', bpm: 130, spawnInterval: 1,   leadBeats: 3, bulletSpeed: [310, 350], burstCount: [14, 18], weights: { burst: 0.3,  aimed: 0.1,  wall: 0.2,  spread: 0.2,  stream: 0.2 },         multiChance: 0.55, durationBeats: 80 },
];

const COUNT_IN_BEATS = 8;
const GRID_RADIUS = 2;
const STEP = 56;

let currentLevelIndex = 0;
let levelStartBeat = COUNT_IN_BEATS;
let levelComplete = false;
function L() { return LEVELS[currentLevelIndex]; }

// ---------- audio / beat clock ----------
let audioCtx = null;
let startTime = 0;
let nextClickBeat = 0;
let muted = false;

function spb() { return 60 / L().bpm; }
function nowBeat() {
  if (!audioCtx) return 0;
  return (audioCtx.currentTime - startTime) / spb();
}
function beatToTime(b) { return startTime + b * spb(); }

function playClick(when, accent) {
  if (muted) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'square';
  osc.frequency.value = accent ? 1100 : 700;
  gain.gain.setValueAtTime(0, when);
  gain.gain.linearRampToValueAtTime(accent ? 0.16 : 0.07, when + 0.003);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.07);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(when);
  osc.stop(when + 0.1);
}

function playSfx(success) {
  if (muted) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  const t = audioCtx.currentTime;
  osc.type = success ? 'triangle' : 'sawtooth';
  osc.frequency.setValueAtTime(success ? 880 : 180, t);
  if (success) osc.frequency.exponentialRampToValueAtTime(1760, t + 0.15);
  gain.gain.setValueAtTime(0.22, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(t);
  osc.stop(t + 0.2);
}

function scheduleClicksAhead() {
  const horizon = nowBeat() + 1;
  while (nextClickBeat < horizon) {
    playClick(beatToTime(nextClickBeat), nextClickBeat % 4 === 0);
    nextClickBeat += 1;
  }
}

// ---------- player ----------
const player = {
  gx: 0, gy: 0,
  vx: CX, vy: CY,
  r: 9,
  hitR: 5,
  hp: 100,
  maxHp: 100,
  flashUntil: 0,
};
let invulnUntil = 0;

function gridToWorld(gx, gy) {
  return { x: CX + gx * STEP, y: CY + gy * STEP };
}

function snapStep(dx, dy) {
  player.gx = Math.max(-GRID_RADIUS, Math.min(GRID_RADIUS, player.gx + dx));
  player.gy = Math.max(-GRID_RADIUS, Math.min(GRID_RADIUS, player.gy + dy));
}

// ---------- input ----------
window.addEventListener('keydown', e => {
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  let dx = 0, dy = 0;
  if (k === 'arrowleft'  || k === 'a') dx = -1;
  else if (k === 'arrowright' || k === 'd') dx = 1;
  else if (k === 'arrowup'    || k === 'w') dy = -1;
  else if (k === 'arrowdown'  || k === 's') dy = 1;
  if (dx || dy) {
    snapStep(dx, dy);
    e.preventDefault();
    return;
  }
  if (k === '\\') {
    toggleDebug();
    e.preventDefault();
  }
  if (k === 'p') {
    togglePause();
    dbg.pause.checked = paused;
    e.preventDefault();
  }
});

// ---------- attacks ----------
const attacks = [];
let nextSpawnBeat = COUNT_IN_BEATS;

function pickEdgePoint(distFromCenter = 230) {
  const angle = Math.random() * Math.PI * 2;
  return {
    x: CX + Math.cos(angle) * distFromCenter,
    y: CY + Math.sin(angle) * distFromCenter,
  };
}

function rangePick(r) { return r[0] + Math.random() * (r[1] - r[0]); }
function rangePickInt(r) { return r[0] + Math.floor(Math.random() * (r[1] - r[0] + 1)); }

function scheduleBurst(fireBeat) {
  const lvl = L();
  const origin = pickEdgePoint(220 + Math.random() * 60);
  attacks.push({
    type: 'burst',
    spawnBeat: fireBeat - lvl.leadBeats,
    fireBeat,
    state: 'pending',
    ox: origin.x, oy: origin.y,
    count: rangePickInt(lvl.burstCount),
    angleOffset: Math.random() * Math.PI * 2,
    speed: rangePick(lvl.bulletSpeed),
  });
}

function scheduleAimed(fireBeat) {
  const lvl = L();
  const origin = pickEdgePoint(260);
  attacks.push({
    type: 'aimed',
    spawnBeat: fireBeat - lvl.leadBeats,
    fireBeat,
    state: 'pending',
    ox: origin.x, oy: origin.y,
    tx: 0, ty: 0,
    speed: rangePick(lvl.bulletSpeed) * 1.25,
  });
}

function scheduleSpread(fireBeat) {
  const lvl = L();
  const origin = pickEdgePoint(260);
  attacks.push({
    type: 'spread',
    spawnBeat: fireBeat - lvl.leadBeats,
    fireBeat,
    state: 'pending',
    ox: origin.x, oy: origin.y,
    tx: 0, ty: 0,
    speed: rangePick(lvl.bulletSpeed) * 1.1,
    count: 3,
    spreadAngle: 0.30,
  });
}

function scheduleWall(fireBeat) {
  const lvl = L();
  const dir = Math.floor(Math.random() * 4); // 0=down, 1=up, 2=right, 3=left
  const numGaps = Math.random() < 0.55 ? 1 : 2;
  const gaps = new Set();
  while (gaps.size < numGaps) {
    gaps.add(Math.floor(Math.random() * 5) - 2);
  }
  attacks.push({
    type: 'wall',
    spawnBeat: fireBeat - lvl.leadBeats,
    fireBeat,
    state: 'pending',
    dir,
    gaps,
    speed: rangePick(lvl.bulletSpeed) * 0.95,
  });
}

function scheduleStream(fireBeat) {
  const lvl = L();
  const dir = Math.floor(Math.random() * 4);
  const lineIdx = Math.floor(Math.random() * 5) - 2;
  const offScreen = 280;
  let ox, oy, dx, dy;
  if (dir === 0)      { ox = CX - offScreen;     oy = CY + lineIdx * STEP; dx = 1;  dy = 0; }
  else if (dir === 1) { ox = CX + offScreen;     oy = CY + lineIdx * STEP; dx = -1; dy = 0; }
  else if (dir === 2) { ox = CX + lineIdx * STEP; oy = CY - offScreen;     dx = 0;  dy = 1; }
  else                { ox = CX + lineIdx * STEP; oy = CY + offScreen;     dx = 0;  dy = -1; }
  attacks.push({
    type: 'stream',
    spawnBeat: fireBeat - lvl.leadBeats,
    fireBeat,
    state: 'pending',
    ox, oy, dx, dy,
    lineIdx,
    count: 5,
    speed: rangePick(lvl.bulletSpeed) * 1.05,
  });
}

function spawnAttack(fireBeat) {
  const lvl = L();
  const r = Math.random();
  let cumul = 0;
  for (const [type, weight] of Object.entries(lvl.weights)) {
    cumul += weight;
    if (r < cumul) {
      if (type === 'aimed')       scheduleAimed(fireBeat);
      else if (type === 'spread') scheduleSpread(fireBeat);
      else if (type === 'wall')   scheduleWall(fireBeat);
      else if (type === 'stream') scheduleStream(fireBeat);
      else                        scheduleBurst(fireBeat);
      return;
    }
  }
  scheduleBurst(fireBeat);
}

function scheduleAhead() {
  const lvl = L();
  const horizon = nowBeat() + lvl.leadBeats + 2;
  const levelEndBeat = levelStartBeat + lvl.durationBeats;
  while (nextSpawnBeat < horizon && nextSpawnBeat < levelEndBeat) {
    spawnAttack(nextSpawnBeat);
    if (Math.random() < lvl.multiChance) {
      spawnAttack(nextSpawnBeat);
    }
    nextSpawnBeat += lvl.spawnInterval;
  }
}

// ---------- live bullets ----------
const liveBullets = [];

function fireBurst(a) {
  for (let i = 0; i < a.count; i++) {
    const angle = a.angleOffset + (i / a.count) * Math.PI * 2;
    liveBullets.push({
      x: a.ox, y: a.oy,
      vx: Math.cos(angle) * a.speed,
      vy: Math.sin(angle) * a.speed,
      r: 5,
    });
  }
}

function fireAimed(a) {
  const dx = a.tx - a.ox;
  const dy = a.ty - a.oy;
  const len = Math.hypot(dx, dy) || 1;
  liveBullets.push({
    x: a.ox, y: a.oy,
    vx: (dx / len) * a.speed,
    vy: (dy / len) * a.speed,
    r: 6,
  });
}

function fireSpread(a) {
  const dx = a.tx - a.ox;
  const dy = a.ty - a.oy;
  const baseAngle = Math.atan2(dy, dx);
  for (let i = 0; i < a.count; i++) {
    const t = a.count === 1 ? 0 : (i / (a.count - 1)) * 2 - 1;
    const angle = baseAngle + t * a.spreadAngle;
    liveBullets.push({
      x: a.ox, y: a.oy,
      vx: Math.cos(angle) * a.speed,
      vy: Math.sin(angle) * a.speed,
      r: 5,
    });
  }
}

function fireWall(a) {
  const offScreen = 280;
  for (let i = -2; i <= 2; i++) {
    if (a.gaps.has(i)) continue;
    let bx, by, bvx, bvy;
    if (a.dir === 0)      { bx = CX + i * STEP; by = CY - offScreen; bvx = 0;        bvy = a.speed; }
    else if (a.dir === 1) { bx = CX + i * STEP; by = CY + offScreen; bvx = 0;        bvy = -a.speed; }
    else if (a.dir === 2) { bx = CX - offScreen; by = CY + i * STEP; bvx = a.speed;  bvy = 0; }
    else                  { bx = CX + offScreen; by = CY + i * STEP; bvx = -a.speed; bvy = 0; }
    liveBullets.push({ x: bx, y: by, vx: bvx, vy: bvy, r: 5 });
  }
}

function fireStream(a) {
  const spacing = 38;
  for (let i = 0; i < a.count; i++) {
    liveBullets.push({
      x: a.ox - a.dx * i * spacing,
      y: a.oy - a.dy * i * spacing,
      vx: a.dx * a.speed,
      vy: a.dy * a.speed,
      r: 5,
    });
  }
}

// ---------- score ----------
let score = 0;
let combo = 0;
let bestCombo = 0;
let lastScoredBeat = 0;
const popups = [];

function pushPopup(x, y, text, color) {
  popups.push({ x, y, text, color, t0: performance.now() });
}

function applyScoreTick(beat) {
  const passed = Math.floor(beat) - Math.floor(lastScoredBeat);
  if (passed > 0 && beat >= levelStartBeat) {
    const mult = 1 + Math.floor(combo / 8);
    score += passed * 10 * mult;
    combo += passed;
    bestCombo = Math.max(bestCombo, combo);
  }
  lastScoredBeat = beat;
}

function onBulletHit() {
  if (godMode) return false;
  if (audioCtx.currentTime < invulnUntil) return false;
  player.hp -= 8;
  player.flashUntil = audioCtx.currentTime + 0.3;
  invulnUntil = audioCtx.currentTime + 0.6;
  combo = 0;
  pushPopup(player.vx, player.vy - 28, 'HIT!', '#ffaa33');
  playSfx(false);
  return true;
}

// ---------- update ----------
let lastFrame = 0;
let dead = false;
let godMode = false;
let paused = false;
let pauseStartedAt = 0;
let showHitboxes = false;

function togglePause() {
  if (!audioCtx) return;
  if (paused) {
    const dur = audioCtx.currentTime - pauseStartedAt;
    startTime += dur;
    paused = false;
  } else {
    pauseStartedAt = audioCtx.currentTime;
    paused = true;
  }
}

function update(dt) {
  if (paused) return;
  if (!audioCtx) return;
  scheduleClicksAhead();
  scheduleAhead();

  const beat = nowBeat();
  applyScoreTick(beat);

  // visual lerp toward grid position
  const tgt = gridToWorld(player.gx, player.gy);
  const k = 1 - Math.exp(-dt * 24);
  player.vx += (tgt.x - player.vx) * k;
  player.vy += (tgt.y - player.vy) * k;

  // attack lifecycle
  for (const a of attacks) {
    if (a.state === 'pending' && beat >= a.spawnBeat) {
      if (a.type === 'aimed' || a.type === 'spread') {
        a.tx = player.vx;
        a.ty = player.vy;
      }
      a.state = 'live';
    }
    if (a.state === 'resolved') continue;
    if (beat >= a.fireBeat) {
      if      (a.type === 'burst')  fireBurst(a);
      else if (a.type === 'aimed')  fireAimed(a);
      else if (a.type === 'spread') fireSpread(a);
      else if (a.type === 'wall')   fireWall(a);
      else if (a.type === 'stream') fireStream(a);
      a.state = 'resolved';
      a.deathTime = audioCtx.currentTime;
    }
  }

  // physics + collision
  for (const b of liveBullets) {
    b.x += b.vx * dt;
    b.y += b.vy * dt;
  }
  for (const b of liveBullets) {
    if (b.dead) continue;
    const dx = b.x - player.vx;
    const dy = b.y - player.vy;
    const sumR = b.r + player.hitR;
    if (dx * dx + dy * dy < sumR * sumR) {
      if (onBulletHit()) b.dead = true;
    }
  }
  for (let i = liveBullets.length - 1; i >= 0; i--) {
    const b = liveBullets[i];
    if (b.dead) { liveBullets.splice(i, 1); continue; }
    if (b.x < -40 || b.x > W + 40 || b.y < -40 || b.y > H + 40) {
      liveBullets.splice(i, 1);
    }
  }

  for (let i = attacks.length - 1; i >= 0; i--) {
    const a = attacks[i];
    if (a.state === 'resolved' && audioCtx.currentTime - a.deathTime > 0.5) {
      attacks.splice(i, 1);
    }
  }
  const nowMs = performance.now();
  for (let i = popups.length - 1; i >= 0; i--) {
    if (nowMs - popups[i].t0 > 700) popups.splice(i, 1);
  }

  // death
  if (player.hp <= 0 && !dead) {
    dead = true;
    setTimeout(() => showDeath(), 600);
  }

  // level complete
  const lvl = L();
  const levelEndBeat = levelStartBeat + lvl.durationBeats;
  if (!dead && !levelComplete && beat > levelEndBeat &&
      attacks.length === 0 && liveBullets.length === 0) {
    levelComplete = true;
    setTimeout(() => showComplete(), 700);
  }
}

// ---------- render ----------
function render() {
  const beat = audioCtx ? nowBeat() : 0;
  const beatPhase = beat - Math.floor(beat);
  const pulse = Math.max(0, 1 - beatPhase * 4);

  ctx.fillStyle = `rgb(${10 + pulse * 8}, ${10 + pulse * 8}, ${18 + pulse * 12})`;
  ctx.fillRect(0, 0, W, H);

  // grid dots
  for (let gx = -GRID_RADIUS; gx <= GRID_RADIUS; gx++) {
    for (let gy = -GRID_RADIUS; gy <= GRID_RADIUS; gy++) {
      const w = gridToWorld(gx, gy);
      ctx.fillStyle = '#1c1c2e';
      ctx.beginPath();
      ctx.arc(w.x, w.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // beat ring
  const beatRingR = 18 + (1 - beatPhase) * 12;
  ctx.strokeStyle = `rgba(255,255,255,${0.04 + pulse * 0.12})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(CX, CY, beatRingR, 0, Math.PI * 2);
  ctx.stroke();

  // attack telegraphs
  for (const a of attacks) {
    if (a.state !== 'live') continue;
    const intensity = Math.max(0, 1 - (a.fireBeat - beat) / L().leadBeats);
    if      (a.type === 'burst')  drawBurstTelegraph(a, intensity);
    else if (a.type === 'aimed')  drawAimedTelegraph(a, intensity);
    else if (a.type === 'spread') drawSpreadTelegraph(a, intensity);
    else if (a.type === 'wall')   drawWallTelegraph(a, intensity);
    else if (a.type === 'stream') drawStreamTelegraph(a, intensity);
  }

  // resolved attack origin flashes
  for (const a of attacks) {
    if (a.state !== 'resolved') continue;
    const age = audioCtx.currentTime - a.deathTime;
    const t = Math.min(1, age / 0.35);
    const r = 16 * (1 + t * 2);
    ctx.strokeStyle = `rgba(90, 200, 255, ${(1 - t) * 0.7})`;
    ctx.lineWidth = 2 * (1 - t);
    ctx.beginPath();
    ctx.arc(a.ox, a.oy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // live bullets
  for (const b of liveBullets) {
    ctx.fillStyle = '#5ac8ff';
    ctx.shadowColor = '#5ac8ff';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fill();
    if (showHitboxes) {
      ctx.strokeStyle = '#ff0';
      ctx.lineWidth = 1;
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.shadowBlur = 0;

  // player
  const damaged = audioCtx && audioCtx.currentTime < player.flashUntil;
  const inv = audioCtx && audioCtx.currentTime < invulnUntil;
  const blink = inv && Math.floor(audioCtx.currentTime * 18) % 2 === 0;
  if (!blink) {
    ctx.fillStyle = damaged ? '#ffdd55' : (godMode ? '#aaffaa' : '#dff');
    ctx.beginPath();
    ctx.arc(player.vx, player.vy, player.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(player.vx, player.vy, 2, 0, Math.PI * 2);
    ctx.fill();
    if (showHitboxes) {
      ctx.strokeStyle = '#ff0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(player.vx, player.vy, player.hitR, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // popups
  const nowMs = performance.now();
  for (const p of popups) {
    const age = (nowMs - p.t0) / 700;
    ctx.globalAlpha = 1 - age;
    ctx.fillStyle = p.color;
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(p.text, p.x, p.y - age * 28);
    ctx.globalAlpha = 1;
  }

  // HUD: hp + score
  ctx.fillStyle = '#222';
  ctx.fillRect(20, 20, 220, 14);
  ctx.fillStyle = player.hp > 30 ? '#5cd072' : '#ff5a78';
  ctx.fillRect(20, 20, 220 * Math.max(0, player.hp) / player.maxHp, 14);
  ctx.strokeStyle = '#444';
  ctx.strokeRect(20, 20, 220, 14);
  ctx.fillStyle = '#eee';
  ctx.font = '14px monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`SCORE  ${score}`, 20, 56);
  ctx.fillText(`COMBO  ${combo}  (best ${bestCombo})`, 20, 74);

  // level info top-right area (avoid debug panel collision by drawing inside canvas)
  ctx.textAlign = 'right';
  ctx.fillStyle = '#aaa';
  ctx.fillText(`LV ${currentLevelIndex + 1}: ${L().name}`, W - 20, 36);
  if (audioCtx) {
    const lvl = L();
    const progress = Math.max(0, Math.min(1,
      (nowBeat() - levelStartBeat) / lvl.durationBeats));
    ctx.fillStyle = '#222';
    ctx.fillRect(W - 200, 46, 180, 6);
    ctx.fillStyle = '#5ac8ff';
    ctx.fillRect(W - 200, 46, 180 * progress, 6);
  }

  // count-in
  if (audioCtx && beat < COUNT_IN_BEATS) {
    const remain = Math.ceil(COUNT_IN_BEATS - beat);
    ctx.fillStyle = `rgba(255,255,255,${0.3 + pulse * 0.5})`;
    ctx.font = 'bold 96px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(remain, CX, CY - 140);
    ctx.font = '16px sans-serif';
    ctx.fillText('get ready', CX, CY - 230);
  }

  // pause overlay
  if (paused) {
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 48px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('PAUSED', CX, CY);
  }
}

function drawBurstTelegraph(a, intensity) {
  ctx.strokeStyle = `rgba(90, 200, 255, ${0.08 + intensity * 0.32})`;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 6]);
  for (let i = 0; i < a.count; i++) {
    const ang = a.angleOffset + (i / a.count) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(a.ox, a.oy);
    ctx.lineTo(a.ox + Math.cos(ang) * 700, a.oy + Math.sin(ang) * 700);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  const r = 6 + intensity * 6;
  ctx.fillStyle = `rgba(90, 200, 255, ${0.4 + intensity * 0.5})`;
  ctx.shadowColor = '#5ac8ff';
  ctx.shadowBlur = 8 + intensity * 16;
  ctx.beginPath();
  ctx.arc(a.ox, a.oy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  const ringR = 30 - intensity * 22;
  ctx.strokeStyle = `rgba(90, 200, 255, ${0.3 + intensity * 0.5})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(a.ox, a.oy, ringR, 0, Math.PI * 2);
  ctx.stroke();
}

function drawAimedTelegraph(a, intensity) {
  const dx = a.tx - a.ox;
  const dy = a.ty - a.oy;
  const len = Math.hypot(dx, dy) || 1;
  const ex = a.ox + (dx / len) * 700;
  const ey = a.oy + (dy / len) * 700;
  ctx.strokeStyle = `rgba(255, 200, 100, ${0.15 + intensity * 0.55})`;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(a.ox, a.oy);
  ctx.lineTo(ex, ey);
  ctx.stroke();
  ctx.setLineDash([]);

  const r = 6 + intensity * 6;
  ctx.fillStyle = `rgba(255, 200, 100, ${0.4 + intensity * 0.5})`;
  ctx.shadowColor = '#ffc864';
  ctx.shadowBlur = 8 + intensity * 12;
  ctx.beginPath();
  ctx.arc(a.ox, a.oy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
}

function drawSpreadTelegraph(a, intensity) {
  const dx = a.tx - a.ox;
  const dy = a.ty - a.oy;
  const baseAngle = Math.atan2(dy, dx);
  ctx.strokeStyle = `rgba(255, 159, 90, ${0.15 + intensity * 0.5})`;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 6]);
  for (let i = 0; i < a.count; i++) {
    const t = a.count === 1 ? 0 : (i / (a.count - 1)) * 2 - 1;
    const angle = baseAngle + t * a.spreadAngle;
    ctx.beginPath();
    ctx.moveTo(a.ox, a.oy);
    ctx.lineTo(a.ox + Math.cos(angle) * 700, a.oy + Math.sin(angle) * 700);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  const r = 6 + intensity * 6;
  ctx.fillStyle = `rgba(255, 159, 90, ${0.4 + intensity * 0.5})`;
  ctx.shadowColor = '#ff9f5a';
  ctx.shadowBlur = 8 + intensity * 12;
  ctx.beginPath();
  ctx.arc(a.ox, a.oy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
}

function drawWallTelegraph(a, intensity) {
  const offScreen = 280;
  for (let i = -2; i <= 2; i++) {
    let mx, my, dx, dy;
    if (a.dir === 0)      { mx = CX + i * STEP; my = CY - offScreen; dx = 0;  dy = 1; }
    else if (a.dir === 1) { mx = CX + i * STEP; my = CY + offScreen; dx = 0;  dy = -1; }
    else if (a.dir === 2) { mx = CX - offScreen; my = CY + i * STEP; dx = 1;  dy = 0; }
    else                  { mx = CX + offScreen; my = CY + i * STEP; dx = -1; dy = 0; }

    if (a.gaps.has(i)) {
      // gap — hollow ring
      ctx.strokeStyle = `rgba(184, 100, 255, ${0.15 + intensity * 0.3})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(mx, my, 7, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      // dashed path
      ctx.strokeStyle = `rgba(184, 100, 255, ${0.1 + intensity * 0.45})`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(mx + dx * 700, my + dy * 700);
      ctx.stroke();
      ctx.setLineDash([]);

      const r = 4 + intensity * 3;
      ctx.fillStyle = `rgba(184, 100, 255, ${0.5 + intensity * 0.4})`;
      ctx.shadowColor = '#b864ff';
      ctx.shadowBlur = 6 + intensity * 12;
      ctx.beginPath();
      ctx.arc(mx, my, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }
}

function drawStreamTelegraph(a, intensity) {
  ctx.strokeStyle = `rgba(255, 90, 200, ${0.15 + intensity * 0.55})`;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(a.ox, a.oy);
  ctx.lineTo(a.ox + a.dx * 700, a.oy + a.dy * 700);
  ctx.stroke();
  ctx.setLineDash([]);

  const r = 6 + intensity * 6;
  ctx.fillStyle = `rgba(255, 90, 200, ${0.4 + intensity * 0.5})`;
  ctx.shadowColor = '#ff5ac8';
  ctx.shadowBlur = 8 + intensity * 12;
  ctx.beginPath();
  ctx.arc(a.ox, a.oy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
}

// ---------- main loop ----------
let fps = 60, fpsCount = 0, fpsLast = performance.now();

function frame(ts) {
  const dt = Math.min(0.05, (ts - lastFrame) / 1000);
  lastFrame = ts;

  fpsCount++;
  const now = performance.now();
  if (now - fpsLast > 500) {
    fps = fpsCount * 1000 / (now - fpsLast);
    fpsCount = 0;
    fpsLast = now;
  }

  update(dt);
  render();
  requestAnimationFrame(frame);
}

// ---------- level / overlay flow ----------
const overlay = document.getElementById('overlay');
const overlayContent = document.getElementById('overlay-content');

function showIntro() {
  overlay.style.display = 'flex';
  overlayContent.innerHTML = `
    <h1>BEAT DODGE</h1>
    <p>Tap <kbd>WASD</kbd>/<kbd>Arrows</kbd> to step. The black dot is your hitbox — keep it out of the bullets.</p>
    <p style="opacity: 0.7; font-size: 13px;">
      <span style="color:#5ac8ff;">Blue</span> burst &nbsp;·&nbsp;
      <span style="color:#ffc864;">Yellow</span> aimed &nbsp;·&nbsp;
      <span style="color:#ff9f5a;">Orange</span> 3-shot spread &nbsp;·&nbsp;
      <span style="color:#b864ff;">Purple</span> grid wall (find the gap) &nbsp;·&nbsp;
      <span style="color:#ff5ac8;">Pink</span> stream
    </p>
    <div class="level-grid">
      ${LEVELS.map((l, i) =>
        `<button class="lvl" data-level="${i}">Lv ${i+1}<small>${l.name}</small></button>`
      ).join('')}
    </div>
    <div class="hint">Press <kbd>\\</kbd> for the debug panel</div>
  `;
  bindLevelButtons();
}

function showDeath() {
  overlay.style.display = 'flex';
  overlayContent.innerHTML = `
    <h1>YOU DIED</h1>
    <p>Level ${currentLevelIndex+1}: <b>${L().name}</b></p>
    <p>Score: <b>${score}</b> &nbsp;·&nbsp; Best combo: <b>${bestCombo}</b></p>
    <div>
      <button class="big" data-action="retry">Retry</button>
      <button class="big" data-action="menu">Levels</button>
    </div>
  `;
  bindActionButtons();
}

function showComplete() {
  const isLast = currentLevelIndex === LEVELS.length - 1;
  overlay.style.display = 'flex';
  overlayContent.innerHTML = `
    <h1>${isLast ? 'GAME COMPLETE' : 'LEVEL CLEAR'}</h1>
    <p>Level ${currentLevelIndex+1}: <b>${L().name}</b></p>
    <p>Score: <b>${score}</b> &nbsp;·&nbsp; Best combo: <b>${bestCombo}</b></p>
    <div>
      ${!isLast ? `<button class="big" data-action="next">Next Level</button>` : ''}
      <button class="big" data-action="retry">Retry</button>
      <button class="big" data-action="menu">Levels</button>
    </div>
  `;
  bindActionButtons();
}

function bindLevelButtons() {
  overlayContent.querySelectorAll('.lvl').forEach(b => {
    b.onclick = () => startLevel(+b.dataset.level);
  });
}
function bindActionButtons() {
  overlayContent.querySelectorAll('[data-action]').forEach(b => {
    b.onclick = () => {
      const action = b.dataset.action;
      if (action === 'retry') startLevel(currentLevelIndex);
      else if (action === 'next') startLevel(currentLevelIndex + 1);
      else if (action === 'menu') showIntro();
    };
  });
}

function startLevel(idx) {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  loadLevel(idx);
  overlay.style.display = 'none';
  if (!lastFrame) requestAnimationFrame(frame);
}

function loadLevel(idx) {
  currentLevelIndex = idx;
  attacks.length = 0;
  liveBullets.length = 0;
  popups.length = 0;
  player.hp = player.maxHp;
  player.gx = 0; player.gy = 0;
  player.vx = CX; player.vy = CY;
  invulnUntil = 0;
  score = 0;
  combo = 0;
  bestCombo = 0;
  dead = false;
  levelComplete = false;
  paused = false;
  dbg.pause.checked = false;

  startTime = audioCtx.currentTime + 0.2;
  nextClickBeat = 0;
  levelStartBeat = COUNT_IN_BEATS;
  nextSpawnBeat = COUNT_IN_BEATS;
  lastScoredBeat = 0;
}

// ---------- debug panel ----------
const dbg = {
  panel: document.getElementById('debug'),
  god: document.getElementById('dbg-god'),
  pause: document.getElementById('dbg-pause'),
  mute: document.getElementById('dbg-mute'),
  hitbox: document.getElementById('dbg-hitbox'),
  stats: document.getElementById('dbg-stats'),
  levels: document.getElementById('dbg-levels'),
  visible: false,
};

dbg.levels.innerHTML = LEVELS.map((l, i) =>
  `<button data-dbg-level="${i}">${i + 1}</button>`).join('');
dbg.levels.querySelectorAll('[data-dbg-level]').forEach(b => {
  b.onclick = () => startLevel(+b.dataset.dbgLevel);
});
dbg.god.onchange = e => godMode = e.target.checked;
dbg.pause.onchange = e => {
  if (e.target.checked !== paused) togglePause();
};
dbg.mute.onchange = e => muted = e.target.checked;
dbg.hitbox.onchange = e => showHitboxes = e.target.checked;

function toggleDebug() {
  dbg.visible = !dbg.visible;
  dbg.panel.style.display = dbg.visible ? 'block' : 'none';
}

setInterval(() => {
  if (!dbg.visible) return;
  dbg.stats.textContent =
    `FPS:     ${Math.round(fps)}\n` +
    `Beat:    ${audioCtx ? nowBeat().toFixed(2) : '-'}\n` +
    `Attacks: ${attacks.length}\n` +
    `Bullets: ${liveBullets.length}\n` +
    `Level:   ${currentLevelIndex + 1}/${LEVELS.length}`;
}, 250);

// ---------- boot ----------
showIntro();
