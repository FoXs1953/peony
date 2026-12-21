// Движок цветка: 3D-модель, свой растеризатор и вид «алмазная мозаика». Без библиотек.
// Использование: FlowerArt.render(canvas, 'bouquet' | 'peony', секунды, { asm: 0..1, grow: 0..1, yaw, pitch, cols, rows, cell, still, lod, zoom, panX, panY, soft })
// asm — сборка букета (0 — один цветок, дальше остальные прилетают сверху, с 0.72 букет встаёт в вазу, 1 — готово), grow — насколько раскрыты цветы, lod: 1 — облегчённая модель, soft — рисовать процессором, а не видеокартой.
window.FlowerArt = (function () {
// Тело функции: 3D-модели цветов (лепестки = изогнутые поверхности), свой растеризатор и мозаика. Возвращает FA.
var TAU = Math.PI * 2, DEG = Math.PI / 180;
function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function frac(x) { return x - Math.floor(x); }
function smooth(a, b, x) { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); }
function lerp3(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

// ---------- сетка ----------
function newMesh() { return { p: [], n: [], c: [], ao: [], idx: [], ta: [], tb: [], win: [0, 0.001], gi: [], grp: 0, groups: [] }; }
function addGrid(m, nu, nv, pos, col) {
  var base = m.p.length / 3, i, j, P = [], q, c;
  for (i = 0; i <= nu; i++) for (j = 0; j <= nv; j++) {
    q = pos(i / nu, -1 + 2 * j / nv); P.push(q); m.p.push(q[0], q[1], q[2]);
    c = col(i / nu, -1 + 2 * j / nv); m.c.push(c[0], c[1], c[2]); m.ao.push(c[3] == null ? 1 : c[3]); m.ta.push(m.win[0]); m.tb.push(m.win[1]); m.gi.push(m.grp);
  }
  var W = nv + 1, at = function (i, j) { return P[Math.max(0, Math.min(nu, i)) * W + Math.max(0, Math.min(nv, j))]; };
  for (i = 0; i <= nu; i++) for (j = 0; j <= nv; j++) {
    var a = at(i + 1, j), b = at(i - 1, j), d = at(i, j + 1), e = at(i, j - 1);
    var ux = a[0] - b[0], uy = a[1] - b[1], uz = a[2] - b[2], vx = d[0] - e[0], vy = d[1] - e[1], vz = d[2] - e[2];
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l < 1e-9) { nx = 0; ny = 1; nz = 0; l = 1; }
    m.n.push(nx / l, ny / l, nz / l);
  }
  for (i = 0; i < nu; i++) for (j = 0; j < nv; j++) {
    var k = base + i * W + j; m.idx.push(k, k + W, k + W + 1, k, k + W + 1, k + 1);
  }
}
function bake(m) { return { n: m.p.length / 3, p: new Float32Array(m.p), nr: new Float32Array(m.n), c: new Float32Array(m.c), ao: new Float32Array(m.ao), ta: new Float32Array(m.ta), tb: new Float32Array(m.tb), idx: new Uint32Array(m.idx), gi: new Uint8Array(m.gi), groups: m.groups.length ? m.groups : null }; }

// ---------- лепесток как поверхность ----------
function arc(th, k, s) {
  if (Math.abs(k) < 1e-4) return [Math.sin(th) * s, Math.cos(th) * s];
  return [(Math.cos(th) - Math.cos(th + k * s)) / k, (Math.sin(th + k * s) - Math.sin(th)) / k];
}
function width(shape, u) {
  var s;
  if (shape === 'point') s = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, 0.85))), 1.15);
  else if (shape === 'lily') s = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, 0.72))), 1.25);
  else s = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, 1.4))), 0.5);
  return s;
}
// phi — куда смотрит, th0 — наклон от вертикали у основания, curl — изгиб по длине, lip — отворот кончика,
// cup — «лодочка» поперёк, wrap — насколько лепесток обнимает ось цветка.
function petalPos(o, u, v) {
  var ue = u * (1 - (o.notch || 0) * Math.exp(-14 * v * v) * u), la = o.lipAt == null ? 1 : o.lipAt, c1, th;
  if (ue <= la) { c1 = arc(o.th0, o.curl, ue); th = o.th0 + o.curl * ue; }
  else { var b = arc(o.th0, o.curl, la), th1 = o.th0 + o.curl * la, c2 = arc(th1, o.lip, ue - la); c1 = [b[0] + c2[0], b[1] + c2[1]]; th = th1 + o.lip * (ue - la); }
  var hw = o.W * 0.5 * width(o.shape, u);
  var off = (o.cup || 0) * v * v * hw + (o.ruf || 0) * o.L * u * u * Math.sin(v * (o.rufK || 7) + (o.rufPh || 0));
  var rho = (o.r0 || 0) + c1[0] * o.L - Math.cos(th) * off, y = (o.y0 || 0) + c1[1] * o.L + Math.sin(th) * off;
  var s = v * hw, cp = Math.cos(o.phi), sp = Math.sin(o.phi), fx = rho * cp - s * sp, fz = rho * sp + s * cp, w = o.wrap || 0;
  if (w > 0) {
    var ang = o.phi + Math.max(-1.5, Math.min(1.5, s / Math.max(Math.abs(rho), 0.08)));
    fx += (rho * Math.cos(ang) - fx) * w; fz += (rho * Math.sin(ang) - fz) * w;
  }
  var p = [fx, y, fz]; return o.X ? o.X(p) : p;
}
function petalCol(o, u, v) {
  var ma = o.midAt || 0.5, c = u < ma ? lerp3(o.c0, o.c1, u / ma) : lerp3(o.c1, o.c2, (u - ma) / (1 - ma));
  if (o.rimAmt) { var e = Math.max(Math.abs(v), u > 0.8 ? (u - 0.8) / 0.2 : 0); c = lerp3(c, o.rimC, smooth(0.74, 1, e) * o.rimAmt); }
  var vn = 1 - (o.veinAmt == null ? 0.07 : o.veinAmt) * (0.5 + 0.5 * Math.cos(v * 16)); c[0] *= vn; c[1] *= vn; c[2] *= vn;
  if (o.streak) { var sk = 1 - o.streak * frac(Math.sin(v * 91.7 + (o.rufPh || 0) * 13.1) * 43758.5) * smooth(0.05, 0.5, u); c[0] *= sk; c[1] *= sk; c[2] *= sk; }
  if (o.paint) o.paint(c, u, v);
  var a0 = o.ao0 == null ? 0.5 : o.ao0; c[3] = a0 + (1 - a0) * smooth(0, 0.6, u); return c;
}
// tip > 1 сгущает сетку к кончику лепестка: там контур круглый, и без этого он выглядит угловатым
function addPetal(m, o) { var k = o.tip || 1, f = function (u) { return k === 1 ? u : 1 - Math.pow(1 - u, k); }; addGrid(m, o.nu || 10, o.nv || 8, function (u, v) { return petalPos(o, f(u), v); }, function (u, v) { return petalCol(o, f(u), v); }); }
function addTube(m, path, rad, col, nu, nv) {
  addGrid(m, nu || 12, nv || 6, function (u, v) {
    var c = path(u), a = path(Math.min(1, u + 0.02)), b = path(Math.max(0, u - 0.02));
    var tx = a[0] - b[0], ty = a[1] - b[1], tz = a[2] - b[2], l = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1; tx /= l; ty /= l; tz /= l;
    var rx = Math.abs(tz) < 0.9 ? 0 : 1, rz = Math.abs(tz) < 0.9 ? 1 : 0;
    var ax = ty * rz, ay = tz * rx - tx * rz, az = -ty * rx; l = Math.sqrt(ax * ax + ay * ay + az * az) || 1; ax /= l; ay /= l; az /= l;
    var bx = ty * az - tz * ay, by = tz * ax - tx * az, bz = tx * ay - ty * ax, g = Math.PI * v, r = typeof rad === 'function' ? rad(u) : rad;
    return [c[0] + (ax * Math.cos(g) + bx * Math.sin(g)) * r, c[1] + (ay * Math.cos(g) + by * Math.sin(g)) * r, c[2] + (az * Math.cos(g) + bz * Math.sin(g)) * r];
  }, col);
}
function addSphere(m, c, r, col) {
  addGrid(m, 5, 6, function (u, v) { var t = Math.PI * u, g = Math.PI * v; return [c[0] + r * Math.sin(t) * Math.cos(g), c[1] + r * Math.cos(t), c[2] + r * Math.sin(t) * Math.sin(g)]; }, col);
}
function line(a, b) { return function (t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }; }
function quad(a, c, b) { return function (t) { var u = 1 - t; return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1], u * u * a[2] + 2 * u * t * c[2] + t * t * b[2]]; }; }
function shift(q) { return function (p) { return [p[0] + q[0], p[1] + q[1], p[2] + q[2]]; }; }
function flat(c, ao) { return function () { return [c[0], c[1], c[2], ao == null ? 1 : ao]; }; }

var GR = {
  peony: { d: [26, 62, 30], m: [58, 118, 52], l: [120, 176, 92], rib: [186, 222, 150], s0: [38, 78, 36], s1: [88, 140, 66] },
  rose: { d: [18, 50, 30], m: [42, 100, 52], l: [92, 150, 80], rib: [160, 205, 135], s0: [34, 72, 40], s1: [74, 124, 62] },
  lily: { d: [40, 86, 40], m: [84, 146, 62], l: [160, 204, 108], rib: [212, 238, 168], s0: [52, 104, 44], s1: [120, 172, 88] }
};
function leafO(g, phi, L, W, th0, curl, X) {
  return {
    phi: phi, L: L, W: W, th0: th0 * DEG, curl: curl * DEG, cup: 0.32, wrap: 0, r0: 0.02, y0: 0, shape: 'point', c0: g.d, c1: g.m, c2: g.l, midAt: 0.5,
    rimC: g.l, rimAmt: 0.18, ao0: 0.62, veinAmt: 0, X: X, nu: 18, nv: 10,
    paint: function (c, u, v) { var av = Math.abs(v), k = av < 0.12 ? 0.6 : (frac(u * 8 - av * 1.3) < 0.2 && av < 0.9 && u > 0.08 ? 0.26 : 0); if (k) { c[0] += (g.rib[0] - c[0]) * k; c[1] += (g.rib[1] - c[1]) * k; c[2] += (g.rib[2] - c[2]) * k; } }
  };
}
function leaf3(m, g, phi, L, W, th0, curl, X) {
  addPetal(m, leafO(g, phi - 0.6, L * 0.8, W, th0 + 6, curl, X)); addPetal(m, leafO(g, phi + 0.6, L * 0.8, W, th0 + 6, curl, X)); addPetal(m, leafO(g, phi, L, W * 1.05, th0, curl, X));
}

