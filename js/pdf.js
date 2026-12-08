/* pdf.js - a tiny PDF writer, written for this app (no library, no CDN, works offline). Own code, no third-party licence.
 *
 * It only knows what a bill needs: pages, text in the standard Helvetica / Helvetica-Bold fonts, lines, rectangles.
 * Page size A4. Coordinates are in points (1/72 inch) measured from the TOP-LEFT of the page (y grows downwards).
 *
 *   const d = App.pdf.create();                 // one empty page
 *   d.text(x, y, 'Hello', { size: 10, bold: true, align: 'l'|'r'|'c', color: [r,g,b] (0..1), rotate: degrees })
 *   d.width('Hello', 10, bold)                  // text width in points
 *   d.wrap('long text', maxWidth, size, bold)   // -> array of lines
 *   d.line(x1, y1, x2, y2, { w: 1, color }) ;  d.rect(x, y, w, h, { fill: [..], stroke: [..], w })
 *   d.addPage() ; d.setPage(i) ; d.pages        // pages = how many
 *   d.blob() -> Blob (application/pdf) ;  d.bytes() -> Uint8Array
 *   App.pdf.inr(1234567.5, 2) -> '12,34,567.50' (Indian digit grouping)
 *
 * Limits: standard fonts only have Latin letters (WinAnsi). Other scripts (Hindi, Gujarati...) cannot be drawn and show as "?".
 * The rupee sign is not in these fonts either, so templates write "Rs." instead. */
