// quiet-otter controller v1 — BFS distance fields, focus fire, lead shots, halt-to-fire
const FP = 65536, FULL = 4096;
let rules, map, side, fields = [], objectives0 = [], spawn = null;
let memory = {}; // id -> {x,y,tick,vx,vy,kind,hpFrac}
let assign = {}; // unit id -> objective index

function dist(ax, ay, bx, by) { return Math.hypot(bx - ax, by - ay); }
function angleTo(ax, ay, bx, by) { return Math.round((Math.atan2(by - ay, bx - ax) / (2 * Math.PI)) * FULL) & (FULL - 1); }
function angDiff(a, b) { let d = (b - a) & (FULL - 1); return d > FULL / 2 ? d - FULL : d; }
function tilePassable(tx, ty) {
  if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return false;
  return (rules.terrainSpeed[map.terrain[ty * map.width + tx]] ?? 0) > 0;
}
// Dijkstra distance field (in tiles, cost = 1/speed) from a target point
function makeField(gx, gy) {
  const W = map.width, H = map.height, N = W * H;
  const d = new Float32Array(N).fill(1e9);
  let sx = Math.max(0, Math.min(W - 1, Math.floor(gx / FP))), sy = Math.max(0, Math.min(H - 1, Math.floor(gy / FP)));
  if (!tilePassable(sx, sy)) {
    outer: for (let r = 1; r < 12; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++)
      if (tilePassable(sx + dx, sy + dy)) { sx += dx; sy += dy; break outer; }
  }
  const q = new Int32Array(N); let qh = 0, qt = 0;
  const si = sy * W + sx; d[si] = 0; q[qt++] = si;
  while (qh < qt) {
    const i = q[qh++], x = i % W, y = (i / W) | 0, c = d[i] + 1;
    if (x > 0 && d[i-1] > c && tilePassable(x-1, y)) { d[i-1] = c; q[qt++] = i-1; }
    if (x < W-1 && d[i+1] > c && tilePassable(x+1, y)) { d[i+1] = c; q[qt++] = i+1; }
    if (y > 0 && d[i-W] > c && tilePassable(x, y-1)) { d[i-W] = c; q[qt++] = i-W; }
    if (y < H-1 && d[i+W] > c && tilePassable(x, y+1)) { d[i+W] = c; q[qt++] = i+W; }
  }
  return d;
}
function fieldAt(f, x, y) {
  const tx = Math.max(0, Math.min(map.width - 1, Math.floor(x / FP))), ty = Math.max(0, Math.min(map.height - 1, Math.floor(y / FP)));
  return f[ty * map.width + tx];
}
// steering order toward a goal using its distance field (gradient descent with lookahead)
function drive(order, u, spec, goalX, goalY, field, speedFrac) {
  let tx = goalX, ty = goalY;
  if (field) {
    const cx = Math.floor(u.x / FP), cy = Math.floor(u.y / FP);
    let best = fieldAt(field, u.x, u.y), bx = cx, by = cy;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const nx = cx + dx, ny = cy + dy;
      if (!tilePassable(nx, ny)) continue;
      const v = field[ny * map.width + nx] + Math.hypot(dx, dy) * 0.01;
      if (v < best) { best = v; bx = nx; by = ny; }
    }
    tx = bx * FP + FP / 2; ty = by * FP + FP / 2;
    if (dist(u.x, u.y, goalX, goalY) < FP * 2.5) { tx = goalX; ty = goalY; }
  }
  let want = angleTo(u.x, u.y, tx, ty);
  if (!field) {
    for (const off of [0, 341, -341, 683, -683, 1024, -1024]) {
      const a = (want + off) & (FULL - 1), rad = a / FULL * 2 * Math.PI;
      const px = u.x + Math.cos(rad) * FP * 2, py = u.y + Math.sin(rad) * FP * 2;
      if (tilePassable(Math.floor(px / FP), Math.floor(py / FP))) { want = a; break; }
    }
  }
  const d = angDiff(u.heading, want);
  order.steer = Math.max(-FP, Math.min(FP, Math.round((d / Math.max(1, spec.turnRate)) * FP)));
  order.throttle = Math.round(FP * (speedFrac ?? 1) * (Math.abs(d) > 900 ? 0.15 : Math.abs(d) > 450 ? 0.55 : 1));
  if (u.blocked) { order.throttle = -Math.round(FP * 0.7); order.steer = FP; }
}
const VALUE = { missile: 5, artillery: 5, mbt: 4, apc: 3, engineer: 3, scout: 2, drone: 1 };