var PINK = { c0: [168, 26, 92], c1: [244, 92, 154], c2: [255, 168, 206], rim: [255, 218, 234] };
// кольцо лепестков: [сколько, длина, ширина, наклон°, изгиб°, лодочка, обхват оси, отступ от оси, высота]
var RINGS = [[8, 1.1, 1.1, 88, -20, 0.22, 0.45, 0.1, -0.05], [9, 1.02, 1.0, 76, -24, 0.28, 0.45, 0.09, 0], [11, 0.94, 0.8, 64, -28, 0.3, 0.4, 0.09, 0.02], [13, 0.84, 0.6, 55, -28, 0.35, 0.3, 0.1, 0.04],
  [14, 0.66, 0.46, 49, -26, 0.4, 0.2, 0.14, 0.05], [14, 0.52, 0.38, 45, -22, 0.45, 0.15, 0.18, 0.05], [12, 0.38, 0.3, 47, -18, 0.5, 0.15, 0.22, 0.06]];
// Головка пиона: лепестки кольцами, тычинки, пестики, чашелистики. X ставит её на место, o.s — масштаб толщин,
// o.den — доля лепестков, o.nu/o.nv — подробность сетки. Возвращает точки для капель росы.
function peonyHead(m, g, rnd, pose, X, o) {
  var P = o.P, s = o.s || 1, den = o.den || 1, dew = o.dew == null ? 0.2 : o.dew, drops = [], k, i;
  for (k = 0; k < RINGS.length; k++) {
    var R = RINGS[k], off = rnd() * TAU, f = k / 6, n = Math.max(5, Math.round(R[0] * den));
    m.win = [0.42 + 0.045 * k, 0.74 + 0.037 * k];
    for (i = 0; i < n; i++) {
      var tint = rnd(), po = {
        phi: off + i / n * TAU + (rnd() - 0.5) * 0.3, L: R[1] * (0.9 + rnd() * (0.14 + f * 0.16)), W: R[2] * (0.92 + rnd() * 0.2), th0: (R[3] + (rnd() - 0.5) * (8 + k * 4)) * DEG, curl: (R[4] + (rnd() - 0.5) * (10 + k * 5)) * DEG,
        cup: R[5], wrap: R[6], r0: R[7], y0: R[8], shape: 'round', notch: 0.1 + f * 0.1, ruf: 0.03 + f * 0.035, rufK: 6 + rnd() * 4, rufPh: rnd() * 6,
        c0: P.c0, c1: lerp3(P.c1, P.c2, 0.4 * (1 - f) + tint * 0.2), c2: lerp3(P.c2, P.rim, 0.3 * (1 - f) + tint * 0.2), midAt: 0.45, rimC: P.rim, rimAmt: 0.45, ao0: 0.55, X: X, nu: o.nu || 14, nv: o.nv ? o.nv + (k < 3 ? o.edge || 0 : 0) : 12, streak: 0.13, veinAmt: 0.03, tip: 1.7
      };
      if (o.wild) {
        var h1 = frac(tint * 7.31) - 0.5, h2 = frac(tint * 13.7) - 0.5, side = Math.sin(po.phi + 0.9);
        po.th0 += (h1 * 20 + side * 9) * DEG * (0.4 + 0.6 * (1 - f)); po.L *= 1 + h2 * 0.26 + side * 0.07; po.W *= 1 + h1 * 0.2; po.curl += h2 * 30 * DEG; po.ruf *= 1.9; po.notch *= 1.25;
      }
      if (k < 5 && rnd() < dew) drops.push(petalPos(po, 0.5 + rnd() * 0.36, (rnd() - 0.5) * 1.1));
      if (!pose) { po.L *= 0.52 - 0.035 * k; po.W *= 0.6; po.th0 = (70 - 3 * k) * DEG; po.curl = -2 * po.th0; po.wrap = 1; po.cup = 0.1; po.r0 = 0.03; po.y0 = 0; po.ruf = 0; po.notch = 0; }
      addPetal(m, po);
    }
  }
  m.win = [0.74, 0.97];
  var ns = o.stamens || 110, sr = s * (o.stR || 1);
  for (i = 0; i < ns; i++) {
    var a = rnd() * TAU, d = 0.02 + Math.sqrt(rnd()) * 0.27, tip = X([Math.cos(a) * d * 1.15, 0.48 + rnd() * 0.12 - d * 0.5, Math.sin(a) * d * 1.15]), bs = X([Math.cos(a) * d * 0.5, 0.05, Math.sin(a) * d * 0.5]);
    if (!pose) tip = [bs[0] + (tip[0] - bs[0]) * 0.15, bs[1] + (tip[1] - bs[1]) * 0.15, bs[2] + (tip[2] - bs[2]) * 0.15];
    addTube(m, line(bs, tip), function (u) { return (u > 0.7 ? 0.036 * (1 - 0.6 * smooth(0.82, 1, u)) : 0.011) * sr * (pose ? 1 : 0.3); }, function (u) { var c = u > 0.7 ? lerp3([236, 164, 28], [255, 236, 150], (u - 0.7) / 0.3) : [214, 196, 112]; c[3] = 0.7 + 0.4 * u; return c; }, 5, o.edge ? 6 : 4);
  }
  for (i = 0; i < 5; i++) addTube(m, line(X([Math.cos(i * 1.257) * 0.05, 0.05, Math.sin(i * 1.257) * 0.05]), X([Math.cos(i * 1.257) * 0.09, pose ? 0.4 : 0.15, Math.sin(i * 1.257) * 0.09])), function (u) { return 0.05 * s * Math.sin(Math.PI * (0.15 + 0.8 * u)) * (pose ? 1 : 0.4); }, function (u) { var c = lerp3([150, 190, 96], [226, 120, 150], u * u); c[3] = 1; return c; }, 5, 5);
  m.win = [0.38, 0.72];
  for (i = 0; i < 5; i++) { var sp0 = leafO(g, i * TAU / 5 + 0.4, 0.56, 0.3, pose ? 100 : 62, pose ? 25 : -110, X); sp0.r0 = 0.05; sp0.y0 = -0.07; sp0.wrap = pose ? 0 : 1; if (o.nu) { sp0.nu = 10; sp0.nv = 6; } addPetal(m, sp0); }
  return drops;
}

