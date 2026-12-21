// Общая часть обеих страниц: прокрутка собирает букет, готовый букет можно крутить и приближать.
function bouquet(how) {
  var cv = document.getElementById('stage');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

  // ---- прокрутка: 0 в начале страницы, 1 в конце ----
  function progress() { var max = document.documentElement.scrollHeight - window.innerHeight; return max > 0 ? Math.max(0, Math.min(1, window.scrollY / max)) : 0; }

  // ---- осмотр: вращение во все стороны, приближение щипком, колёсиком с Ctrl, двойным нажатием или клавишами ----
  // yaw/pitch — добавка к повороту от прокрутки; zoom, px, py — приближение и сдвиг кадра (to* — куда плавно идём)
  var view = { yaw: 0, pitch: 0, zoom: 1, px: 0, py: 0, toZoom: 1, toPx: 0, toPy: 0, spin: 0, at: 0, touched: false };
  var ZMAX = 3.2, PMIN = -0.35, PMAX = 1.35, basePitch = 0.4, orbit = document.getElementById('orbit');
  var fingers = new Map(), pinch = 0, moved = 0, tap = null;
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function turn(dx, dy) {
    view.touched = true; var k = 0.0075 / Math.sqrt(view.zoom);
    view.yaw += dx * k; view.pitch = clamp(view.pitch + dy * k * 0.8, PMIN - basePitch, PMAX - basePitch); view.spin = clamp(dx * k, -0.05, 0.05); view.at = performance.now();
  }
  // приближение к точке экрана: то, что под пальцем, остаётся под пальцем
  function zoomTo(z, cx, cy) {
    var r = cv.getBoundingClientRect(), mx = (cx - r.left) / r.width - 0.5, my = (cy - r.top) / r.height - 0.5, k; z = clamp(z, 1, ZMAX); k = z / view.toZoom;
    var lim = (z - 1) * 0.45; view.touched = true; view.toZoom = z;
    view.toPx = clamp(mx - (mx - view.toPx) * k, -lim, lim); view.toPy = clamp(my - (my - view.toPy) * k, -lim, lim);
  }
  function two() { var p = Array.from(fingers.values()); return { d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1, x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 }; }
  window.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); view.spin = 0; document.documentElement.classList.add('drag');
    if (fingers.size === 1) moved = 0; else if (fingers.size === 2) { pinch = two(); moved = 99; }
  });
  window.addEventListener('pointermove', function (e) {
    var f = fingers.get(e.pointerId); if (!f) return;
    var dx = e.clientX - f.x, dy = e.clientY - f.y; f.x = e.clientX; f.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
    if (fingers.size === 1) turn(dx, dy);
    else if (fingers.size === 2) {
      var n = two(), r = cv.getBoundingClientRect(); view.toPx += (n.x - pinch.x) / r.width; view.toPy += (n.y - pinch.y) / r.height;
      zoomTo(view.toZoom * n.d / pinch.d, n.x, n.y); pinch = n;
    }
  });
  function lift(e) {
    if (!fingers.delete(e.pointerId)) return;
    if (fingers.size) { view.spin = 0; if (fingers.size === 2) pinch = two(); return; }
    document.documentElement.classList.remove('drag'); if (performance.now() - view.at > 80) view.spin = 0;
    if (e.type === 'pointercancel' || moved > 10) { tap = null; return; }
    // двойное нажатие: приблизить к точке или вернуть общий вид
    if (tap && e.timeStamp - tap.t < 340 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 32) { tap = null; zoomTo(view.toZoom > 1.15 ? 1 : 2.2, e.clientX, e.clientY); }
    else tap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
  }
  window.addEventListener('pointerup', lift); window.addEventListener('pointercancel', lift);
  window.addEventListener('wheel', function (e) { if (!e.ctrlKey) return; e.preventDefault(); zoomTo(view.toZoom * Math.exp(-clamp(e.deltaY, -40, 40) * 0.012), e.clientX, e.clientY); }, { passive: false });
  // щипок на тачпаде в Safari
  var gz = 1;
  window.addEventListener('gesturestart', function (e) { e.preventDefault(); gz = view.toZoom; }, { passive: false });
  window.addEventListener('gesturechange', function (e) { e.preventDefault(); if (!fingers.size) zoomTo(gz * e.scale, e.clientX, e.clientY); }, { passive: false });
  window.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var cx = window.innerWidth / 2, cy = window.innerHeight / 2;
    if (e.key === 'ArrowLeft') turn(-14, 0); else if (e.key === 'ArrowRight') turn(14, 0);
    else if (e.key === '+' || e.key === '=') zoomTo(view.toZoom * 1.25, cx, cy); else if (e.key === '-') zoomTo(view.toZoom / 1.25, cx, cy);
  });
  // вид держится, пока страницу не листают; при прокрутке плавно возвращается к обычному
  function relax(ds) {
    if (ds < 1e-5) return; var k = Math.exp(-ds * 14);
    view.yaw -= Math.round(view.yaw / (2 * Math.PI)) * 2 * Math.PI; view.yaw *= k; view.pitch *= k;
    view.toZoom = 1 + (view.toZoom - 1) * k; view.toPx *= k; view.toPy *= k;
  }

  // ---- размер холста: его выбирает страница (бусины или гладкая картинка), здесь только применяем ----
  // how.fit(W, H) → { css, opts }; how.slower() — облегчить картинку, если кадры идут медленно
  var size = null, slow = 0;
  function fit() { size = how.fit(window.innerWidth, window.innerHeight); if (size.css) cv.style.cssText = size.css; }
  fit(); window.addEventListener('resize', fit);

  var cur = progress(), last = 0;
  function frame(ms) {
    requestAnimationFrame(frame);
    if (document.hidden) return;
    var t = ms / 1000, s = progress(), still = reduce.matches, was = cur, sec = Math.min(0.1, t - last), v = view; last = t;
    // сборка идёт спокойно, даже если страницу листнули рывком: вперёд не быстрее 0,155 в секунду (букет собирается от 5,5 секунды), назад быстрее
    cur = still ? s : cur + clamp((s - cur) * (1 - Math.exp(-sec * 6)), -0.35 * sec, 0.155 * sec); if (Math.abs(s - cur) < 0.0004) cur = s;
    relax(Math.abs(cur - was));
    if (!fingers.size && !still) { v.yaw += v.spin * sec * 60; v.spin *= Math.exp(-sec * 4.5); if (Math.abs(v.spin) < 0.0004) v.spin = 0; }
    // готовый букет сам медленно поворачивается, пока его не взяли рукой
    if (cur < 0.9) v.touched = false; else if (!v.touched && !still && cur > 0.985) v.yaw += sec * 0.22;
    var ez = still ? 1 : 1 - Math.exp(-sec * 14); v.zoom += (v.toZoom - v.zoom) * ez; v.px += (v.toPx - v.px) * ez; v.py += (v.toPy - v.py) * ez;
    basePitch = 0.3 + 0.1 * cur;
    var t0 = performance.now();
    // 86% прокрутки: цветы по одному прилетают сверху в букет, потом букет встаёт в вазу; в конце пионы раскрываются
    FlowerArt.render(cv, 'bouquet', t, {
      cols: size.opts.cols, rows: size.opts.rows, cell: size.opts.cell, w: size.opts.w, h: size.opts.h, lod: size.opts.lod, still: still,
      asm: Math.min(1, cur / 0.86), grow: 0.72 + 0.28 * clamp((cur - 0.84) / 0.16, 0, 1),
      yaw: 0.3 - (1 - cur) * 1.5 + v.yaw, pitch: clamp(basePitch + v.pitch, PMIN, PMAX), zoom: v.zoom, panX: v.px, panY: v.py
    });
    // зона вращения лежит на самом букете; сверху и снизу всегда остаётся место, чтобы листать
    var on = cur > 0.97, b = FlowerArt.box(cv), r;
    if (orbit.hidden === on) orbit.hidden = !on;
    if (on && b && !fingers.size) {
      r = cv.getBoundingClientRect(); var y0 = Math.max(0.08, b[1]), y1 = Math.min(0.86, b[3]), x0 = Math.max(0, b[0]), x1 = Math.min(1, b[2]);
      orbit.style.cssText = 'left:' + Math.round(r.left + x0 * r.width) + 'px;top:' + Math.round(r.top + y0 * r.height) + 'px;width:' + Math.round((x1 - x0) * r.width) + 'px;height:' + Math.round((y1 - y0) * r.height) + 'px';
    }
    var busy = how.gpu ? sec > how.limit && sec < 0.1 : performance.now() - t0 > 36;
    slow = busy ? slow + 1 : Math.max(0, slow - 1);
    if (slow > 45) { slow = 0; how.slower(); fit(); }
  }
  requestAnimationFrame(frame);
}