globalThis.controller = {
  draft(h) {
    const d = h.draft; if (!d) return undefined;
    const pick = ["mbt", "mbt", "scout", "scout"];
    const cost = pick.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && pick.every(k => d.roster.includes(k)) ? pick : undefined;
  },
  hello(h) {
    rules = h.rules; map = h.map; side = h.side; memory = {}; assign = {};
    objectives0 = h.objectives || [];
    fields = objectives0.map(o => makeField(o.x, o.y));
    const sp = map.spawns && map.spawns[side];
    spawn = sp ? [sp[0] * FP + FP / 2, sp[1] * FP + FP / 2] : null;
  },
  tick(o) {
    // update contact memory with velocity
    const seen = new Set();
    for (const c of o.contacts) {
      seen.add(c.id);
      const m = memory[c.id];
      if (m && o.tick > m.tick) {
        const dt = o.tick - m.tick;
        m.vx = (c.x - m.x) / dt; m.vy = (c.y - m.y) / dt;
      }
      memory[c.id] = { x: c.x, y: c.y, tick: o.tick, vx: m ? m.vx || 0 : 0, vy: m ? m.vy || 0 : 0, kind: c.kind, hpFrac: c.hpFrac };
    }
    const alive = o.units.filter(u => u.alive);
    const objs = o.objectives || objectives0;
    // assign units to objectives: scouts to flanks first, mbts to heaviest reachable
    if (o.tick % 20 === 0 || !Object.keys(assign).length) {
      const cx = alive.reduce((a,u)=>a+u.x,0)/alive.length, cy = alive.reduce((a,u)=>a+u.y,0)/alive.length;
      let primary = 0, ps = -1e18;
      objs.forEach((ob,i)=>{ const fd = fields[i]?fieldAt(fields[i],cx,cy):dist(cx,cy,ob.x,ob.y)/FP;
        let sc = ob.weight*26 - fd*1.2 + (ob.owner!==null&&ob.owner!==side?12:0) + (ob.owner===side&&ob.state==="held"?-30:0);
        if (sc>ps){ps=sc;primary=i;} });
      let scoutN = 0;
      for (const u of alive) {
        assign[u.id] = primary;
        if (u.kind === "scout" && scoutN++ === 0 && objs.length > 1 && o.tick < 900) {
          // first scout grabs the best other point early
          let bi=-1,bs=-1e18;
          objs.forEach((ob,i)=>{ if(i===primary) return; const fd=fields[i]?fieldAt(fields[i],u.x,u.y):99;
            const sc=ob.weight*26-fd*1.4; if(sc>bs){bs=sc;bi=i;} });
          if (bi>=0 && objs[bi].weight>=1) assign[u.id]=bi;
        }
      }
    }

    const units = [];
    for (const u of alive) {
      const spec = rules.units[u.kind];
      const order = { id: u.id };
      const gun = spec.gun || {};
      // pick focus target: visible to me, in/near range, high value, low hp
      let target = null, tScore = -1e18, tDist = Infinity;
      for (const c of o.contacts) {
        if (c.kind === "drone" && gun.antiAir === false) continue;
        const d = dist(u.x, u.y, c.x, c.y);
        const inRange = d <= (gun.maxRange || 0) * 1.05;
        const s = (VALUE[c.kind] || 2) * 10 + (1 - c.hpFrac / FP) * 46 - d / FP * 0.35 + (inRange ? 30 : 0) + ((c.seenBy || []).includes(u.id) ? 12 : 0);
        if (s > tScore) { tScore = s; target = c; tDist = d; }
      }
      const oi = assign[u.id];
      const ob = oi >= 0 ? objs[oi] : null;
      const onPoint = ob && dist(u.x, u.y, ob.x, ob.y) <= (ob.radius || FP * 3);
      // artillery dodge
      let dodge = null;
      for (const inc of o.incoming || []) if (dist(u.x, u.y, inc.x, inc.y) < FP * 4.5) dodge = inc;

      const engageRange = (gun.maxRange || FP * 18) * (u.kind === "scout" ? 0.82 : 0.88);
      const canShoot = target && tDist <= (gun.maxRange || 0) && tDist >= (gun.minRange || 0);
      let goal = null, goalField = null, speed = 1;
      if (dodge) {
        const a = angleTo(dodge.x, dodge.y, u.x, u.y) + 1024;
        goal = [u.x + Math.cos(a / FULL * 2 * Math.PI) * FP * 6, u.y + Math.sin(a / FULL * 2 * Math.PI) * FP * 6];
      } else if (target && tDist < engageRange && u.kind === "scout" && target.kind === "mbt" && tDist < FP * 13) {
        // kite away from mbt while keeping gun range
        const a = angleTo(target.x, target.y, u.x, u.y);
        goal = [u.x + Math.cos(a / FULL * 2 * Math.PI) * FP * 5, u.y + Math.sin(a / FULL * 2 * Math.PI) * FP * 5];
      } else if (canShoot && u.reload === 0 && tDist < FP * (u.kind === "scout" ? 16 : 23)) {
        goal = null; // halt and fire accurately
      } else if (target && tDist > FP * (u.kind === "scout" ? 13 : 15) && tDist < FP * 34 && u.kind !== "scout") {
        goal = [target.x, target.y]; // close the distance as a group
      } else if (ob && !onPoint) {
        goal = [ob.x, ob.y]; goalField = fields[oi];
      } else if (target && tDist > engageRange) {
        goal = [target.x, target.y];
      }
      if (goal && o.canMove) drive(order, u, spec, goal[0], goal[1], goalField, speed);
      else if (target) { // face enemy with hull for front armor when stationary-ish
        const want = angleTo(u.x, u.y, target.x, target.y);
        const d = angDiff(u.heading, want);
        if (Math.abs(d) > 200) order.steer = Math.max(-FP, Math.min(FP, Math.round((d / Math.max(1, spec.turnRate)) * FP)));
        order.throttle = 0;
      }
      // weapons with lead
      if (target && gun.mode === "direct") {
        const m = memory[target.id] || { vx: 0, vy: 0 };
        const shellSpeed = gun.shellSpeed || FP * 2.5;
        const tof = tDist / Math.max(1, shellSpeed);
        const px = Math.round(target.x + (m.vx || 0) * tof), py = Math.round(target.y + (m.vy || 0) * tof);
        order.aimAt = [px, py];
        const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, px, py))) <= (gun.aimTolerance || 100);
        // friendly-fire lane check
        let laneClear = true;
        for (const f of alive) {
          if (f.id === u.id || f.kind === "drone") continue;
          const vx = px - u.x, vy = py - u.y, L2 = vx * vx + vy * vy;
          if (!L2) continue;
          let t = ((f.x - u.x) * vx + (f.y - u.y) * vy) / L2;
          if (t > 0.05 && t < 0.95) {
            const cx = u.x + vx * t, cy = u.y + vy * t;
            if (dist(f.x, f.y, cx, cy) < FP * 1.1) { laneClear = false; break; }
          }
        }
        if (u.reload === 0 && aimed && canShoot && laneClear && (u.ammo === undefined || u.ammo !== 0)) order.fire = true;
      } else if (target && gun.mode && gun.mode !== "none" && gun.mode !== "direct") {
        if (u.reload === 0 && canShoot) order.fire = [target.x, target.y];
      }
      units.push(order);
    }
    return { units };
  },
};