function build(kind, pose, lod) {
  var m = newMesh(), rnd = mulberry(kind === 'peony' ? 11 : kind === 'rose' ? 5 : kind === 'bouquet' ? 7 : 3), i, k, g = GR[kind] || GR.peony;
  var tau = kind === 'peony' ? 0.42 : kind === 'rose' ? 0.24 : 0.6, ct = Math.cos(tau), sn = Math.sin(tau);
  var head = function (p) { return [p[0], p[1] * ct - p[2] * sn, p[1] * sn + p[2] * ct]; };
  var path = quad([0, -7.5, 0], [0, -1.0 * ct, -1.0 * sn], [0, 0, 0]);
  var stemCol = function (u, v) { var c = lerp3(g.s0, g.s1, 0.5 + 0.5 * Math.cos(v * Math.PI)); c[3] = 1; return c; };
  if (kind !== 'bouquet') addTube(m, path, kind === 'rose' ? 0.05 : 0.055, stemCol, 30, 6);

  if (kind === 'peony') {
    var P = PINK, drops = peonyHead(m, g, rnd, pose, head, { P: P });
    var lf = [[5.6, 1.4, 0.52, 54, 36, 0.38], [2.6, 1.4, 0.52, 56, 36, 0.5], [3.5, 1.3, 0.5, 55, 36, 0.625], [0.4, 1.35, 0.5, 52, 38, 0.7], [1.9, 1.2, 0.46, 58, 34, 0.78], [5.1, 1.05, 0.42, 66, 34, 0.83]];
    for (i = 0; i < lf.length; i++) { drops.push(petalPos(leafO(g, lf[i][0], lf[i][1], lf[i][2] * 1.05, lf[i][3], lf[i][4], shift(path(lf[i][5]))), 0.4 + rnd() * 0.3, (rnd() - 0.5) * 0.9)); }
    m.win = [0.9, 1];
    for (i = 0; i < drops.length; i++) addSphere(m, drops[i], (0.026 + rnd() * 0.012) * (pose ? 1 : 0.02), flat([238, 246, 255], 1.35));
    for (i = 0; i < lf.length; i++) {
      var q = lf[i]; m.win = [0.12 + 0.04 * i, 0.4 + 0.045 * i];
      if (pose) leaf3(m, g, q[0], q[1], q[2], q[3], q[4], shift(path(q[5]))); else leaf3(m, g, q[0], q[1] * 0.3, q[2] * 0.4, 8, 0, shift(path(q[5])));
    }
    m.win = [0, 0.001];
    var s0 = path(0.775), bp = [s0[0] + 0.95, s0[1] + 0.85, s0[2] + 0.35];
    addTube(m, quad(s0, [s0[0] + 0.75, s0[1] + 0.2, s0[2] + 0.3], bp), 0.032, stemCol, 8, 5);
    for (i = 0; i < 7; i++) addPetal(m, {
      phi: i * 2.4, L: 0.36 + (i % 2) * 0.04, W: 0.42, th0: 42 * DEG, curl: -112 * DEG, cup: 0.2, wrap: 1, r0: 0.03, y0: 0, shape: 'round',
      c0: P.c0, c1: P.c1, c2: P.c2, midAt: 0.5, rimC: P.rim, rimAmt: 0.4, ao0: 0.7, X: shift(bp), nu: 8, nv: 6
    });
    for (i = 0; i < 5; i++) addPetal(m, leafO(g, i * TAU / 5 + 0.3, 0.3, 0.2, 55, -75, shift(bp)));
  } else if (kind === 'bouquet') {
    // Букет в вазе: шестнадцать пионов куполом, бутоны и листья; стебли уходят в вазу.
    // Цветы стоят в шахматном порядке: наверху один, ниже три яруса по пять. У каждого своё место, лепестки соседей не пересекаются (проверка: tools/check-overlap.mjs).
    // Каждый цветок со стеблем и лист — своя группа: при сборке они прилетают сверху по очереди.
    var hi = lod !== 1, fine = lod === 2, PALS = [PINK, { c0: [232, 78, 128], c1: [255, 146, 180], c2: [255, 186, 206], rim: [255, 226, 234] },
      { c0: [112, 10, 66], c1: [204, 44, 122], c2: [238, 112, 170], rim: [255, 184, 216] }, { c0: [222, 54, 74], c1: [255, 122, 120], c2: [255, 180, 168], rim: [255, 224, 212] }];
    var O = [0, -1.0, 0], K = [0, -2.4, 0], VB = -4.95, VT = -1.82, RD = 2.1, gno = 0, AZ0 = 0.371; // AZ0 — сторона, которой первый пион повёрнут к зрителю в начале страницы
    // новая группа: всё, что добавлено после вызова, прилетает сверху как одно целое вокруг точки pv; f — очередь прилёта 0..1 (меньше нуля — уже на месте);
    // dr — наружу от букета: с этой стороны деталь садится на место, чтобы в полёте не задеть соседей
    var grp = function (t, pv, f, dr) {
      var h = frac(gno * 0.618 + 0.3), h2 = frac(gno * 0.377 + 0.11); gno++;
      m.groups.push({ t: t, pv: pv, f: f, dr: dr || [0, 0, 0], sx: (h - 0.5) * 5, sp: (h2 - 0.5) * 5, tl: (h > 0.5 ? 1 : -1) * (0.45 + 0.5 * h2) }); m.grp = m.groups.length - 1;
    };
    m.groups.push({ t: 'fix' });
    // ставит деталь в точку H, осью вдоль dr, с масштабом s
    var place = function (H, dr, s) {
      var xl = Math.sqrt(dr[0] * dr[0] + dr[1] * dr[1]), xa = xl < 1e-3 ? [1, 0, 0] : [dr[1] / xl, -dr[0] / xl, 0];
      var za = [xa[1] * dr[2] - xa[2] * dr[1], xa[2] * dr[0] - xa[0] * dr[2], xa[0] * dr[1] - xa[1] * dr[0]];
      return function (p) { return [H[0] + s * (p[0] * xa[0] + p[1] * dr[0] + p[2] * za[0]), H[1] + s * (p[0] * xa[1] + p[1] * dr[1] + p[2] * za[1]), H[2] + s * (p[0] * xa[2] + p[1] * dr[2] + p[2] * za[2])]; };
    };
    var dirOf = function (az, deg) { var sb = Math.sin(deg * DEG); return [sb * Math.cos(az), Math.cos(deg * DEG), sb * Math.sin(az)]; };
    var onDome = function (dr, r) { return [O[0] + r * dr[0], O[1] + r * dr[1], O[2] + r * dr[2]]; };
    // стебель из глубины вазы через горлышко K к точке H
    var stemTo = function (dr, H, rad, n, bend) {
      var A = [-0.3 * dr[0], -3.9 - rnd() * 0.3, -0.3 * dr[2]], Ki = [K[0] + 0.14 * dr[0], K[1], K[2] + 0.14 * dr[2]];
      var way = quad(A, [2 * Ki[0] - 0.5 * (A[0] + H[0]), 2 * Ki[1] - 0.5 * (A[1] + H[1]), 2 * Ki[2] - 0.5 * (A[2] + H[2])], H);
      // bend — изгиб буквой S; в горлышке и под цветком стебель остаётся на своём месте
      addTube(m, bend ? function (t) { var p = way(t), w = Math.sin(TAU * t) * (t < 0.5 ? 0.55 : 0.75); return [p[0] + bend[0] * w, p[1], p[2] + bend[1] * w]; } : way, rad, stemCol, n, 5); return way;
    };
    // цветок: [азимут, наклон от вертикали°, размер, палитра] — верхний, ярус под ним и средний ярус в промежутках
    var fls = [[AZ0, 1, 0.68, 0]], AZ1 = 0.3, S5 = TAU / 5;
    for (i = 0; i < 5; i++) fls.push([AZ1 + i * S5 + (rnd() - 0.5) * 0.05, 43 + (rnd() - 0.5) * 2, (i ? 0.68 : 0.65) + rnd() * 0.03, [1, 2, 0, 3, 1][i]]);
    for (i = 0; i < 5; i++) fls.push([AZ1 + (i + 0.5) * S5 + (rnd() - 0.5) * 0.05, 70 + (rnd() - 0.5) * 2, 0.65 + rnd() * 0.03, [0, 3, 2, 1, 2][i]]);
    var hopt = fine ? { den: 0.95, nu: 12, nv: 10, stamens: 48, stR: 1.3 } : hi ? { den: 0.82, nu: 9, nv: 6, stamens: 30, stR: 1.6 } : { den: 0.7, nu: 7, nv: 5, stamens: 18, stR: 1.8 };
    var BEND = [-0.3 * Math.sin(AZ0) - 0.1 * Math.cos(AZ0), 0.3 * Math.cos(AZ0) - 0.1 * Math.sin(AZ0)]; // изгиб первого стебля
    for (k = 0; k < fls.length; k++) {
      var F = fls[k], dr = dirOf(F[0], F[1]), H = onDome(dr, RD);
      grp('fly', H, k ? 0.14 + (k - 1) / 9 * 0.44 : -1, dr); m.win = [0, 0.001]; var way = stemTo(dr, H, 0.045, k ? 14 : 26, k ? null : BEND);
      if (!k) [[-0.5, 0.95, 30, 0.58], [3.5, 1.1, 26, 0.7]].forEach(function (q) {
        var w = Math.sin(TAU * q[3]) * 0.75, at = way(q[3]), Xs = shift([at[0] + BEND[0] * w, at[1], at[2] + BEND[1] * w]);
        [[-0.7, 0.72, 16], [0.7, 0.72, 16], [0, 1, 0]].forEach(function (e) { var ls = leafO(g, AZ0 + Math.PI / 2 + q[0] + e[0], q[1] * e[1], 0.36, q[2] + e[2], 62, Xs); ls.nu = hi ? 14 : 10; ls.nv = hi ? 8 : 6; addPetal(m, ls); });
      });
      peonyHead(m, g, rnd, pose, place(H, dr, F[2]), { P: PALS[F[3]], s: F[2], den: hopt.den, nu: hopt.nu, nv: hopt.nv, stamens: hopt.stamens, stR: hopt.stR, dew: 0, edge: hi ? 4 : 0, wild: k ? 0 : 1 });
    }
    // нижний ярус: пять пионов поменьше под цветами верхнего яруса
    for (k = 0; k < 5; k++) {
      var di = dirOf(AZ1 + k * S5 + (rnd() - 0.5) * 0.05, 89), Hi = onDome(di, 2.08);
      grp('fly', Hi, 0.62 + k * 0.05, [1.7 * di[0], 1.7 * di[1], 1.7 * di[2]]); m.win = [0, 0.001]; stemTo(di, Hi, 0.035, 10);
      peonyHead(m, g, rnd, pose, place(Hi, di, 0.58), { P: PALS[[2, 0, 3, 1, 0][k]], s: 0.58, den: fine ? 0.8 : 0.62, nu: fine ? 9 : 7, nv: fine ? 8 : 5, stamens: fine ? 26 : 14, stR: 1.8, dew: 0, edge: fine ? 2 : 0 });
    }
    m.win = [0, 0.001];
    for (k = 0; k < 4; k++) {
      var db = dirOf(AZ1 + (k % 2 ? k + 0.13 : k + 0.5) * S5, k % 2 ? 66 : 27), Hb = onDome(db, RD + 0.45), Xb = place(Hb, db, 1.25), Pb = PALS[[0, 2, 3, 1][k]];
      grp('fly', Hb, 0.88 + k * 0.04, [2 * db[0], 2 * db[1], 2 * db[2]]); stemTo(db, Hb, 0.032, 12);
      for (i = 0; i < 7; i++) addPetal(m, {
        phi: i * 2.4, L: 0.36 + (i % 2) * 0.04, W: 0.42, th0: 42 * DEG, curl: -112 * DEG, cup: 0.2, wrap: 1, r0: 0.03, y0: 0, shape: 'round',
        c0: Pb.c0, c1: Pb.c1, c2: Pb.c2, midAt: 0.5, rimC: Pb.rim, rimAmt: 0.4, ao0: 0.7, X: Xb, nu: 8, nv: 6
      });
      for (i = 0; i < 5; i++) { var sq = leafO(g, i * TAU / 5 + 0.3, 0.24, 0.13, 68, -58, Xb); sq.nu = 8; sq.nv = 5; addPetal(m, sq); }
    }
    // листья: юбка над краем вазы и заполнители в глубине; прилетают первыми, пока цветы не закрыли дорогу
    for (k = 0; k < 9; k++) {
      var la = k * 0.698 + 0.14 + (rnd() - 0.5) * 0.2, Xl = shift([0.3 * Math.cos(la), -1.62, 0.3 * Math.sin(la)]), LL = 1.6 + rnd() * 0.22, lt = 70 + rnd() * 8;
      grp('fly', [0.3 * Math.cos(la), -1.62, 0.3 * Math.sin(la)], 0.02 + k / 8 * 0.12, [2.2 * Math.cos(la), 0, 2.2 * Math.sin(la)]);
      [[-0.6, 0.8, 1, 6], [0.6, 0.8, 1, 6], [0, 1, 1.05, 0]].forEach(function (q) { var lo = leafO(g, la + q[0], LL * q[1], 0.62 * q[2], lt + q[3], 34, Xl); lo.nu = fine ? 20 : hi ? 14 : 10; lo.nv = fine ? 12 : hi ? 8 : 6; addPetal(m, lo); });
    }
    for (k = 0; k < 9; k++) { var fa = 0.5 + k * 0.698; grp('fly', [0.22 * Math.cos(fa), -1.45, 0.22 * Math.sin(fa)], 0.06 + k / 8 * 0.12, [2.2 * Math.cos(fa), 0, 2.2 * Math.sin(fa)]); var fo = leafO(g, fa, 1.5 + rnd() * 0.3, 0.55, 34 + (k % 3) * 9 + rnd() * 5, 26, shift([0.22 * Math.cos(fa), -1.45, 0.22 * Math.sin(fa)])); fo.nu = fine ? 20 : hi ? 14 : 10; fo.nv = fine ? 12 : hi ? 8 : 6; addPetal(m, fo); }
    // ваза: матовая керамика с округлыми рёбрами, которые закручиваются по спирали. Контур — точки [радиус, высота] от дна через край внутрь горла
    var RIM = [[0, 0], [0.42, 0], [0.54, 0.05], [0.72, 0.6], [0.93, 1.35], [0.99, 1.9], [0.83, 2.42], [0.63, 2.7], [0.63, 2.86], [0.7, 2.96], [0.67, 3], [0.59, 2.95], [0.53, 2.7], [0.53, 2.3]], RN = 16, TW = 1.9;
    var spl = function (P, w) {
      var q = Math.min(P.length - 2, Math.floor(w * (P.length - 1))), t = w * (P.length - 1) - q, p0 = P[Math.max(0, q - 1)], p1 = P[q], p2 = P[q + 1], p3 = P[Math.min(P.length - 1, q + 2)];
      var f = function (k) { return 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t); };
      return [Math.max(0, f(0)), f(1)];
    };
    var VH = VT - VB, top = 0; RIM.forEach(function (q, i) { if (q[1] === 3) top = i / (RIM.length - 1); });
    // сетка закручена вместе с рёбрами: бороздка всегда идёт ровно по линии вершин, без ступенек
    var rib = function (v) { return Math.abs(Math.cos(Math.PI * v * RN / 2)); };
    grp('vase', [0, 0, 0], 0);
    addGrid(m, fine ? 90 : hi ? 60 : 42, fine ? 256 : hi ? 192 : 128, function (u, v) {
      var q = spl(RIM, u), y = q[1], an = Math.PI * v - TW * y / 3, fd = u < top ? smooth(0.02, 0.3, y) * (1 - smooth(2.7, 2.93, y)) : 0, r = q[0] * (1 + 0.08 * fd * (rib(v) - 0.7));
      return [r * Math.cos(an), VB + y / 3 * VH, r * Math.sin(an)];
    }, function (u, v) {
      var q = spl(RIM, u), y = q[1], inn = u > top + 0.03, fd = inn ? 0 : smooth(0.02, 0.3, y) * (1 - smooth(2.7, 2.93, y));
      var ao = inn ? 0.42 - 0.34 * smooth(0, 0.45, 3 - y) : (0.7 + 0.3 * smooth(0, 1.1, y)) * (1 - 0.45 * fd * (1 - Math.min(1, rib(v) * 1.6)));
      return [238, 226, 212, ao];
    });
    m.win = [0, 0.001]; m.grp = 0;
  } else if (kind === 'rose') {
    var Q = { c0: [52, 6, 16], c1: [158, 16, 46], c2: [214, 40, 70], rim: [255, 146, 160] }, N = 30;
    for (i = 0; i < N; i++) {
      var fr = i / (N - 1), tn = rnd();
      addPetal(m, {
        phi: i * 2.39996 + (rnd() - 0.5) * 0.2, L: 0.5 + 0.55 * fr, W: 0.5 + 0.78 * fr, th0: (3 + 62 * Math.pow(fr, 1.4)) * DEG, curl: -(10 + 25 * fr) * DEG,
        lipAt: 0.72, lip: (20 + 100 * fr) * DEG / 0.28 * 0.28 * 3.2, cup: 0.15, wrap: 1 - 0.45 * fr, r0: 0.03 + 0.1 * fr, y0: 0.02, shape: 'round', ruf: 0.012, rufK: 5, rufPh: rnd() * 6,
        c0: Q.c0, c1: lerp3(Q.c1, Q.c2, tn * 0.35), c2: lerp3(Q.c2, Q.rim, 0.1 + tn * 0.2), midAt: 0.55, rimC: Q.rim, rimAmt: 0.5, ao0: 0.36, X: head
      });
    }
    for (i = 0; i < 5; i++) { var so = leafO(g, i * TAU / 5 + 0.5, 0.8, 0.26, 92, 55, head); so.r0 = 0.08; so.y0 = -0.04; addPetal(m, so); }
    addTube(m, line(head([0, -0.16, 0]), head([0, 0.03, 0])), function (u) { return 0.06 + 0.07 * u; }, stemCol, 3, 6);
    var lp = [[0.5, 2.8], [0.66, 5.8], [0.8, 1.4]];
    for (k = 0; k < 3; k++) {
      var b0 = path(lp[k][0]), ph = lp[k][1], e0 = [b0[0] + Math.cos(ph) * 0.42, b0[1] + 0.2, b0[2] + Math.sin(ph) * 0.42];
      addTube(m, line(b0, e0), 0.02, stemCol, 3, 4);
      leaf3(m, g, ph, 0.66, 0.4, 66, 26, shift(e0));
    }
    for (k = 0; k < 6; k++) {
      var tp = path(0.36 + k * 0.1), tph = k * 2.4;
      addTube(m, line(tp, [tp[0] + Math.cos(tph) * 0.17, tp[1] + 0.03, tp[2] + Math.sin(tph) * 0.17]), function (u) { return 0.045 * (1 - u); }, flat([128, 72, 50], 1), 3, 4);
    }
  } else {
    var Y = { c0: [140, 172, 84], c1: [255, 244, 228], c2: [255, 255, 255], rim: [255, 255, 255] };
    for (k = 0; k < 2; k++) for (i = 0; i < 3; i++) (function (k, i) {
      var sd = mulberry(40 + k * 3 + i), sp = []; for (var q = 0; q < 26; q++) sp.push([0.14 + sd() * 0.4, (sd() - 0.5) * 1.1]);
      addPetal(m, {
        phi: k * TAU / 6 + i * TAU / 3 + 0.3, L: k ? 1.2 : 1.26, W: k ? 0.6 : 0.46, th0: 14 * DEG, curl: 38 * DEG, lipAt: 0.55, lip: 172 * DEG,
        cup: 0.34, wrap: 0.25, r0: 0.04, y0: k ? 0.03 : 0, shape: 'lily', ruf: 0.022, rufK: 9, rufPh: i * 2.1,
        c0: Y.c0, c1: Y.c1, c2: k ? Y.c2 : [246, 238, 222], midAt: 0.28, rimC: Y.rim, rimAmt: 0.3, ao0: 0.5, veinAmt: 0.05, X: head, nu: 16, nv: 10,
        paint: function (c, u, v) {
          if (Math.abs(v) < 0.22 && u < 0.72) { var s = 0.65 * (1 - u / 0.72); c[0] += (206 - c[0]) * s; c[1] += (182 - c[1]) * s; c[2] += (84 - c[2]) * s; }
          for (var q = 0; q < sp.length; q++) if (Math.abs(sp[q][0] - u) < 0.034 && Math.abs(sp[q][1] - v) < 0.11) { c[0] += (150 - c[0]) * 0.75; c[1] += (58 - c[1]) * 0.75; c[2] += (40 - c[2]) * 0.75; break; }
        }
      });
    })(k, i);
    for (i = 0; i < 6; i++) {
      var ph2 = i * TAU / 6 + 0.82, cs = Math.cos(ph2), ss = Math.sin(ph2);
      var t0 = head([cs * 0.03, 0.05, ss * 0.03]), t1 = head([cs * 0.2, 0.5, ss * 0.2]), t2 = head([cs * 0.46, 0.86, ss * 0.46]);
      addTube(m, quad(t0, t1, t2), 0.016, flat([214, 230, 166], 0.95), 6, 4);
      var e1 = head([cs * 0.46 - ss * 0.1, 0.9, ss * 0.46 + cs * 0.1]), e2 = head([cs * 0.46 + ss * 0.1, 0.82, ss * 0.46 - cs * 0.1]);
      addTube(m, line(e1, e2), function (u) { return 0.05 * Math.sin(Math.PI * (0.12 + 0.76 * u)); }, function (u, v) { var c = lerp3([118, 46, 14], [222, 138, 52], 0.5 + 0.5 * Math.cos(v * Math.PI)); c[3] = 1; return c; }, 4, 5);
    }
    addTube(m, quad(head([0, 0.03, 0]), head([0.02, 0.6, 0.04]), head([0.06, 1.05, 0.12])), 0.027, flat([186, 214, 124], 1), 6, 4);
    addTube(m, line(head([0.06, 1.03, 0.12]), head([0.065, 1.12, 0.13])), function (u) { return 0.065 * Math.sin(Math.PI * (0.2 + 0.7 * u)); }, flat([120, 160, 58], 1), 3, 6);
    for (i = 0; i < 13; i++) addPetal(m, leafO(g, i * 2.39996, 1.05 - i * 0.035, 0.17, 38 + (i % 3) * 5, 58, shift(path(0.36 + i * 0.047))));
    var s1 = path(0.8), bq = [s1[0] - 0.7, s1[1] + 0.62, s1[2] + 0.25];
    addTube(m, quad(s1, [s1[0] - 0.5, s1[1] + 0.1, s1[2] + 0.2], bq), 0.03, stemCol, 8, 5);
    var tiltB = function (p) { var c = Math.cos(0.5), s = Math.sin(0.5); return [p[0] * c - p[1] * s + bq[0], p[0] * s + p[1] * c + bq[1], p[2] + bq[2]]; };
    for (i = 0; i < 3; i++) addPetal(m, {
      phi: i * TAU / 3, L: 0.78, W: 0.36, th0: 16 * DEG, curl: -36 * DEG, cup: 0.1, wrap: 1, r0: 0.02, y0: 0, shape: 'lily',
      c0: [120, 158, 72], c1: [206, 222, 160], c2: [250, 246, 228], midAt: 0.45, rimC: [255, 255, 255], rimAmt: 0.2, ao0: 0.8, X: tiltB, nu: 10, nv: 6
    });
  }
  var pal = kind === 'peony' || kind === 'bouquet' ? [[244, 92, 154], [255, 168, 206], [255, 218, 234]] : kind === 'rose' ? [[158, 16, 46], [214, 40, 70], [255, 146, 160]] : [[236, 226, 200], [255, 250, 238], [255, 255, 255]];
  var fm = newMesh();
  addPetal(fm, { phi: 0, L: 0.2, W: 0.17, th0: 80 * DEG, curl: -50 * DEG, cup: 0.4, wrap: 0, r0: -0.08, y0: 0, shape: 'round', c0: pal[0], c1: pal[1], c2: pal[2], midAt: 0.5, ao0: 0.85, nu: 4, nv: 4 });
  return { plant: bake(m), fall: bake(fm) };
}
function buildMorph(kind, lod) { var a = build(kind, 1, lod), b = build(kind, 0, lod); a.plant.p0 = b.plant.p; a.plant.n0 = b.plant.nr; return a; }