(() => {
  'use strict';
  const App = window.App;

  // Helvetica advance widths (1000 units per em) for ASCII 32..126, from the Adobe core font metrics.
  const WR = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,
    1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,
    333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
  const WB = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,
    975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,
    333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

  /** Make a text safe for the standard fonts: Latin-1 only, a few typographic characters replaced, anything else becomes "?". */
  function clean(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...')
      .replace(/₹/g, 'Rs.').replace(/ /g, ' ').replace(/[\r\n\t]+/g, ' ')
      .replace(/[^\x20-\x7E\xA1-\xFF]/g, '?');
  }
  const charW = (code, bold) => (code >= 32 && code <= 126 ? (bold ? WB : WR)[code - 32] : 556);
  const f2 = n => (Math.round(n * 100) / 100).toString();
  const esc = s => s.replace(/[\\()]/g, '\\$&');
  const rgb = c => c.map(v => f2(Math.max(0, Math.min(1, v)))).join(' ');

  function inr(n, dec = 2) {
    n = Number(n) || 0;
    const neg = n < 0;
    let [i, frac] = Math.abs(n).toFixed(dec).split('.');
    const last3 = i.slice(-3), rest = i.slice(0, -3);
    i = (rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' : '') + last3;
    return (neg ? '-' : '') + i + (frac ? '.' + frac : '');
  }

  function create(opts = {}) {
    const W = opts.width || 595.28, H = opts.height || 841.89; // A4
    const pages = [], images = [];
    let cur = null;
    const d = { w: W, h: H };
    const addPage = () => { cur = []; pages.push(cur); return pages.length - 1; };
    addPage();
    d.addPage = addPage;
    d.setPage = i => { cur = pages[i]; };
    Object.defineProperty(d, 'pages', { get: () => pages.length });

    d.width = (s, size, bold) => {
      const t = clean(s); let w = 0;
      for (let i = 0; i < t.length; i++) w += charW(t.charCodeAt(i), bold);
      return w * size / 1000;
    };
    /** Break a text into lines that fit maxW. Existing line breaks are kept; a very long word is cut. */
    d.wrap = (text, maxW, size, bold) => {
      const out = [];
      String(text === undefined || text === null ? '' : text).split(/\r?\n/).forEach(para => {
        const words = clean(para).split(' ').filter(Boolean);
        let line = '';
        const push = () => { if (line) out.push(line); line = ''; };
        words.forEach(w => {
          while (d.width(w, size, bold) > maxW && w.length > 1) { // cut a word wider than the column
            let k = w.length - 1;
            while (k > 1 && d.width(w.slice(0, k), size, bold) > maxW) k--;
            push(); out.push(w.slice(0, k)); w = w.slice(k);
          }
          const t = line ? line + ' ' + w : w;
          if (d.width(t, size, bold) <= maxW || !line) line = t; else { push(); line = w; }
        });
        push();
        if (!words.length) out.push('');
      });
      return out;
    };

    d.text = (x, y, s, o = {}) => {
      const size = o.size || 10, t = clean(s);
      if (!t) return;
      const w = d.width(t, size, o.bold);
      let px = x;
      if (o.align === 'r') px = x - w; else if (o.align === 'c') px = x - w / 2;
      const col = o.color || [0, 0, 0];
      const font = o.bold ? '/F2' : '/F1';
      const body = `BT ${font} ${f2(size)} Tf ${rgb(col)} rg (${esc(t)}) Tj ET`;
      if (o.rotate) {
        const a = o.rotate * Math.PI / 180, c = Math.cos(a), s2 = Math.sin(a);
        // rotate around the text's own centre point (x, y is the centre when rotated)
        cur.push(`q ${f2(c)} ${f2(s2)} ${f2(-s2)} ${f2(c)} ${f2(x)} ${f2(H - y)} cm BT ${font} ${f2(size)} Tf ${rgb(col)} rg ${f2(-w / 2)} ${f2(-size * 0.35)} Td (${esc(t)}) Tj ET Q`);
      } else {
        cur.push(`q 1 0 0 1 ${f2(px)} ${f2(H - y)} cm ${body} Q`);
      }
    };
    d.line = (x1, y1, x2, y2, o = {}) => {
      cur.push(`q ${f2(o.w || 0.7)} w ${rgb(o.color || [0, 0, 0])} RG ${f2(x1)} ${f2(H - y1)} m ${f2(x2)} ${f2(H - y2)} l S Q`);
    };
    /** Draw a picture made by App.pdf.loadImage(): top-left corner (x, y), size w x h points. */
    d.image = (img, x, y, w, h) => {
      if (!img || !img.data) return;
      let i = images.indexOf(img);
      if (i < 0) { images.push(img); i = images.length - 1; }
      cur.push(`q ${f2(w)} 0 0 ${f2(h)} ${f2(x)} ${f2(H - y - h)} cm /Im${i} Do Q`);
    };
    d.rect = (x, y, w, h, o = {}) => {
      const ops = (o.fill ? rgb(o.fill) + ' rg ' : '') + (o.stroke ? rgb(o.stroke) + ' RG ' + f2(o.w || 0.7) + ' w ' : '');
      cur.push(`q ${ops}${f2(x)} ${f2(H - y - h)} ${f2(w)} ${f2(h)} re ${o.fill && o.stroke ? 'B' : o.fill ? 'f' : 'S'} Q`);
    };

    /** The whole file as text where every character is one byte (code 0..255). */
    function build() {
      const objs = [];                       // objs[i] = body text of object i+1
      const add = body => { objs.push(body); return objs.length; };
      const cat = add(''), tree = add('');   // 1 = Catalog, 2 = Pages (filled in below)
      const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
      const f2o = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
      const imgIds = images.map(im => add(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.data.length} >>\nstream\n${im.data}\nendstream`));
      const xo = imgIds.length ? ` /XObject << ${imgIds.map((id, i) => `/Im${i} ${id} 0 R`).join(' ')} >>` : '';
      const kids = [];
      pages.forEach(ops => {
        const stream = ops.join('\n');
        const c = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
        kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${f2(W)} ${f2(H)}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2o} 0 R >>${xo} >> /Contents ${c} 0 R >>`));
      });
      const info = add(`<< /Producer (Shirt Inventory) /Title (${esc(clean(opts.title || 'Bill'))}) >>`);
      objs[cat - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
      objs[tree - 1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
      let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
      const offs = [];
      objs.forEach((b, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${b}\nendobj\n`; });
      const xref = out.length;
      out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
      out += `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
      return out;
    }
    d.bytes = () => {
      const s = build(), u = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255;
      return u;
    };
    d.blob = () => new Blob([d.bytes()], { type: 'application/pdf' });
    return d;
  }

  const imgCache = new Map();
  /** Read a picture (data URL or any image URL) and return { data, w, h } ready for d.image(): re-encoded as a JPEG on a white
   *  background (so PNG transparency prints white, not black), at most maxPx wide/high. Resolves null if it cannot be decoded.
   *  Reusable for any picture, e.g. the shop logo. data = JPEG bytes as a string with one char per byte. */
  function loadImage(src, maxPx = 300) {
    if (!src) return Promise.resolve(null);
    const key = maxPx + '|' + (src.length > 200 ? src.length + src.slice(-60) : src);
    if (imgCache.has(key)) return imgCache.get(key);
    const p = new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        try {
          const k = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
          const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
          const c = document.createElement('canvas'); c.width = w; c.height = h;
          const g = c.getContext('2d');
          g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
          const bin = atob(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
          resolve({ data: bin, w, h });
        } catch { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
    imgCache.set(key, p);
    return p;
  }

  App.pdf = { create, inr, clean, loadImage };
})();
