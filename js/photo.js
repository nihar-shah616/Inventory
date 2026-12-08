/* photo.js - turns a phone photo of a shirt into a uniform product picture. Fully offline: plain canvas, no model,
 * no network, no dependencies.
 *
 * Steps
 *  1. Analyse at 512px (Lab colour). The background colour is the median of the outer border; how much the border
 *     varies sets the threshold (so a noisy background gets a wider one). Threshold is clamped 10..45 Lab units.
 *  2. Flood fill from the border through pixels close to the background colour. Darker, similar-hue pixels
 *     (soft shadows) are allowed too. Enclosed areas are not reached, so a shirt with a light colour inside
 *     stays whole unless it touches the border.
 *  3. Clean: open (drop specks), keep the largest blob plus blobs at least 15% of its size, fill holes, close.
 *  4. Cut out at 800px with the mask scaled up (its bilinear edge is the 1-2px feather), straighten by a small
 *     tilt if the shirt's main axis is 1.5-10 degrees off horizontal or vertical, crop to the shirt, and fit the
 *     longer side to 80% of a 600px white square. Aspect ratio is never changed.
 * If the mask looks wrong (too small, or touching three or four edges) the original is put on white instead and
 * the reason is returned as plain English text. No ML model was adopted (see PROJECT.md section 3).
 */