// ---------- рендер ----------
var MESH = {};
// Кадр: uw/uh — размер единицы модели в долях ширины/высоты, cy — где по высоте ноль модели, lift — подъём модели;
// fall — сколько лепестков падает, fy/fh/fw — откуда, как далеко и как широко; swb/swk — с какой высоты и как сильно качается.
var FRAME0 = { uw: 0.3, uh: 0.205, cy: 0.36, lift: 0, fall: 9, fy: 1.3, fh: 5.4, fw: 3.4, swb: 6, swk: 1 };
var FRAME = { bouquet: { uw: 0.13, uh: 0.114, cy: 0.5, lift: 1.46, fall: 12, fy: 3.4, fh: 7.2, fw: 5.4, swb: 1.7, swk: 3 } };
var LX = -0.43, LY = 0.67, LZ = 0.6;
// затемнение цвета: SHL[тень 0..127][доля канала от самого яркого 0..32] = тень^(1.8 − 0.8·доля): тёмные каналы гаснут быстрее, цвет в тени насыщеннее
var SHL = new Float32Array(128 * 33);
(function () { for (var a = 0; a < 128; a++) for (var b = 0; b < 33; b++) SHL[a * 33 + b] = Math.pow(Math.max(a / 127, 0.02), 1.8 - 0.8 * b / 32); })();
function rot(yaw, pitch) {
  var cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  return [cy, 0, sy, sy * sp, cp, -cy * sp, -sy * cp, sp, cy * cp];
}
function drawMesh(st, me, M, T, sway, gr) {
  var n = me.n, P = me.p, Nn = me.nr, C = me.c, AO = me.ao, P0 = me.p0, N0 = me.n0, TA = me.ta, TB = me.tb, GA = me.groups ? st.G : null, GI = me.gi, i, RW = st.RW, RH = st.RH, zb = st.zb, col = st.col, D = 9, unit = st.unit;
  if (!st.sx || st.sx.length < n) { st.sx = new Float32Array(n); st.sy = new Float32Array(n); st.sz = new Float32Array(n); st.sc3 = new Float32Array(n * 3); }
  var sx = st.sx, sy = st.sy, sz = st.sz, sc = st.sc3, bx0 = 1e9, bx1 = -1e9, by0 = 1e9, by1 = -1e9, px0, py0;
  for (i = 0; i < n; i++) {
    var x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], a = Nn[i * 3], b = Nn[i * 3 + 1], c = Nn[i * 3 + 2];
    if (P0 && gr < TB[i]) {
      var e = smooth(TA[i], TB[i], gr), f = 1 - e;
      x = P0[i * 3] * f + x * e; y = P0[i * 3 + 1] * f + y * e; z = P0[i * 3 + 2] * f + z * e;
      a = N0[i * 3] * f + a * e; b = N0[i * 3 + 1] * f + b * e; c = N0[i * 3 + 2] * f + c * e;
      var ln = Math.sqrt(a * a + b * b + c * c) || 1; a /= ln; b /= ln; c /= ln;
    }
    if (GA) {
      var gk = GI[i] * 13, gf = GA[gk];
      if (gf === 2) { sx[i] = sy[i] = -1e6; sz[i] = 1e9; continue; } // ещё не вылетела
      if (gf === 1) {
        var qx = GA[gk + 1] * x + GA[gk + 2] * y + GA[gk + 3] * z + GA[gk + 10], qy = GA[gk + 4] * x + GA[gk + 5] * y + GA[gk + 6] * z + GA[gk + 11]; z = GA[gk + 7] * x + GA[gk + 8] * y + GA[gk + 9] * z + GA[gk + 12]; x = qx; y = qy;
        qx = GA[gk + 1] * a + GA[gk + 2] * b + GA[gk + 3] * c; qy = GA[gk + 4] * a + GA[gk + 5] * b + GA[gk + 6] * c; c = GA[gk + 7] * a + GA[gk + 8] * b + GA[gk + 9] * c; a = qx; b = qy;
      }
    }
    if (sway) { var sw = y + st.swb; if (sw > 0) x += sway * sw; }
    var vx = M[0] * x + M[1] * y + M[2] * z + T[0], vy = M[3] * x + M[4] * y + M[5] * z + T[1], vz = M[6] * x + M[7] * y + M[8] * z + T[2];
    var nx = M[0] * a + M[1] * b + M[2] * c, ny = M[3] * a + M[4] * b + M[5] * c, nz = M[6] * a + M[7] * b + M[8] * c;
    if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    var df = nx * LX + ny * LY + nz * LZ; if (df < 0) df = 0;
    var hh = nx * -0.24 + ny * 0.37 + nz * 0.9, spc = 0; if (hh > 0.8) { var h2 = hh * hh, h4 = h2 * h2, h8 = h4 * h4; spc = h8 * h8 * h8 * h4 * h2 * 34; }
    var sh = (0.64 + 0.5 * df + 0.16 * (1 - nz) * (1 - nz)) * AO[i], s = D / (D - vz);
    px0 = st.cxx + vx * s * unit; py0 = st.cyy - vy * s * unit; sx[i] = px0; sy[i] = py0; sz[i] = D - vz;
    if (px0 < bx0) bx0 = px0; if (px0 > bx1) bx1 = px0; if (py0 < by0) by0 = py0; if (py0 > by1) by1 = py0;
    var cr = C[i * 3], cg = C[i * 3 + 1], cb = C[i * 3 + 2];
    if (sh < 1) { var mx = 32 / Math.max(cr, cg, cb, 1), si = (sh * 127 + 0.5 | 0) * 33; cr *= SHL[si + (cr * mx + 0.5 | 0)]; cg *= SHL[si + (cg * mx + 0.5 | 0)]; cb *= SHL[si + (cb * mx + 0.5 | 0)]; }
    else { cr *= sh; cg *= sh; cb *= sh; }
    sc[i * 3] = cr + spc; sc[i * 3 + 1] = cg + spc; sc[i * 3 + 2] = cb + spc;
  }
  if (bx0 < st.bx0) st.bx0 = bx0; if (bx1 > st.bx1) st.bx1 = bx1; if (by0 < st.by0) st.by0 = by0; if (by1 > st.by1) st.by1 = by1;
  var I = me.idx, t, nt = I.length;
  for (t = 0; t < nt; t += 3) {
    var i0 = I[t], i1 = I[t + 1], i2 = I[t + 2], x0 = sx[i0], y0 = sy[i0], x1 = sx[i1], y1 = sy[i1], x2 = sx[i2], y2 = sy[i2];
    var area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (area > -1e-6 && area < 1e-6) continue;
    var mnx = Math.max(0, Math.floor(Math.min(x0, x1, x2))), mxx = Math.min(RW - 1, Math.ceil(Math.max(x0, x1, x2)));
    var mny = Math.max(0, Math.floor(Math.min(y0, y1, y2))), mxy = Math.min(RH - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (mnx > mxx || mny > mxy) continue;
    // барицентрические веса линейны по экрану: в каждой строке сразу находим отрезок внутри треугольника и идём только по нему
    var inv = 1 / area, a0 = (y1 - y2) * inv, b0 = (x2 - x1) * inv, c0 = (x1 * y2 - x2 * y1) * inv, a1 = (y2 - y0) * inv, b1 = (x0 - x2) * inv, c1 = (x2 * y0 - x0 * y2) * inv, a2 = -a0 - a1;
    var e0 = a0 ? -1 / a0 : 0, e1 = a1 ? -1 / a1 : 0, e2 = a2 ? -1 / a2 : 0;
    var z2 = sz[i2], dz0 = sz[i0] - z2, dz1 = sz[i1] - z2, dzx = a0 * dz0 + a1 * dz1, j0 = i0 * 3, j1 = i1 * 3, j2 = i2 * 3, px, py;
    for (py = mny; py <= mxy; py++) {
      var q0 = b0 * (py + 0.5) + c0, q1 = b1 * (py + 0.5) + c1, q2 = 1 - q0 - q1, xs = mnx, xe = mxx, xv;
      if (a0 > 0) { xv = q0 * e0 - 0.5; if (xv > xs) xs = xv; } else if (a0 < 0) { xv = q0 * e0 - 0.5; if (xv < xe) xe = xv; } else if (q0 < 0) continue;
      if (a1 > 0) { xv = q1 * e1 - 0.5; if (xv > xs) xs = xv; } else if (a1 < 0) { xv = q1 * e1 - 0.5; if (xv < xe) xe = xv; } else if (q1 < 0) continue;
      if (a2 > 0) { xv = q2 * e2 - 0.5; if (xv > xs) xs = xv; } else if (a2 < 0) { xv = q2 * e2 - 0.5; if (xv < xe) xe = xv; } else if (q2 < 0) continue;
      var pa = Math.ceil(xs - 1e-4), pb = Math.floor(xe + 1e-4); if (pa > pb) continue;
      var kk = py * RW + pa, zz = (a0 * (pa + 0.5) + q0) * dz0 + (a1 * (pa + 0.5) + q1) * dz1 + z2;
      for (px = pa; px <= pb; px++, kk++, zz += dzx) {
        if (zz >= zb[kk]) continue;
        var w0 = a0 * (px + 0.5) + q0, w1 = a1 * (px + 0.5) + q1, w2 = 1 - w0 - w1, k3 = kk * 3; zb[kk] = zz;
        col[k3] = w0 * sc[j0] + w1 * sc[j1] + w2 * sc[j2]; col[k3 + 1] = w0 * sc[j0 + 1] + w1 * sc[j1 + 1] + w2 * sc[j2 + 1]; col[k3 + 2] = w0 * sc[j0 + 2] + w1 * sc[j1 + 2] + w2 * sc[j2 + 2];
      }
    }
  }
}
function setup(canvas, cols, rows, cell) {
  var ss = 2, mk = function (w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  var st = { cols: cols, rows: rows, cell: cell, ss: ss, RW: cols * ss, RH: rows * ss, S: mk(cols, rows), noise: new Float32Array(cols * rows) };
  st.zb = new Float32Array(st.RW * st.RH); st.col = new Float32Array(st.RW * st.RH * 3); st.unit = Math.min(st.RW * 0.3, st.RH * 0.205); st.cyy = st.RH * 0.36;
  var r = mulberry(99), i; for (i = 0; i < st.noise.length; i++) st.noise[i] = r() * 2 - 1;
  st.sc = st.S.getContext('2d'); st.im = st.sc.createImageData(cols, rows);
  canvas.width = cols * cell; canvas.height = rows * cell; st.oc = canvas.getContext('2d');
  var tile = mk(cell, cell), tc = tile.getContext('2d');
  tc.fillStyle = 'rgba(0,0,0,' + (cell < 5 ? 0.26 : 0.42) + ')'; tc.fillRect(cell - 1, 0, 1, cell); tc.fillRect(0, cell - 1, cell, 1);
  tc.fillStyle = 'rgba(0,0,0,' + (cell < 5 ? 0.07 : 0.14) + ')'; tc.fillRect(cell - 2, 1, 1, cell - 2); tc.fillRect(1, cell - 2, cell - 2, 1);
  tc.fillStyle = 'rgba(255,255,255,0.26)'; tc.fillRect(1, 1, Math.max(1, cell - 4), 1); tc.fillRect(1, 1, 1, Math.max(1, cell - 4));
  st.pat = st.oc.createPattern(tile, 'repeat'); canvas.__fa = st; return st;
}
function view(canvas) { return canvas.__view || (canvas.__view = { yaw: 0.2, pitch: 0.56, drag: false, last: null, hold: 0 }); }
function attach(canvas) {
  if (canvas.__att) return; canvas.__att = true; var vw = view(canvas), px = 0, py = 0;
  canvas.style.touchAction = 'pan-y'; canvas.style.cursor = 'grab';
  canvas.addEventListener('pointerdown', function (e) { vw.drag = true; px = e.clientX; py = e.clientY; canvas.style.cursor = 'grabbing'; try { canvas.setPointerCapture(e.pointerId); } catch (x) { } });
  canvas.addEventListener('pointermove', function (e) {
    if (!vw.drag) return; vw.yaw -= (e.clientX - px) * 0.012; vw.pitch = Math.max(0.1, Math.min(1.35, vw.pitch + (e.clientY - py) * 0.008)); px = e.clientX; py = e.clientY; vw.dirty = true;
  });
  var up = function () { vw.drag = false; vw.hold = 1.6; canvas.style.cursor = 'grab'; };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
}
// поворот в осях экрана: a — наклон к зрителю, b — вбок; возвращает матрицу в осях модели (Mᵀ·R·M)
function leanBy(M, a, b) {
  var ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), R = [cb, -sb * ca, sb * sa, sb, cb * ca, -cb * sa, 0, sa, ca], r = [], i, j, k, l;
  for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) { var v = 0; for (k = 0; k < 3; k++) for (l = 0; l < 3; l++) v += M[k * 3 + i] * R[k * 3 + l] * M[l * 3 + j]; r.push(v); }
  return r;
}
// Что где стоит в этот момент: масштаб, поворот, положение каждой детали букета, падающие лепестки. Общая часть для обоих способов рисования.
// st — рабочее состояние с размером кадра RW×RH; сюда же пишутся unit, cxx, cyy, swb и G (сдвиги групп или null).
function scene(st, ms, kind, t, o, vw) {
  var RW = st.RW, RH = st.RH, i;
  var dt = vw.last == null ? 0 : Math.max(0, Math.min(0.1, t - vw.last)); vw.last = t;
  if (!o.still && !vw.drag) { if (vw.hold > 0) vw.hold -= dt; else vw.yaw += dt * 0.34; }
  var fr = FRAME[kind] || FRAME0, asm = o.asm == null ? 1 : o.asm; st.unit = Math.min(RW * fr.uw, RH * fr.uh); st.cyy = RH * fr.cy; st.cxx = RW * 0.5; st.swb = fr.swb;
  var gr = o.grow == null ? 1 : o.grow, rise = fr.lift - (1 - smooth(0, 0.24, gr)) * 6.5, M = rot(o.yaw == null ? vw.yaw : o.yaw, o.pitch == null ? vw.pitch : o.pitch);
  // Сборка букета: детали по очереди прилетают сверху и встают на места над вазой, потом букет опускается в вазу, а ваза поднимается снизу.
  var GRP = ms.plant.groups; st.G = null;
  if (GRP && asm < 0.9995) {
    var ng = GRP.length, GA = st.GA && st.GA.length === ng * 13 ? st.GA : (st.GA = new Float32Array(ng * 13)), low = 1 - smooth(0.78, 0.96, asm), lean = 1 - smooth(0.02, 0.2, asm);
    st.unit *= 1 - 0.12 * low; st.cyy += RH * 0.13 * low; // пока вазы нет, букет ближе к середине экрана
    var flyH = st.cyy / st.unit * 1.25 + 2.5, vdrop = ((RH - st.cyy) / st.unit * 1.25 + 0.5) * low, hov = 0.45 * low + (o.still ? 0 : Math.sin(t * 1.1) * 0.05 * low);
    for (i = 0; i < ng; i++) {
      var G = GRP[i], gk = i * 13, pv = G.pv, ge = 1, r0 = 1, r1 = 0, r2 = 0, r3 = 0, r4 = 1, r5 = 0, r6 = 0, r8 = 1, ox = 0, oy = 0, oz = 0;
      if (G.t === 'fix') { GA[gk] = 0; continue; }
      if (G.t === 'vase') { ox = -vdrop * M[3]; oy = -vdrop * M[4]; oz = -vdrop * M[5]; }
      else {
        if (G.f >= 0) ge = (asm - G.f * 0.67) / 0.11;
        if (ge <= 0) { GA[gk] = 2; continue; }
        oy = hov;
        // первый цветок, пока он один, наклонён к зрителю и вбок и чуть покачивается; в букете выпрямляется
        if (G.f < 0 && lean > 0) {
          var la = (0.3 + (o.still ? 0 : Math.sin(t * 0.7) * 0.03)) * lean, lb = (-0.2 + (o.still ? 0 : Math.sin(t * 0.9 + 1) * 0.035)) * lean, L = leanBy(M, la, lb), px = 0, py = -1.1, pz = 0;
          GA[gk] = 1; for (var li = 0; li < 9; li++) GA[gk + 1 + li] = L[li];
          GA[gk + 10] = px - (L[0] * px + L[1] * py + L[2] * pz); GA[gk + 11] = oy + py - (L[3] * px + L[4] * py + L[5] * pz); GA[gk + 12] = pz - (L[6] * px + L[7] * py + L[8] * pz);
          continue;
        }
        if (ge < 1) {
          var gm = ge - 1, gp = -gm * gm * gm, go = 2.1 * Math.pow(-gm, 1.6), D = G.dr, gq = -(1.9 * gm * gm * gm + 0.9 * gm * gm), ca = Math.cos(G.sp * gq), sa = Math.sin(G.sp * gq), cb = Math.cos(G.tl * gq), sb = Math.sin(G.tl * gq);
          r0 = cb * ca; r1 = -sb; r2 = cb * sa; r3 = sb * ca; r4 = cb; r5 = sb * sa; r6 = -sa; r8 = ca;
          ox = (M[3] * flyH + M[0] * G.sx) * gp + D[0] * go + pv[0] - (r0 * pv[0] + r1 * pv[1] + r2 * pv[2]);
          oy += (M[4] * flyH + M[1] * G.sx) * gp + D[1] * go + pv[1] - (r3 * pv[0] + r4 * pv[1] + r5 * pv[2]);
          oz = (M[5] * flyH + M[2] * G.sx) * gp + D[2] * go + pv[2] - (r6 * pv[0] + r8 * pv[2]);
        }
      }
      GA[gk] = 1; GA[gk + 1] = r0; GA[gk + 2] = r1; GA[gk + 3] = r2; GA[gk + 4] = r3; GA[gk + 5] = r4; GA[gk + 6] = r5; GA[gk + 7] = r6; GA[gk + 8] = 0; GA[gk + 9] = r8; GA[gk + 10] = ox; GA[gk + 11] = oy; GA[gk + 12] = oz;
    }
    st.G = GA;
  }
  // собранный букет при любом наклоне целиком помещается по высоте
  if (GRP && asm > 0.93) {
    var P = ms.plant.p, n = ms.plant.n, stp = Math.max(3, Math.floor(n / 700)), y0 = 1e9, y1 = -1e9, w = smooth(0.93, 1, asm);
    for (i = 0; i < n; i += stp) {
      var X = P[i * 3], Y = P[i * 3 + 1] + rise, Z = P[i * 3 + 2], yy = -(M[3] * X + M[4] * Y + M[5] * Z) * 9 / (9 - (M[6] * X + M[7] * Y + M[8] * Z));
      if (yy < y0) y0 = yy; if (yy > y1) y1 = yy;
    }
    st.unit += (Math.min(st.unit, RH * 0.95 / (y1 - y0)) - st.unit) * w;
    st.cyy += (Math.max(0, RH * 0.025 - st.cyy - y0 * st.unit) + Math.min(0, RH * 0.975 - st.cyy - y1 * st.unit)) * w;
  }
  // осмотр: приближение и сдвиг кадра (panX/panY — в долях ширины и высоты)
  st.unit *= o.zoom || 1; st.cxx += (o.panX || 0) * RW; st.cyy += (o.panY || 0) * RH;
  var sc = { M: M, T: [M[1] * rise, M[4] * rise, M[7] * rise], sway: o.still ? 0 : Math.sin(t * 0.8) * 0.012 * fr.swk * smooth(0.93, 1, asm), gr: gr, fall: [] };
  for (i = 0; gr > 0.93 && i < fr.fall; i++) {
    var s1 = frac(i * 0.618 + 0.13), s2 = frac(i * 0.371 + 0.5);
    sc.fall.push([rot(t * 0.9 * (i % 2 ? 1 : -1) + i * 2, t * 0.7 + i), [(s1 - 0.5) * fr.fw + Math.sin(t * 0.7 + i * 2.1) * 0.15, fr.fy - frac(s2 + t * 0.03 * (0.7 + s1)) * fr.fh, (s2 - 0.5) * 2.4]]);
  }
  return sc;
}
function mesh(kind, lod) { return MESH[kind + lod] || (MESH[kind + lod] = buildMorph(kind, lod)); }
// ---------- запасной способ: рисует процессор ----------
function renderSoft(canvas, kind, t, o) {
  var cols = o.cols || 220, rows = o.rows || 312, cell = o.cell || 4;
  var st = canvas.__fa; if (!st || st.cols !== cols || st.rows !== rows || st.cell !== cell) st = setup(canvas, cols, rows, cell);
  var ms = mesh(kind, o.lod ? 1 : 0), RW = st.RW, RH = st.RH, i, j, sn = scene(st, ms, kind, t, o, view(canvas));
  st.zb.fill(1e9); st.bx0 = st.by0 = 1e9; st.bx1 = st.by1 = -1e9;
  drawMesh(st, ms.plant, sn.M, sn.T, sn.sway, sn.gr);
  st.G = null; canvas.__box = [st.bx0 / RW, st.by0 / RH, st.bx1 / RW, st.by1 / RH];
  for (i = 0; i < sn.fall.length; i++) drawMesh(st, ms.fall, sn.fall[i][0], sn.fall[i][1], 0, 1);
  var zb = st.zb, col = st.col, d = st.im.data, q = 10, ss = st.ss;
  var ci0 = Math.max(0, Math.floor(st.bx0 / ss) - 1), ci1 = Math.min(cols - 1, Math.ceil(st.bx1 / ss) + 1), cj0 = Math.max(0, Math.floor(st.by0 / ss) - 1), cj1 = Math.min(rows - 1, Math.ceil(st.by1 / ss) + 1);
  d.fill(0);
  for (j = cj0; j <= cj1; j++) for (i = ci0; i <= ci1; i++) {
    var cnt = 0, r = 0, g = 0, b = 0, a, c;
    for (a = 0; a < ss; a++) for (c = 0; c < ss; c++) {
      var x = i * ss + c, y = j * ss + a, k = y * RW + x, z = zb[k]; if (z > 1e8) continue;
      var sh = 1;
      // тень от соседних деталей: плавно растёт с перепадом глубины, поэтому без пунктира на рельефе
      if (x > 5 && y > 6) {
        var g1 = (z - zb[k - 3 - 4 * RW] - 0.06) * 9, g2 = (z - zb[k - 5 - 6 * RW] - 0.09) * 7;
        if (g1 > 0) sh *= 1 - 0.22 * (g1 < 1 ? g1 : 1); if (g2 > 0) sh *= 1 - 0.16 * (g2 < 1 ? g2 : 1);
      }
      if (x < RW - 1 && y < RH - 1 && zb[k + 1 + RW] < z - 0.12) sh *= 0.9;
      cnt++; r += col[k * 3] * sh; g += col[k * 3 + 1] * sh; b += col[k * 3 + 2] * sh;
    }
    var o4 = (j * cols + i) * 4;
    if (cnt * 2 < ss * ss) { d[o4 + 3] = 0; continue; }
    var nz = (1 + st.noise[j * cols + i] * 0.055) / cnt;
    r *= nz; g *= nz; b *= nz; var lu = (r + g + b) / 3; r = lu + (r - lu) * 1.22; g = lu + (g - lu) * 1.22; b = lu + (b - lu) * 1.22;
    d[o4] = Math.max(0, Math.min(255, Math.round(r * 1.06 / q) * q)); d[o4 + 1] = Math.max(0, Math.min(255, Math.round(g * 1.06 / q) * q)); d[o4 + 2] = Math.max(0, Math.min(255, Math.round(b * 1.06 / q) * q)); d[o4 + 3] = 255;
  }
  var pass, e, C4 = cols * 4, nb = [-4, 4, -C4, C4, -C4 - 4, -C4 + 4, C4 - 4, C4 + 4];
  for (pass = 0; pass < 3; pass++) for (j = Math.max(1, cj0); j <= Math.min(rows - 2, cj1); j++) for (i = Math.max(1, ci0); i <= Math.min(cols - 2, ci1); i++) {
    var h4 = (j * cols + i) * 4; if (d[h4 + 3]) continue;
    var hc = 0, hr = 0, hg = 0, hb = 0;
    for (e = 0; e < 8; e++) if (d[h4 + nb[e] + 3] === 255) { hc++; hr += d[h4 + nb[e]]; hg += d[h4 + nb[e] + 1]; hb += d[h4 + nb[e] + 2]; }
    if (hc >= 5) { d[h4] = hr / hc * 0.88; d[h4 + 1] = hg / hc * 0.88; d[h4 + 2] = hb / hc * 0.88; d[h4 + 3] = 255; }
  }
  st.sc.putImageData(st.im, 0, 0);
  var oc = st.oc; oc.globalCompositeOperation = 'source-over'; oc.clearRect(0, 0, canvas.width, canvas.height);
  oc.imageSmoothingEnabled = false; oc.drawImage(st.S, 0, 0, canvas.width, canvas.height);
  oc.globalCompositeOperation = 'source-atop'; oc.fillStyle = st.pat; oc.fillRect(0, 0, canvas.width, canvas.height);
  oc.globalCompositeOperation = 'source-over';
}
// ---------- основной способ: рисует видеокарта (WebGL2) ----------
// Три шага: 1) модель в кадр cols·ss × rows·ss с глубиной; 2) одна бусина = среднее по ss×ss точкам, тени, насыщенность, ступени цвета;
// 3) заливка мелких дыр и вывод бусин с фаской на экран.
var VS1 = `#version 300 es
precision highp float;
layout(location=0) in vec3 aP; layout(location=1) in vec3 aP0; layout(location=2) in vec3 aN; layout(location=3) in vec3 aN0;
layout(location=4) in vec4 aC; layout(location=5) in vec2 aW; layout(location=6) in float aG;
uniform mat3 uM; uniform vec3 uT; uniform vec4 uF; uniform vec4 uS; uniform float uSwb; uniform int uNG; uniform vec4 uG[144];
out vec3 vN; out vec4 vC;
void main() {
  float e = uS.y >= aW.y ? 1.0 : smoothstep(aW.x, aW.y, uS.y);
  vec3 p = mix(aP0, aP, e), n = mix(aN0, aN, e);
  if (uNG > 0) {
    int k = int(aG + 0.5) * 3; vec4 a = uG[k], b = uG[k + 1], c = uG[k + 2];
    if (dot(a.xyz, a.xyz) < 0.1) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vN = vec3(0.0); vC = vec4(0.0); return; }
    p = vec3(dot(a, vec4(p, 1.0)), dot(b, vec4(p, 1.0)), dot(c, vec4(p, 1.0))); n = vec3(dot(a.xyz, n), dot(b.xyz, n), dot(c.xyz, n));
  }
  p.x += uS.x * max(0.0, p.y + uSwb);
  vec3 v = p * uM + uT; vN = n * uM; vC = vec4(aC.rgb, aC.a * 2.0);
  float w = 9.0 - v.z, k9 = 9.0 / w * uS.z;
  vec2 q = vec2(uF.x + v.x * k9, uF.y - v.y * k9) / uF.zw * 2.0 - 1.0;
  gl_Position = vec4(q * w, (31.0 * w - 60.0) / 29.0, w);
}`;
var FS1 = `#version 300 es
precision highp float;
in vec3 vN; in vec4 vC; out vec4 o;
void main() {
  vec3 n = normalize(vN); if (n.z < 0.0) n = -n;
  float df = max(0.0, dot(n, vec3(-0.43, 0.67, 0.6))), hh = max(0.0, dot(n, vec3(-0.24, 0.37, 0.9)));
  float sh = (0.64 + 0.5 * df + 0.16 * (1.0 - n.z) * (1.0 - n.z)) * vC.a; vec3 c = vC.rgb;
  if (sh < 1.0) c *= pow(vec3(max(sh, 0.02)), 1.8 - 0.8 * c / max(max(c.r, c.g), max(c.b, 0.004))); else c *= sh;
  o = vec4((c + pow(hh, 30.0) * 0.133) / 1.5, 1.0);
}`;
var VS2 = `#version 300 es
void main() { gl_Position = vec4(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0, 0.0, 1.0); }`;
var FS2 = `#version 300 es
precision highp float;
uniform sampler2D uC; uniform highp sampler2D uD; uniform int uSS; out vec4 o;
float dist(ivec2 p) { return 60.0 / (31.0 - (texelFetch(uD, clamp(p, ivec2(0), textureSize(uD, 0) - 1), 0).r * 2.0 - 1.0) * 29.0); }
float hash(uvec2 p) { uint h = p.x * 374761393u + p.y * 668265263u; h = (h ^ (h >> 13)) * 1274126177u; return float((h ^ (h >> 16)) & 65535u) / 65535.0; }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy); float cnt = 0.0, K = float(uSS) * 0.5; vec3 s = vec3(0.0);
  ivec2 o1 = ivec2(round(vec2(3.0, 4.0) * K)), o2 = ivec2(round(vec2(5.0, 6.0) * K)), o3 = ivec2(round(vec2(K)));
  for (int a = 0; a < uSS; a++) for (int b = 0; b < uSS; b++) {
    ivec2 p = c * uSS + ivec2(b, a); float z = dist(p); if (z > 28.0) continue;
    float sh = (1.0 - 0.22 * clamp((z - dist(p - o1) - 0.06) * 9.0, 0.0, 1.0)) * (1.0 - 0.16 * clamp((z - dist(p - o2) - 0.09) * 7.0, 0.0, 1.0));
    if (dist(p + o3) < z - 0.12) sh *= 0.9;
    cnt += 1.0; s += texelFetch(uC, p, 0).rgb * sh;
  }
  if (cnt * 2.0 < float(uSS * uSS)) { o = vec4(0.0); return; }
  s *= 1.5 * (1.0 + (hash(uvec2(c)) * 2.0 - 1.0) * 0.045) / cnt;
  float lu = (s.r + s.g + s.b) / 3.0; s = lu + (s - lu) * 1.34;
  o = vec4(clamp(round(s * 1.06 * 25.5) / 25.5, 0.0, 1.0), 1.0);
}`;
var FS3 = `#version 300 es
precision highp float;
uniform sampler2D uA; out vec4 o;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), m = textureSize(uA, 0) - 1; o = texelFetch(uA, c, 0); if (o.a > 0.5) return;
  vec4 s = vec4(0.0);
  for (int a = -1; a < 2; a++) for (int b = -1; b < 2; b++) s += texelFetch(uA, clamp(c + ivec2(b, a), ivec2(0), m), 0);
  o = s.a > 4.5 ? vec4(s.rgb / s.a * 0.88, 1.0) : vec4(0.0);
}`;
var FS4 = `#version 300 es
precision highp float;
uniform sampler2D uA; uniform ivec2 uR; out vec4 o;
void main() {
  ivec2 p = ivec2(int(gl_FragCoord.x), uR.y * uR.x - 1 - int(gl_FragCoord.y)), l = p % uR.x; int e = uR.x - 1;
  vec4 c = texelFetch(uA, p / uR.x, 0); if (c.a < 0.5) { o = vec4(0.0); return; }
  float k = uR.x < 5 ? 0.26 : 0.34;
  if (l.x == e || l.y == e) c.rgb *= 1.0 - k;
  else if (l.x == e - 1 || l.y == e - 1) c.rgb *= 0.92;
  else if ((l.x == 1 || l.y == 1) && e > 2) c.rgb = mix(c.rgb, vec3(1.0), 0.2);
  o = vec4(c.rgb, 1.0);
}`;
function glInit(canvas) {
  var gl = null; try { gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, premultipliedAlpha: true, failIfMajorPerformanceCaveat: true }); } catch (e) { }
  if (!gl) return null;
  var G = { gl: gl, mesh: {}, RW: 0, RH: 0 };
  var prog = function (vs, fs, names) {
    var p = gl.createProgram();
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(function (q) { var h = gl.createShader(q[0]); gl.shaderSource(h, q[1]); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); });
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
    var r = { p: p }; names.forEach(function (n) { r[n] = gl.getUniformLocation(p, n); }); return r;
  };
  G.p1 = prog(VS1, FS1, ['uM', 'uT', 'uF', 'uS', 'uSwb', 'uNG', 'uG']); G.p2 = prog(VS2, FS2, ['uC', 'uD', 'uSS']); G.p3 = prog(VS2, FS3, ['uA']); G.p4 = prog(VS2, FS4, ['uA', 'uR']);
  G.empty = gl.createVertexArray();
  // видеокарта может сбросить память (сон, смена вкладки на телефоне) — тогда собираем всё заново
  if (!canvas.__lost) { canvas.__lost = true; canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); canvas.__gl = 'lost'; }); canvas.addEventListener('webglcontextrestored', function () { canvas.__gl = undefined; }); }
  return G;
}
function glMesh(G, me) {
  var gl = G.gl, v = gl.createVertexArray(), n = me.n, i, c = new Uint8Array(n * 4);
  for (i = 0; i < n; i++) { c[i * 4] = Math.min(255, me.c[i * 3]); c[i * 4 + 1] = Math.min(255, me.c[i * 3 + 1]); c[i * 4 + 2] = Math.min(255, me.c[i * 3 + 2]); c[i * 4 + 3] = Math.min(255, me.ao[i] * 127.5); }
  var w = new Float32Array(n * 2); for (i = 0; i < n; i++) { w[i * 2] = me.ta[i]; w[i * 2 + 1] = me.tb[i]; }
  var nb = function (a) { var r = new Int8Array(n * 4); for (var i = 0; i < n; i++) { r[i * 4] = a[i * 3] * 127; r[i * 4 + 1] = a[i * 3 + 1] * 127; r[i * 4 + 2] = a[i * 3 + 2] * 127; } return r; };
  gl.bindVertexArray(v);
  [[me.p, 3, gl.FLOAT, false, 0], [me.p0 || me.p, 3, gl.FLOAT, false, 0], [nb(me.nr), 3, gl.BYTE, true, 4], [nb(me.n0 || me.nr), 3, gl.BYTE, true, 4], [c, 4, gl.UNSIGNED_BYTE, true, 0], [w, 2, gl.FLOAT, false, 0], [me.gi, 1, gl.UNSIGNED_BYTE, false, 0]].forEach(function (q, i) {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, q[0], gl.STATIC_DRAW); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, q[1], q[2], q[3], q[4], 0);
  });
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, me.idx, gl.STATIC_DRAW); gl.bindVertexArray(null);
  return { v: v, n: me.idx.length };
}
function glSize(G, canvas, cols, rows, cell) {
  var gl = G.gl, ss = 3; canvas.width = cols * cell; canvas.height = rows * cell; G.cols = cols; G.rows = rows; G.cell = cell; G.ss = ss; G.RW = cols * ss; G.RH = rows * ss;
  (G.old || []).forEach(function (x) { gl.deleteTexture(x.t); gl.deleteTexture(x.d); gl.deleteFramebuffer(x.f); });
  var tex = function (w, h, a, b, c) { var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, a, w, h, 0, b, c, null); [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach(function (k) { gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); }); [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(function (k) { gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE); }); return t; };
  var target = function (w, h, dep) {
    var x = { t: tex(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE), d: dep ? tex(w, h, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT) : null, f: gl.createFramebuffer() };
    gl.bindFramebuffer(gl.FRAMEBUFFER, x.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x.t, 0); if (dep) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, x.d, 0); return x;
  };
  G.big = target(G.RW, G.RH, true); G.a = target(cols, rows); G.b = target(cols, rows); G.old = [G.big, G.a, G.b];
}
// рамка модели на экране по редкой выборке точек (доли 0..1)
function boxOf(G, me, sn) {
  var P = me.p, M = sn.M, T = sn.T, st = Math.max(1, Math.floor(me.n / 700)), x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (var i = 0; i < me.n; i += st) {
    var x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], k = 9 / (9 - (M[6] * x + M[7] * y + M[8] * z + T[2])) * G.unit, sx = G.cxx + (M[0] * x + M[1] * y + M[2] * z + T[0]) * k, sy = G.cyy - (M[3] * x + M[4] * y + M[5] * z + T[1]) * k;
    if (sx < x0) x0 = sx; if (sx > x1) x1 = sx; if (sy < y0) y0 = sy; if (sy > y1) y1 = sy;
  }
  return [x0 / G.RW, y0 / G.RH, x1 / G.RW, y1 / G.RH];
}
function renderGL(G, canvas, kind, t, o) {
  var gl = G.gl, cols = o.cols || 220, rows = o.rows || 312, cell = o.cell || 4, lod = o.lod ? 1 : 2, ms = mesh(kind, lod), key = kind + lod, i, k;
  if (G.cols !== cols || G.rows !== rows || G.cell !== cell) glSize(G, canvas, cols, rows, cell);
  var gm = G.mesh[key] || (G.mesh[key] = { plant: glMesh(G, ms.plant), fall: glMesh(G, ms.fall) }), sn = scene(G, ms, kind, t, o, view(canvas)), p = G.p1, GA = G.G;
  canvas.__box = boxOf(G, ms.plant, sn);
  gl.bindFramebuffer(gl.FRAMEBUFFER, G.big.f); gl.viewport(0, 0, G.RW, G.RH); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(true); gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.useProgram(p.p); gl.uniform4f(p.uF, G.cxx, G.cyy, G.RW, G.RH); gl.uniform1f(p.uSwb, G.swb); gl.uniform1i(p.uNG, GA ? 1 : 0);
  if (GA) {
    var U = G.U || (G.U = new Float32Array(144 * 4)); U.fill(0);
    for (i = 0; i < GA.length / 13; i++) {
      k = i * 13; if (GA[k] === 2) continue; var q = i * 12, on = GA[k] === 1;
      if (on) { U[q] = GA[k + 1]; U[q + 1] = GA[k + 2]; U[q + 2] = GA[k + 3]; U[q + 3] = GA[k + 10]; U[q + 4] = GA[k + 4]; U[q + 5] = GA[k + 5]; U[q + 6] = GA[k + 6]; U[q + 7] = GA[k + 11]; U[q + 8] = GA[k + 7]; U[q + 9] = GA[k + 8]; U[q + 10] = GA[k + 9]; U[q + 11] = GA[k + 12]; }
      else U[q] = U[q + 5] = U[q + 10] = 1;
    }
    gl.uniform4fv(p.uG, U);
  }
  // rot() хранит матрицу по строкам, в шейдере умножаем вектор слева — получается то же самое
  var draw = function (m, M, T, sway, gr) { gl.uniformMatrix3fv(p.uM, false, M); gl.uniform3fv(p.uT, T); gl.uniform4f(p.uS, sway, gr, G.unit, 0); gl.bindVertexArray(m.v); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0); };
  draw(gm.plant, sn.M, sn.T, sn.sway, sn.gr); gl.uniform1i(p.uNG, 0); G.G = null;
  for (i = 0; i < sn.fall.length; i++) draw(gm.fall, sn.fall[i][0], sn.fall[i][1], 0, 1);
  gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(G.empty);
  var pass = function (pr, to, w, h, a, b) { gl.bindFramebuffer(gl.FRAMEBUFFER, to); gl.viewport(0, 0, w, h); gl.useProgram(pr.p); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, b || null); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, a); };
  pass(G.p2, G.a.f, cols, rows, G.big.t, G.big.d); gl.uniform1i(G.p2.uC, 0); gl.uniform1i(G.p2.uD, 1); gl.uniform1i(G.p2.uSS, G.ss); gl.drawArrays(gl.TRIANGLES, 0, 3);
  pass(G.p3, G.b.f, cols, rows, G.a.t); gl.uniform1i(G.p3.uA, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
  pass(G.p3, G.a.f, cols, rows, G.b.t); gl.uniform1i(G.p3.uA, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
  pass(G.p4, null, canvas.width, canvas.height, G.a.t); gl.uniform1i(G.p4.uA, 0); gl.uniform2i(G.p4.uR, cell, rows); gl.drawArrays(gl.TRIANGLES, 0, 3);
}
function render(canvas, kind, t, o) {
  o = o || {}; if (canvas.__gl === undefined) canvas.__gl = canvas.__fa || o.soft ? null : glInit(canvas);
  if (canvas.__gl === 'lost') return; if (canvas.__gl) renderGL(canvas.__gl, canvas, kind, t, o); else renderSoft(canvas, kind, t, o);
}
// рисует ли видеокарта (от этого зависит, какую подробность может просить страница); проверка на отдельном маленьком холсте
function gpu() { if (gpu.v == null) { try { var c = document.createElement('canvas'), g = c.getContext('webgl2', { failIfMajorPerformanceCaveat: true }); gpu.v = !!g; if (g && g.getExtension('WEBGL_lose_context')) g.getExtension('WEBGL_lose_context').loseContext(); } catch (e) { gpu.v = false; } } return gpu.v; }
var FA = { render: render, attach: attach, view: view, gpu: gpu, box: function (canvas) { return canvas.__box; } };
return FA;

})();
