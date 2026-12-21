import fs from 'node:fs';
// Собирает артборд «Пион — 3D-модель» для холста Claude Design из pixel/flower.js.
// Запуск: node tools/build-canvas.mjs <папка, куда положить Main.dc.html и canvas.json>
const src = fs.readFileSync(new URL('../pixel/flower.js', import.meta.url), 'utf8');
const lib = src.slice(src.indexOf('(function () {') + 14, src.lastIndexOf('})();'));
if (!process.argv[2]) { console.error('Укажи папку для результата'); process.exit(1); }
const ROOT = process.argv[2].replace(/\/?$/, '/');
fs.mkdirSync(ROOT, { recursive: true });
const html = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>Пион — 3D-модель</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@500;800&display=swap" rel="stylesheet">
<style>
body{margin:0}
</style>
</helmet>
<div style="width: 420px; height: 648px; box-sizing: border-box; padding: 16px; display: flex; flex-direction: column; gap: 10px; background: radial-gradient(circle at 50% 32%, rgba(212,175,55,0.14), rgba(0,0,0,0) 60%), #0B0C10; font-family: Inter, system-ui, sans-serif">
<canvas data-fa="1" ref="{{ cv }}" role="img" aria-label="Объёмный пион из мозаики, его можно вращать" style="display: block; width: 388px; height: 550px"></canvas>
<div style="display: flex; align-items: baseline; justify-content: space-between; gap: 12px">
<h1 style="margin: 0; font-size: 24px; font-weight: 800; color: #F5F5F7; white-space: nowrap">Пион</h1>
<p style="margin: 0; font-size: 13px; font-weight: 500; color: rgba(245,245,247,0.66); text-align: right">Потяни цветок, чтобы повернуть</p>
</div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":420,"height":648}}'>
class Component extends DCLogic {
renderVals() {
if (!this._cv) this._cv = (el) => { if (el) { this.el = el; this.start(); } };
return { cv: this._cv };
}
componentDidMount() {
if (!this.el) { this.el = document.querySelector('canvas[data-fa]'); }
this.start();
}
componentWillUnmount() { this.dead = true; if (this.raf) cancelAnimationFrame(this.raf); }
start() {
if (this.started || !this.el) return;
this.started = true;
const FA = this.fa(), el = this.el, mq = window.matchMedia('(prefers-reduced-motion: reduce)');
FA.attach(el);
const tick = (ms) => {
if (this.dead) return;
FA.render(el, 'peony', ms / 1000, { still: mq.matches });
this.raf = requestAnimationFrame(tick);
};
this.raf = requestAnimationFrame(tick);
}
fa() {
${lib}
}
}
</script>
</body>
</html>
`;
fs.writeFileSync(ROOT + 'Main.dc.html', html);
const idx = {
  v: 3, createdOnFiles: { v: 1, at: new Date().toISOString().replace(/\.\d+Z$/, 'Z') }, title: 'Цветок для сайта — варианты', launch: { view: 'canvas' }, pages: [],
  boards: { 'Main.dc.html': { x: 0, y: 0, w: 420, h: 648, title: 'Пион — 3D-модель', is_interactive: true } },
  order: ['Main.dc.html'], notes: {}, designSystems: [],
};
fs.writeFileSync(ROOT + 'canvas.json', JSON.stringify(idx, null, 1));
console.log('canvas ok', html.length);