(() => {
  'use strict';
  const App = window.App;
  const AN = 512;          // analysis size (longest side)
  const WORK = 800;        // working size for the cut-out
  const OUT = 600;         // final square, px
  const FILL = 0.8;        // shirt's longer side = 80% of OUT
  const MIN_TILT = 1.5, MAX_TILT = 10;

  const LIN = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  const f3 = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  /** Copy of src scaled so its longest side is at most max. */
  function fit(src, sw, sh, max) {
    const s = Math.min(1, max / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * s)), h = Math.max(1, Math.round(sh * s));
    const c = canvas(w, h);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, h);
    return c;
  }
  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('bad image'));
      img.src = url;
    });
  }

  /* ---------- 1. analysis ---------- */
  function prepare(src) {
    const s = Math.min(1, AN / Math.max(src.width, src.height));
    const w = Math.max(1, Math.round(src.width * s)), h = Math.max(1, Math.round(src.height * s));
    const c = canvas(w, h);
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.drawImage(src, 0, 0, w, h);
    const px = cx.getImageData(0, 0, w, h).data;
    const n = w * h;
    const L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const r = LIN[px[j]], g = LIN[px[j + 1]], b = LIN[px[j + 2]];
      const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
      const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
      const fx = f3(X), fy = f3(Y), fz = f3(Z);
      L[i] = 116 * fy - 16; A[i] = 500 * (fx - fy); B[i] = 200 * (fy - fz);
    }
    // Outer ring of pixels = the background estimate.
    const ring = Math.max(2, Math.round(Math.min(w, h) * 0.03));
    const idx = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (x < ring || y < ring || x >= w - ring || y >= h - ring) idx.push(y * w + x);
    }
    const median = arr => { const t = Float32Array.from(arr); t.sort(); return t[t.length >> 1]; };
    const bgL = median(idx.map(i => L[i]));
    const bgA = median(idx.map(i => A[i]));
    const bgB = median(idx.map(i => B[i]));
    const dist = Float32Array.from(idx, i => Math.hypot(L[i] - bgL, A[i] - bgA, B[i] - bgB));
    dist.sort();
    const p75 = dist[Math.floor(dist.length * 0.75)];
    const raw = p75 * 1.6 + 6;   // large = the border is not one plain colour (busy background, or the shirt reaches the edge)
    return { w, h, L, A, B, bgL, bgA, bgB, raw, thr: clamp(raw, 10, 45), src };
  }

  /* ---------- 2 and 3. segmentation ---------- */
  function morph(src, w, h, erode) {
    const out = new Uint8Array(src.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = erode ? 1 : 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const s = (xx >= 0 && yy >= 0 && xx < w && yy < h) ? src[yy * w + xx] : 0;
          if (erode) { if (!s) v = 0; } else if (s) v = 1;
        }
      }
      out[y * w + x] = v;
    }
    return out;
  }

  /** Keep the largest 8-connected blob and any blob at least 15% of its size. */
  function keepBlobs(fg, w, h) {
    const n = w * h, lab = new Int32Array(n), q = new Int32Array(n), sizes = [0];
    let k = 0;
    for (let s = 0; s < n; s++) {
      if (!fg[s] || lab[s]) continue;
      k++;
      let qh = 0, qt = 0, size = 0;
      q[qt++] = s; lab[s] = k;
      while (qh < qt) {
        const i = q[qh++]; size++;
        const x = i % w, y = (i - x) / w;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy; if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx; if (xx < 0 || xx >= w) continue;
            const j = yy * w + xx;
            if (fg[j] && !lab[j]) { lab[j] = k; q[qt++] = j; }
          }
        }
      }
      sizes.push(size);
    }
    if (!k) return fg;
    let biggest = 0; for (let c = 1; c <= k; c++) biggest = Math.max(biggest, sizes[c]);
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const c = lab[i];
      if (c && sizes[c] >= biggest * 0.15) out[i] = 1;
    }
    return out;
  }

  /** Everything not reachable from the outside (through non-shirt pixels) is shirt. */
  function fillHoles(fg, w, h) {
    const n = w * h, seen = new Uint8Array(n), q = new Int32Array(n);
    let qh = 0, qt = 0;
    const seed = i => { if (!fg[i] && !seen[i]) { seen[i] = 1; q[qt++] = i; } };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (qh < qt) {
      const i = q[qh++], x = i % w;
      if (x > 0) seed(i - 1);
      if (x < w - 1) seed(i + 1);
      if (i >= w) seed(i - w);
      if (i < n - w) seed(i + w);
    }
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = seen[i] ? 0 : 1;
    return out;
  }

  function segment(p, strength, shadows) {
    const { w, h, L, A, B } = p, n = w * h;
    const t = p.thr * (0.3 + 1.4 * strength);   // strength 0 keeps more, 1 removes more (x0.3 .. x1.7)
    const cand = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const dL = L[i] - p.bgL, da = A[i] - p.bgA, db = B[i] - p.bgB;
      const dE = Math.sqrt(dL * dL + da * da + db * db);
      const dC = Math.hypot(da, db);
      // Shadow: a little darker than the background, same hue. Not much darker: a dark shirt is not a shadow.
      if (dE < t || (shadows && dL < 0 && dC < t * 1.5 && dL > -p.bgL * 0.4)) cand[i] = 1;
    }
    const bg = new Uint8Array(n), q = new Int32Array(n);
    let qh = 0, qt = 0;
    const seed = i => { if (cand[i] && !bg[i]) { bg[i] = 1; q[qt++] = i; } };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (qh < qt) {
      const i = q[qh++], x = i % w;
      if (x > 0) seed(i - 1);
      if (x < w - 1) seed(i + 1);
      if (i >= w) seed(i - w);
      if (i < n - w) seed(i + w);
    }
    let fg = new Uint8Array(n);
    for (let i = 0; i < n; i++) fg[i] = bg[i] ? 0 : 1;
    fg = morph(fg, w, h, true); fg = morph(fg, w, h, false);     // open
    fg = keepBlobs(fg, w, h);
    fg = fillHoles(fg, w, h);
    fg = morph(fg, w, h, false); fg = morph(fg, w, h, true);     // close
    return fg;
  }

  /** Returns '' if the mask looks like a shirt, else a reason. */
  function assess(fg, w, h) {
    let count = 0;
    for (let i = 0; i < fg.length; i++) count += fg[i];
    const frac = count / (w * h);
    const any = (from, step, len) => { for (let k = 0; k < len; k++) if (fg[from + k * step]) return 1; return 0; };
    const sides = any(0, 1, w) + any((h - 1) * w, 1, w) + any(0, w, h) + any(w - 1, w, h);
    if (frac < 0.04) return 'small';
    if (frac > 0.9 || sides >= 3) return 'edges';
    if (frac > 0.7) return 'busy';   // a shirt fills at most about 40% of the guide frame; more means the background got in
    return '';
  }

  /** Main-axis angle of the mask, and how elongated it is. deg = how far to turn it to make it level or upright. */
  function tiltOf(fg, w, h) {
    let n = 0, sx = 0, sy = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (fg[y * w + x]) { n++; sx += x; sy += y; }
    const mx = sx / n, my = sy / n;
    let cxx = 0, cyy = 0, cxy = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (fg[y * w + x]) {
      const dx = x - mx, dy = y - my;
      cxx += dx * dx; cyy += dy * dy; cxy += dx * dy;
    }
    const tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
    const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const l1 = tr / 2 + disc, l2 = Math.max(1e-6, tr / 2 - disc);
    const ratio = Math.sqrt(l1 / l2);
    const th = 0.5 * Math.atan2(2 * cxy, cxx - cyy) * 180 / Math.PI;
    const dev = ((th % 90) + 135) % 90 - 45;   // off the nearest of level / upright, -45..45
    return { deg: -dev, ratio };
  }

  /* ---------- 4. cut out, straighten, normalise ---------- */
  function fallback(src, why) {
    const out = canvas(OUT, OUT), ctx = out.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, OUT, OUT);
    const s = Math.min(OUT * 0.96 / src.width, OUT * 0.96 / src.height);
    const dw = src.width * s, dh = src.height * s;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, (OUT - dw) / 2, (OUT - dh) / 2, dw, dh);
    const message = {
      small: 'The shirt is hard to tell apart from the background, so the photo was kept as it is (on white). Try a plainer, contrasting surface, or move the slider.',
      busy: 'The background is not plain enough to remove cleanly (or the shirt reaches the edge), so the photo was kept as it is (on white). Use one plain surface and keep the whole shirt in view.',
      edges: 'The shirt seems to touch the edge of the photo, or its colour is close to the background. The photo was kept as it is (on white). Step back so the whole shirt is in view, or move the slider.'
    }[why] || 'The photo was kept as it is (on white).';
    return { canvas: out, mode: 'original', tilt: 0, message };
  }

  /** Run the whole pipeline. prep = App.photo.prepare(src) (reusable while the slider moves). strength 0..1. */
  function process(prep, src, strength = 0.5) {
    if (prep.raw > 40) return fallback(src, 'busy');
    let fg = segment(prep, strength, true);
    let why = assess(fg, prep.w, prep.h);
    if (why) {
      // Second try without the shadow rule (plain, contrasting shirts can look like shadows).
      const plain = segment(prep, strength, false);
      if (!assess(plain, prep.w, prep.h)) { fg = plain; why = ''; }
    }
    if (why) return fallback(src, why);
    const tilt = tiltOf(fg, prep.w, prep.h);
    const turn = tilt.ratio > 1.2 && Math.abs(tilt.deg) >= MIN_TILT && Math.abs(tilt.deg) <= MAX_TILT;
    const angle = turn ? tilt.deg * Math.PI / 180 : 0;

    // Mask scaled up to the working size. Its bilinear edge is the feather.
    const W = src.width, H = src.height;
    const small = canvas(prep.w, prep.h), sctx = small.getContext('2d');
    const img = sctx.createImageData(prep.w, prep.h);
    for (let i = 0; i < fg.length; i++) { const j = i * 4; img.data[j] = 255; img.data[j + 1] = 255; img.data[j + 2] = 255; img.data[j + 3] = fg[i] ? 255 : 0; }
    sctx.putImageData(img, 0, 0);
    const big = canvas(W, H), bctx = big.getContext('2d');
    bctx.imageSmoothingQuality = 'high';
    bctx.drawImage(small, 0, 0, W, H);

    const cut = canvas(W, H), cctx = cut.getContext('2d');
    cctx.drawImage(src, 0, 0);
    cctx.globalCompositeOperation = 'destination-in';
    cctx.drawImage(big, 0, 0);

    let work = cut;
    if (angle) {
      const D = Math.ceil(Math.hypot(W, H));
      work = canvas(D, D);
      const rc = work.getContext('2d');
      rc.translate(D / 2, D / 2); rc.rotate(angle); rc.drawImage(cut, -W / 2, -H / 2);
    }

    // Bounding box of the shirt (alpha above a little noise).
    const ww = work.width, wh = work.height;
    const a = work.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, ww, wh).data;
    let x0 = ww, y0 = wh, x1 = -1, y1 = -1;
    for (let y = 0; y < wh; y++) for (let x = 0; x < ww; x++) {
      if (a[(y * ww + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    if (x1 < 0) return fallback(src, 'edges');
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    const s = OUT * FILL / Math.max(cw, ch);
    const out = canvas(OUT, OUT), octx = out.getContext('2d');
    octx.fillStyle = '#fff'; octx.fillRect(0, 0, OUT, OUT);
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(work, x0, y0, cw, ch, (OUT - cw * s) / 2, (OUT - ch * s) / 2, cw * s, ch * s);
    const deg = Math.round(tilt.deg * 10) / 10;
    return {
      canvas: out, mode: 'cutout', tilt: turn ? deg : 0,
      message: turn ? `Straightened by ${Math.abs(deg)} degrees.` : ''
    };
  }

  App.photo = {
    OUT,
    /** From a File picked in the gallery (or a camera file). Returns a canvas no larger than 800px. */
    fromFile(file) {
      return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        loadImage(url).then(img => { URL.revokeObjectURL(url); resolve(fit(img, img.naturalWidth, img.naturalHeight, WORK)); })
          .catch(err => { URL.revokeObjectURL(url); reject(err); });
      });
    },
    /** From a stored photo (data URL). */
    fromDataUrl(url) {
      return loadImage(url).then(img => fit(img, img.naturalWidth, img.naturalHeight, WORK));
    },
    /** A still frame from the camera (video must have started). */
    fromVideo(video) { return fit(video, video.videoWidth, video.videoHeight, WORK); },
    prepare,
    process,
    /** Normal run: prepare + process. */
    run(src, strength = 0.5) { return process(prepare(src), src, strength); },
    toJpeg(c) { return c.toDataURL('image/jpeg', 0.85); }
  };
})();
