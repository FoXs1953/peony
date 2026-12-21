import fs from 'node:fs';
// Проверка: не входят ли цветы букета друг в друга. Считает пары треугольников из разных деталей, которые пересекаются.
// Запуск: node tools/check-overlap.mjs pixel|quality [подробность модели] [раскрытие 0..1] [сборка 0..1: проверить цветы в полёте]
const [ver = 'quality', lod = ver === 'pixel' ? '0' : '2', grow = '1', asm = '1'] = process.argv.slice(2);
const src = fs.readFileSync(new URL(`../${ver}/flower.js`, import.meta.url), 'utf8');
const body = src.slice(src.indexOf('(function () {') + 14, src.lastIndexOf('})();')).replace('return FA;', 'return { buildMorph: buildMorph, smooth: smooth, scene: scene };');
globalThis.window = {}; globalThis.document = { createElement: () => ({ getContext: () => null }) };
const { buildMorph, smooth, scene } = new Function(body)(), ms = buildMorph('bouquet', +lod), m = ms.plant, g = +grow, P = new Float32Array(m.p.length);
for (let i = 0; i < m.n; i++) { const e = g >= m.tb[i] ? 1 : smooth(m.ta[i], m.tb[i], g); for (let k = 0; k < 3; k++) P[i * 3 + k] = m.p0[i * 3 + k] * (1 - e) + m.p[i * 3 + k] * e; }
// цветы в полёте: берём сдвиги деталей там же, где их берёт отрисовка
const st = { RW: 1600, RH: 1000 }; scene(st, ms, 'bouquet', 3, { asm: +asm, grow: g, still: true, yaw: 0.3 - (1 - asm * 0.86) * 1.5, pitch: 0.3 + 0.086 * asm }, {});
const hidden = new Set();
if (st.G) for (let i = 0; i < m.n; i++) {
  const k = m.gi[i] * 13, G = st.G; if (G[k] === 2) { hidden.add(m.gi[i]); continue; } if (G[k] !== 1) continue;
  const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]; for (let r = 0; r < 3; r++) P[i * 3 + r] = G[k + 1 + r * 3] * x + G[k + 2 + r * 3] * y + G[k + 3 + r * 3] * z + G[k + 10 + r];
}
// у цветка отдельно головка и стебель: стебель зелёный и идёт в группе первым
const name = m.groups.map((q, i) => (q.nm || q.t) + i), I = m.idx, cell = 0.12, grid = new Map(), T = I.length / 3;
const at = (v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const hit = (p, q, a, b, c) => { const d = sub(q, p), e = sub(b, a), f = sub(c, a), h = cr(d, f), k = dot(e, h); if (Math.abs(k) < 1e-12) return false; const s = sub(p, a), u = dot(s, h) / k; if (u < 0 || u > 1) return false; const w = cr(s, e), v = dot(d, w) / k; if (v < 0 || u + v > 1) return false; const t = dot(f, w) / k; return t >= 0 && t <= 1; };
const green = (t) => { const i = I[t * 3]; return m.c[i * 3 + 1] > m.c[i * 3]; };
const pairs = {}, seen = new Set();
for (let t = 0; t < T; t++) {
  const gi = m.gi[I[t * 3]]; if (m.groups[gi].t !== 'fly' || hidden.has(gi)) continue;
  const A = at(I[t * 3]), B = at(I[t * 3 + 1]), C = at(I[t * 3 + 2]), lo = [0, 1, 2].map((k) => Math.floor(Math.min(A[k], B[k], C[k]) / cell)), hi = [0, 1, 2].map((k) => Math.floor(Math.max(A[k], B[k], C[k]) / cell));
  seen.clear();
  for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
    const key = (x + 500) * 1e6 + (y + 500) * 1e3 + z + 500; let l = grid.get(key); if (!l) grid.set(key, l = []);
    for (const s of l) {
      const gs = m.gi[I[s * 3]]; if (gs === gi || seen.has(s)) continue; seen.add(s);
      if (green(s) && green(t)) continue; // стебли и листья между собой не считаем
      const a = at(I[s * 3]), b = at(I[s * 3 + 1]), c = at(I[s * 3 + 2]);
      if (hit(A, B, a, b, c) || hit(B, C, a, b, c) || hit(C, A, a, b, c) || hit(a, b, A, B, C) || hit(b, c, A, B, C) || hit(c, a, A, B, C)) {
        const n = `${name[gs]}${green(s) ? ' (зелень)' : ''} × ${name[gi]}${green(t) ? ' (зелень)' : ''}`; pairs[n] = (pairs[n] || 0) + 1;
      }
    }
    l.push(t);
  }
}
const list = Object.entries(pairs).sort((a, b) => b[1] - a[1]), sum = (f) => list.filter(([n]) => f(n)).reduce((a, [, n]) => a + n, 0);
console.log(`${ver}, модель ${lod}, раскрытие ${grow}, сборка ${asm}: цветок в цветок ${sum((n) => !n.includes('зелень'))}, цветок в зелень ${sum((n) => n.includes('зелень'))}`);
for (const [n, k] of list.slice(0, +process.env.TOP || 12)) console.log('  ', n, k);
