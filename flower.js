// Движок цветка: 3D-модель, свой растеризатор и вид «алмазная мозаика». Без библиотек.
// Использование: FlowerArt.render(canvas, 'bouquet' | 'peony', секунды, { asm: 0..1, grow: 0..1, yaw, pitch, cols, rows, cell, still })
// asm — насколько картинка собрана из бусин (0 — россыпь, 1 — готово), grow — насколько раскрыты цветы.
window.FlowerArt = (function () {
// Тело функции: 3D-модели цветов (лепестки = изогнутые поверхности), свой растеризатор и мозаика. Возвращает FA.
var TAU = Math.PI * 2, DEG = Math.PI / 180;
function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function frac(x) { return x - Math.floor(x); }
function smooth(a, b, x) { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); }
function lerp3(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

// ---------- сетка ----------
function newMesh() { return { p: [], n: [], c: [], ao: [], idx: [], ta: [], tb: [], win: [0, 0.001] }; }
function addGrid(m, nu, nv, pos, col) {
  var base = m.p.length / 3, i, j, P = [], q, c;
  for (i = 0; i <= nu; i++) for (j = 0; j <= nv; j++) {
    q = pos(i / nu, -1 + 2 * j / nv); P.push(q); m.p.push(q[0], q[1], q[2]);
    c = col(i / nu, -1 + 2 * j / nv); m.c.push(c[0], c[1], c[2]); m.ao.push(c[3] == null ? 1 : c[3]); m.ta.push(m.win[0]); m.tb.push(m.win[1]);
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
function bake(m) { return { n: m.p.length / 3, p: new Float32Array(m.p), nr: new Float32Array(m.n), c: new Float32Array(m.c), ao: new Float32Array(m.ao), ta: new Float32Array(m.ta), tb: new Float32Array(m.tb), idx: new Uint32Array(m.idx) }; }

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
function addPetal(m, o) { addGrid(m, o.nu || 10, o.nv || 8, function (u, v) { return petalPos(o, u, v); }, function (u, v) { return petalCol(o, u, v); }); }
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
        c0: P.c0, c1: lerp3(P.c1, P.c2, 0.4 * (1 - f) + tint * 0.2), c2: lerp3(P.c2, P.rim, 0.3 * (1 - f) + tint * 0.2), midAt: 0.45, rimC: P.rim, rimAmt: 0.45, ao0: 0.55, X: X, nu: o.nu || 14, nv: o.nv || 12, streak: 0.13, veinAmt: 0.03
      };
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
    addTube(m, line(bs, tip), function (u) { return (u > 0.7 ? 0.034 : 0.011) * sr * (pose ? 1 : 0.3); }, function (u) { var c = u > 0.7 ? lerp3([236, 164, 28], [255, 236, 150], (u - 0.7) / 0.3) : [214, 196, 112]; c[3] = 0.7 + 0.4 * u; return c; }, 5, 4);
  }
  for (i = 0; i < 5; i++) addTube(m, line(X([Math.cos(i * 1.257) * 0.05, 0.05, Math.sin(i * 1.257) * 0.05]), X([Math.cos(i * 1.257) * 0.09, pose ? 0.4 : 0.15, Math.sin(i * 1.257) * 0.09])), function (u) { return 0.05 * s * Math.sin(Math.PI * (0.15 + 0.8 * u)) * (pose ? 1 : 0.4); }, function (u) { var c = lerp3([150, 190, 96], [226, 120, 150], u * u); c[3] = 1; return c; }, 5, 5);
  m.win = [0.38, 0.72];
  for (i = 0; i < 5; i++) { var sp0 = leafO(g, i * TAU / 5 + 0.4, 0.56, 0.3, pose ? 100 : 62, pose ? 25 : -110, X); sp0.r0 = 0.05; sp0.y0 = -0.07; sp0.wrap = pose ? 0 : 1; if (o.nu) { sp0.nu = 10; sp0.nv = 6; } addPetal(m, sp0); }
  return drops;
}

function build(kind, pose) {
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
    // Букет: семь пионов куполом, три бутона, воротник из листьев; стебли сходятся в перевязке с лентой.
    var PALS = [PINK, { c0: [232, 104, 142], c1: [255, 178, 202], c2: [255, 216, 226], rim: [255, 240, 244] },
      { c0: [112, 10, 66], c1: [204, 44, 122], c2: [238, 112, 170], rim: [255, 184, 216] }, { c0: [222, 54, 74], c1: [255, 122, 120], c2: [255, 180, 168], rim: [255, 224, 212] }];
    var K = [0, -2.35, 0], O = [0, -1.0, 0], bdrops = [];
    // ставит деталь в точку H, осью вдоль dr, с масштабом s
    var place = function (H, dr, s) {
      var xl = Math.sqrt(dr[0] * dr[0] + dr[1] * dr[1]), xa = xl < 1e-3 ? [1, 0, 0] : [dr[1] / xl, -dr[0] / xl, 0];
      var za = [xa[1] * dr[2] - xa[2] * dr[1], xa[2] * dr[0] - xa[0] * dr[2], xa[0] * dr[1] - xa[1] * dr[0]];
      return function (p) { return [H[0] + s * (p[0] * xa[0] + p[1] * dr[0] + p[2] * za[0]), H[1] + s * (p[0] * xa[1] + p[1] * dr[1] + p[2] * za[1]), H[2] + s * (p[0] * xa[2] + p[1] * dr[2] + p[2] * za[2])]; };
    };
    // стебель от среза внизу через перевязку K к точке H
    var stemTo = function (az, sb, H, rad, n) {
      var A = [-0.75 * sb * Math.cos(az) + (rnd() - 0.5) * 0.12, -3.75 - rnd() * 0.35, -0.75 * sb * Math.sin(az) + (rnd() - 0.5) * 0.12];
      var Ki = [K[0] + 0.09 * Math.cos(az + 2.2), K[1], K[2] + 0.09 * Math.sin(az + 2.2)];
      addTube(m, quad(A, [2 * Ki[0] - 0.5 * (A[0] + H[0]), 2 * Ki[1] - 0.5 * (A[1] + H[1]), 2 * Ki[2] - 0.5 * (A[2] + H[2])], H), rad, stemCol, n, 5);
    };
    // цветок: [азимут, наклон от вертикали°, размер, палитра]
    var fls = [[0.6, 7, 0.68, 0], [0.26, 43, 0.63, 1], [1.31, 41, 0.6, 2], [2.36, 44, 0.64, 0], [3.4, 42, 0.61, 3], [4.45, 43, 0.63, 1], [5.5, 41, 0.61, 2]];
    for (k = 0; k < fls.length; k++) {
      var F = fls[k], sb = Math.sin(F[1] * DEG), dr = [sb * Math.cos(F[0]), Math.cos(F[1] * DEG), sb * Math.sin(F[0])], H = [O[0] + 1.8 * dr[0], O[1] + 1.8 * dr[1], O[2] + 1.8 * dr[2]];
      m.win = [0, 0.001]; stemTo(F[0], sb, H, 0.042, 16);
      bdrops = bdrops.concat(peonyHead(m, g, rnd, pose, place(H, dr, F[2]), { P: PALS[F[3]], s: F[2], den: 0.76, nu: 8, nv: 6, stamens: 34, stR: 1.7, dew: 0.05 }));
    }
    m.win = [0, 0.001];
    for (k = 0; k < 3; k++) {
      var az = 0.79 + k * 2.094, db = [Math.sin(58 * DEG) * Math.cos(az), Math.cos(58 * DEG), Math.sin(58 * DEG) * Math.sin(az)], Hb = [O[0] + 2.0 * db[0], O[1] + 2.0 * db[1], O[2] + 2.0 * db[2]], Xb = place(Hb, db, 0.85), Pb = PALS[k === 1 ? 2 : 0];
      stemTo(az, 0.85, Hb, 0.03, 14);
      for (i = 0; i < 7; i++) addPetal(m, {
        phi: i * 2.4, L: 0.36 + (i % 2) * 0.04, W: 0.42, th0: 42 * DEG, curl: -112 * DEG, cup: 0.2, wrap: 1, r0: 0.03, y0: 0, shape: 'round',
        c0: Pb.c0, c1: Pb.c1, c2: Pb.c2, midAt: 0.5, rimC: Pb.rim, rimAmt: 0.4, ao0: 0.7, X: Xb, nu: 8, nv: 6
      });
      for (i = 0; i < 5; i++) { var sq = leafO(g, i * TAU / 5 + 0.3, 0.3, 0.2, 55, -75, Xb); sq.nu = 8; sq.nv = 5; addPetal(m, sq); }
    }
    for (k = 0; k < 8; k++) {
      var la = k * 0.785 + 0.14 + (rnd() - 0.5) * 0.2, Xl = shift([0.26 * Math.cos(la), -0.9, 0.26 * Math.sin(la)]), LL = 1.75 + rnd() * 0.3, lt = 60 + rnd() * 10;
      [[-0.6, 0.8, 1, 6], [0.6, 0.8, 1, 6], [0, 1, 1.05, 0]].forEach(function (q) { var lo = leafO(g, la + q[0], LL * q[1], 0.6 * q[2], lt + q[3], 30, Xl); lo.nu = 14; lo.nv = 8; addPetal(m, lo); });
      if (k % 2) bdrops.push(petalPos(leafO(g, la, LL, 0.63, lt, 30, Xl), 0.5 + rnd() * 0.3, (rnd() - 0.5) * 0.8));
    }
    // листья-заполнители между цветами, смотрят вверх
    for (k = 0; k < 6; k++) { var fa = 0.78 + k * 1.047, fo = leafO(g, fa, 1.45 + rnd() * 0.2, 0.52, 30 + rnd() * 6, 26, shift([0.2 * Math.cos(fa), -0.95, 0.2 * Math.sin(fa)])); fo.nu = 14; fo.nv = 8; addPetal(m, fo); }
    var RB = [[214, 150, 170], [244, 200, 214], [255, 232, 238]];
    addGrid(m, 26, 5, function (u, v) { var an = TAU * u, gg = Math.PI * v, rr = 0.2 + 0.03 * Math.cos(gg); return [K[0] + rr * Math.cos(an), K[1] + 0.11 * Math.sin(gg), K[2] + rr * Math.sin(an)]; },
      function (u, v) { var c = lerp3(RB[0], RB[2], 0.5 + 0.5 * Math.sin(v * Math.PI)); c[3] = 1; return c; });
    var Bk = [K[0], K[1], K[2] + 0.22], Xr = shift(Bk);
    [[0.25, 0.5, 0.34, 72, -70, 'round'], [Math.PI - 0.25, 0.5, 0.34, 72, -70, 'round'], [0.9, 0.95, 0.2, 148, 16, 'point'], [Math.PI - 0.9, 0.85, 0.2, 152, 14, 'point']].forEach(function (q) {
      addPetal(m, { phi: q[0], L: q[1], W: q[2], th0: q[3] * DEG, curl: q[4] * DEG, cup: 0.5, wrap: 0, r0: 0.03, y0: 0, shape: q[5], c0: RB[0], c1: RB[1], c2: RB[2], midAt: 0.5, ao0: 0.85, veinAmt: 0, X: Xr, nu: 10, nv: 5 });
    });
    addSphere(m, Bk, 0.085, flat(RB[1], 1));
    m.win = [0.9, 1];
    for (i = 0; i < bdrops.length; i++) addSphere(m, bdrops[i], (0.03 + rnd() * 0.012) * (pose ? 1 : 0.02), flat([238, 246, 255], 1.35));
    m.win = [0, 0.001];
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
function buildMorph(kind) { var a = build(kind, 1), b = build(kind, 0); a.plant.p0 = b.plant.p; a.plant.n0 = b.plant.nr; return a; }

// ---------- рендер ----------
var MESH = {};
// Кадр: uw/uh — размер единицы модели в долях ширины/высоты, cy — где по высоте ноль модели, lift — подъём модели;
// fall — сколько лепестков падает, fy/fh/fw — откуда, как далеко и как широко.
var FRAME0 = { uw: 0.3, uh: 0.205, cy: 0.36, lift: 0, fall: 9, fy: 1.3, fh: 5.4, fw: 3.4 };
var FRAME = { bouquet: { uw: 0.18, uh: 0.155, cy: 0.5, lift: 1.3, fall: 12, fy: 3.5, fh: 7.2, fw: 4.8 } };
var LX = -0.43, LY = 0.67, LZ = 0.6;
function rot(yaw, pitch) {
  var cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  return [cy, 0, sy, sy * sp, cp, -cy * sp, -sy * cp, sp, cy * cp];
}
function drawMesh(st, me, M, T, sway, gr) {
  var n = me.n, P = me.p, Nn = me.nr, C = me.c, AO = me.ao, P0 = me.p0, N0 = me.n0, TA = me.ta, TB = me.tb, i, RW = st.RW, RH = st.RH, zb = st.zb, col = st.col, D = 9, unit = st.unit;
  if (!st.sx || st.sx.length < n) { st.sx = new Float32Array(n); st.sy = new Float32Array(n); st.sz = new Float32Array(n); st.sc3 = new Float32Array(n * 3); }
  var sx = st.sx, sy = st.sy, sz = st.sz, sc = st.sc3;
  for (i = 0; i < n; i++) {
    var x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], a = Nn[i * 3], b = Nn[i * 3 + 1], c = Nn[i * 3 + 2];
    if (P0 && gr < TB[i]) {
      var e = smooth(TA[i], TB[i], gr), f = 1 - e;
      x = P0[i * 3] * f + x * e; y = P0[i * 3 + 1] * f + y * e; z = P0[i * 3 + 2] * f + z * e;
      a = N0[i * 3] * f + a * e; b = N0[i * 3 + 1] * f + b * e; c = N0[i * 3 + 2] * f + c * e;
      var ln = Math.sqrt(a * a + b * b + c * c) || 1; a /= ln; b /= ln; c /= ln;
    }
    if (sway) x += sway * (y + 6);
    var vx = M[0] * x + M[1] * y + M[2] * z + T[0], vy = M[3] * x + M[4] * y + M[5] * z + T[1], vz = M[6] * x + M[7] * y + M[8] * z + T[2];
    var nx = M[0] * a + M[1] * b + M[2] * c, ny = M[3] * a + M[4] * b + M[5] * c, nz = M[6] * a + M[7] * b + M[8] * c;
    if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    var df = nx * LX + ny * LY + nz * LZ; if (df < 0) df = 0;
    var hh = nx * -0.24 + ny * 0.37 + nz * 0.9; var spc = hh > 0 ? Math.pow(hh, 30) * 34 : 0;
    var sh = (0.64 + 0.5 * df + 0.16 * (1 - nz) * (1 - nz)) * AO[i], s = D / (D - vz);
    sx[i] = RW * 0.5 + vx * s * unit; sy[i] = st.cyy - vy * s * unit; sz[i] = D - vz;
    var cr = C[i * 3], cg = C[i * 3 + 1], cb = C[i * 3 + 2];
    if (sh < 1) { var mx = Math.max(cr, cg, cb, 1), ls = Math.log(Math.max(sh, 0.02)); cr *= Math.exp(ls * (1.8 - 0.8 * cr / mx)); cg *= Math.exp(ls * (1.8 - 0.8 * cg / mx)); cb *= Math.exp(ls * (1.8 - 0.8 * cb / mx)); }
    else { cr *= sh; cg *= sh; cb *= sh; }
    sc[i * 3] = cr + spc; sc[i * 3 + 1] = cg + spc; sc[i * 3 + 2] = cb + spc;
  }
  var I = me.idx, t, nt = I.length;
  for (t = 0; t < nt; t += 3) {
    var i0 = I[t], i1 = I[t + 1], i2 = I[t + 2], x0 = sx[i0], y0 = sy[i0], x1 = sx[i1], y1 = sy[i1], x2 = sx[i2], y2 = sy[i2];
    var area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (area > -1e-6 && area < 1e-6) continue;
    var mnx = Math.max(0, Math.floor(Math.min(x0, x1, x2))), mxx = Math.min(RW - 1, Math.ceil(Math.max(x0, x1, x2)));
    var mny = Math.max(0, Math.floor(Math.min(y0, y1, y2))), mxy = Math.min(RH - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (mnx > mxx || mny > mxy) continue;
    var inv = 1 / area, z0 = sz[i0], z1 = sz[i1], z2 = sz[i2], px, py;
    for (py = mny; py <= mxy; py++) for (px = mnx; px <= mxx; px++) {
      var X = px + 0.5, Y = py + 0.5;
      var w0 = ((x1 - X) * (y2 - Y) - (x2 - X) * (y1 - Y)) * inv; if (w0 < 0) continue;
      var w1 = ((x2 - X) * (y0 - Y) - (x0 - X) * (y2 - Y)) * inv; if (w1 < 0) continue;
      var w2 = 1 - w0 - w1; if (w2 < 0) continue;
      var zz = w0 * z0 + w1 * z1 + w2 * z2, kk = py * RW + px; if (zz >= zb[kk]) continue;
      zb[kk] = zz; col[kk * 3] = w0 * sc[i0 * 3] + w1 * sc[i1 * 3] + w2 * sc[i2 * 3];
      col[kk * 3 + 1] = w0 * sc[i0 * 3 + 1] + w1 * sc[i1 * 3 + 1] + w2 * sc[i2 * 3 + 1]; col[kk * 3 + 2] = w0 * sc[i0 * 3 + 2] + w1 * sc[i1 * 3 + 2] + w2 * sc[i2 * 3 + 2];
    }
  }
}
function setup(canvas, cols, rows, cell) {
  var ss = 2, mk = function (w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  var st = { cols: cols, rows: rows, cell: cell, ss: ss, RW: cols * ss, RH: rows * ss, S: mk(cols, rows), noise: new Float32Array(cols * rows), noise2: new Float32Array(cols * rows) };
  st.zb = new Float32Array(st.RW * st.RH); st.col = new Float32Array(st.RW * st.RH * 3); st.unit = Math.min(st.RW * 0.3, st.RH * 0.205); st.cyy = st.RH * 0.36;
  var r = mulberry(99), i; for (i = 0; i < st.noise.length; i++) { st.noise[i] = r() * 2 - 1; st.noise2[i] = r() * 2 - 1; }
  st.sc = st.S.getContext('2d'); st.im = st.sc.createImageData(cols, rows); st.im2 = st.sc.createImageData(cols, rows);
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
function render(canvas, kind, t, o) {
  o = o || {}; var cols = o.cols || 220, rows = o.rows || 312, cell = o.cell || 4;
  var st = canvas.__fa; if (!st || st.cols !== cols || st.rows !== rows || st.cell !== cell) st = setup(canvas, cols, rows, cell);
  var ms = MESH[kind] || (MESH[kind] = buildMorph(kind)), vw = view(canvas), RW = st.RW, RH = st.RH, i, j;
  var dt = vw.last == null ? 0 : Math.max(0, Math.min(0.1, t - vw.last)); vw.last = t;
  if (!o.still && !vw.drag) { if (vw.hold > 0) vw.hold -= dt; else vw.yaw += dt * 0.34; }
  st.zb.fill(1e9);
  var fr = FRAME[kind] || FRAME0, asm = o.asm == null ? 1 : o.asm; st.unit = Math.min(RW * fr.uw, RH * fr.uh); st.cyy = RH * fr.cy;
  var gr = o.grow == null ? 1 : o.grow, rise = fr.lift - (1 - smooth(0, 0.24, gr)) * 6.5, M = rot(o.yaw == null ? vw.yaw : o.yaw, o.pitch == null ? vw.pitch : o.pitch);
  drawMesh(st, ms.plant, M, [M[1] * rise, M[4] * rise, M[7] * rise], o.still ? 0 : Math.sin(t * 0.8) * 0.012 * smooth(0.8, 1, asm), gr);
  for (i = 0; gr > 0.93 && i < fr.fall; i++) {
    var s1 = frac(i * 0.618 + 0.13), s2 = frac(i * 0.371 + 0.5);
    drawMesh(st, ms.fall, rot(t * 0.9 * (i % 2 ? 1 : -1) + i * 2, t * 0.7 + i), [(s1 - 0.5) * fr.fw + Math.sin(t * 0.7 + i * 2.1) * 0.15, fr.fy - frac(s2 + t * 0.03 * (0.7 + s1)) * fr.fh, (s2 - 0.5) * 2.4], 0, 1);
  }
  var zb = st.zb, col = st.col, d = st.im.data, q = 10, ss = st.ss;
  for (j = 0; j < rows; j++) for (i = 0; i < cols; i++) {
    var cnt = 0, r = 0, g = 0, b = 0, a, c;
    for (a = 0; a < ss; a++) for (c = 0; c < ss; c++) {
      var x = i * ss + c, y = j * ss + a, k = y * RW + x, z = zb[k]; if (z > 1e8) continue;
      var sh = 1;
      if (x > 5 && y > 6) { if (zb[k - 3 - 4 * RW] < z - 0.07) sh *= 0.8; if (zb[k - 5 - 6 * RW] < z - 0.1) sh *= 0.86; }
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
  for (pass = 0; pass < 3; pass++) for (j = 1; j < rows - 1; j++) for (i = 1; i < cols - 1; i++) {
    var h4 = (j * cols + i) * 4; if (d[h4 + 3]) continue;
    var hc = 0, hr = 0, hg = 0, hb = 0;
    for (e = 0; e < 8; e++) if (d[h4 + nb[e] + 3] === 255) { hc++; hr += d[h4 + nb[e]]; hg += d[h4 + nb[e] + 1]; hb += d[h4 + nb[e] + 2]; }
    if (hc >= 5) { d[h4] = hr / hc * 0.88; d[h4 + 1] = hg / hc * 0.88; d[h4 + 2] = hb / hc * 0.88; d[h4 + 3] = 255; }
  }
  var im = st.im;
  if (asm < 0.999) {
    // Сборка: каждая бусина летит на своё место из россыпи; нижние ряды встают первыми, верхние последними.
    var d2 = st.im2.data, jt = -1, jb = 0; d2.fill(0);
    for (j = 0; j < rows; j++) for (i = 0; i < cols; i++) if (d[(j * cols + i) * 4 + 3]) { if (jt < 0) jt = j; jb = j; break; }
    var span = Math.max(1, jb - jt), wob = o.still ? 0 : 0.1;
    for (j = 0; j < rows; j++) for (i = 0; i < cols; i++) {
      var s4 = (j * cols + i) * 4; if (!d[s4 + 3]) continue;
      var n1 = st.noise[j * cols + i] * 0.5 + 0.5, th = 0.6 * (jb - j) / span + 0.16 * n1, ee = smooth(th, th + 0.24, asm), kq = (1 - ee) * (1 - ee), tx = i, ty = j, al = 255;
      if (kq > 0.0005) {
        var an = st.noise2[j * cols + i] * Math.PI + kq * 2.4 + wob * Math.sin(t * 0.5 + n1 * 40), rr = (0.16 + 1.2 * n1 * n1) * Math.max(cols, rows * 0.7) * kq;
        tx = Math.round(i + Math.cos(an) * rr); ty = Math.round(j + Math.sin(an) * rr * 1.3 - kq * rows * 0.12);
        if (tx < 0 || tx >= cols || ty < 0 || ty >= rows) continue;
        var ed = Math.min(tx, cols - 1 - tx) / (cols * 0.1); if (ed < 1) al = 255 * ed * ed; // у боковых краёв россыпь тает
      }
      var t4 = (ty * cols + tx) * 4; d2[t4] = d[s4]; d2[t4 + 1] = d[s4 + 1]; d2[t4 + 2] = d[s4 + 2]; d2[t4 + 3] = al;
    }
    im = st.im2;
  }
  st.sc.putImageData(im, 0, 0);
  var oc = st.oc; oc.globalCompositeOperation = 'source-over'; oc.clearRect(0, 0, canvas.width, canvas.height);
  oc.imageSmoothingEnabled = false; oc.drawImage(st.S, 0, 0, canvas.width, canvas.height);
  oc.globalCompositeOperation = 'source-atop'; oc.fillStyle = st.pat; oc.fillRect(0, 0, canvas.width, canvas.height);
  oc.globalCompositeOperation = 'source-over';
}
var FA = { render: render, attach: attach, view: view };
return FA;

})();
