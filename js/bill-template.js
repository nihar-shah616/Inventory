/* bill-template.js - THE ONLY FILE TO EDIT when the owner's bill / challan format arrives.
 *
 * It draws a bill on screen and on paper, writes the WhatsApp text and draws the PDF. Nothing else in the app knows the layout.
 * Replace the bodies of element(), text() and pdf() (and the CSS string below) to restyle. Keep the function names.
 *
 *   App.billTemplate.element(bill, shop)  -> DOM element (shown on screen and printed on A4 or the phone's paper size)
 *   App.billTemplate.text(bill, shop)     -> plain text for WhatsApp
 *   App.billTemplate.pdf(bill, shop)      -> App.pdf document (js/pdf.js; draws A4 pages, handles many lines); .blob() gives the file
 *   App.billTemplate.fileName(bill)       -> e.g. Invoice-A-0001_2026-12-02.pdf
 *   App.billTemplate.groupLines(bill)     -> lines grouped per design + colour + rate with a size run, for compact wholesale layouts
 *
 * bill = see the shape at the top of billing.js. shop = App.billing.settings.get() (shopName, shopAddress, shopPhone, shopGst, shopState...).
 * Useful: bill.kind ('invoice' | 'challan'), bill.status ('cancelled'), bill.lines, bill.returns (credit notes), bill.supply
 * ('cgst' | 'igst' | 'none'), bill.cgst / sgst / igst / gst / roundOff, bill.dueDate, bill.transport / lr / vehicle / bundles / agent,
 * App.billing.due(bill).
 */
(() => {
  'use strict';
  const App = window.App;
  const { node } = App;
  const B = () => App.billing;
  const money = n => App.money(n);
  const dateText = iso => App.prettyDate(new Date(iso));
  const dueText = d => (d ? App.prettyDate(new Date(d + 'T00:00:00')) : '');

  const CSS = `
.bdoc { background: #fff; color: #111; border: 1px solid var(--line, #ddd); border-radius: 12px; padding: 16px; font-size: .88rem; line-height: 1.4; position: relative; overflow: hidden; }
.bdoc h2 { margin: 0; font-size: 1.15rem; letter-spacing: .04em; }
.bdoc .bdoc-head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 8px; }
.bdoc .bdoc-shop { font-weight: 700; font-size: 1rem; }
.bdoc .bdoc-small { font-size: .78rem; color: #444; overflow-wrap: anywhere; }
.bdoc .bdoc-title { text-align: end; flex: none; }
.bdoc .bdoc-meta { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 10px 0; }
@media (max-width: 480px) { .bdoc .bdoc-meta { grid-template-columns: 1fr; } }
.bdoc .bdoc-meta dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 1px 8px; font-size: .78rem; }
.bdoc .bdoc-meta dt { color: #555; }
.bdoc .bdoc-meta dd { margin: 0; overflow-wrap: anywhere; }
.bdoc table { width: 100%; border-collapse: collapse; margin-top: 6px; }
.bdoc th, .bdoc td { padding: 5px 4px; border-bottom: 1px solid #ccc; text-align: start; vertical-align: top; }
.bdoc th { font-size: .72rem; text-transform: uppercase; letter-spacing: .03em; border-bottom: 2px solid #111; }
.bdoc td.sizes { font-size: .8rem; color: #222; }
.bdoc .num { text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; }
.bdoc .bdoc-totals { margin-top: 10px; margin-inline-start: auto; width: min(280px, 100%); }
.bdoc .bdoc-totals div { display: flex; justify-content: space-between; padding: 2px 0; font-variant-numeric: tabular-nums; }
.bdoc .bdoc-totals .big { border-top: 2px solid #111; margin-top: 4px; padding-top: 5px; font-weight: 800; font-size: 1.02rem; }
.bdoc .bdoc-sign { display: flex; justify-content: space-between; margin-top: 34px; font-size: .78rem; color: #444; }
.bdoc .bdoc-sign span { border-top: 1px solid #444; padding-top: 4px; min-width: 38%; text-align: center; }
.bdoc .bdoc-stamp { position: absolute; inset: 40% 0 auto 0; text-align: center; font-size: 2.6rem; font-weight: 900; color: #c4283f33; transform: rotate(-14deg); pointer-events: none; }
.bdoc .bdoc-returns { margin-top: 10px; font-size: .8rem; color: #444; }
`;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);

  const qtyTotal = lines => lines.reduce((s, l) => s + l.qty, 0);
  const sizeOrder = s => { const i = App.SIZES.indexOf(String(s)); return i < 0 ? 99 : i; };

  /** One row per design + colour + rate: { design, name, colour, rate, sizes:[{size,qty}], qty, amount }. */
  function groupLines(bill) {
    const map = new Map();
    bill.lines.forEach(l => {
      const k = [l.design, l.colour, l.rate].join('|');
      let g = map.get(k);
      if (!g) { g = { design: l.design, name: l.name || '', colour: l.colour, rate: l.rate, sizes: [], qty: 0, amount: 0 }; map.set(k, g); }
      g.sizes.push({ size: l.size, qty: l.qty }); g.qty += l.qty; g.amount += l.qty * l.rate;
    });
    const out = [...map.values()];
    out.forEach(g => { g.sizes.sort((a, b) => sizeOrder(a.size) - sizeOrder(b.size)); g.amount = B().r2(g.amount); });
    return out;
  }
  const sizeText = g => g.sizes.map(s => `${s.size}x${s.qty}`).join(', ');
  const itemText = (g, bill) => `Design ${g.design} · ${g.colour}${bill.hsn ? ' (HSN ' + bill.hsn + ')' : ''}`;

  /** Customer address lines. Old bills have no customerAddress: fall back to the party's saved address. */
  function addressLines(bill) {
    let t = bill.customerAddress;
    if (typeof t !== 'string') { const c = bill.customerId && App.customers ? App.customers.get(bill.customerId) : null; t = c ? App.customers.addressText(c) : ''; }
    return t.split('\n').map(s => s.trim()).filter(Boolean);
  }
  const partyName = bill => bill.customerName || 'Cash sale (old bill)';
  const docTitle = bill => bill.kind === 'challan' ? 'DELIVERY CHALLAN' : (bill.gstRate > 0 ? 'TAX INVOICE' : 'INVOICE');

  /** Key / value facts shown in the details block (both screen and PDF use this). */
  function facts(bill) {
    const f = [];
    if (bill.placeOfSupply) f.push(['Place of supply', bill.placeOfSupply]);
    if (bill.fromChallan) f.push(['Challan', bill.fromChallan]);
    if (bill.kind === 'invoice' && bill.dueDate) f.push(['Due on', dueText(bill.dueDate) + (bill.creditDays ? ` (${bill.creditDays} days)` : '')]);
    if (bill.transport) f.push(['Transport', bill.transport]);
    if (bill.lr) f.push(['LR no.', bill.lr]);
    if (bill.vehicle) f.push(['Vehicle no.', bill.vehicle]);
    if (bill.bundles) f.push(['Bundles', String(bill.bundles) + (bill.pcsPerBundle ? ` (${bill.pcsPerBundle} pcs each)` : '')]);
    if (bill.agent) f.push(['Agent', bill.agent]);
    return f;
  }
  /** Money rows under the table: [label, amount, 'big'?]. Challans have none. */
  function totalRows(bill) {
    const rows = [];
    if (bill.kind === 'challan') return rows;
    rows.push(['Subtotal', bill.subtotal]);
    if (bill.discount > 0) rows.push([bill.discType === 'pct' ? `Discount (${bill.discValue}%)` : 'Discount', -bill.discount]);
    if (bill.supply === 'cgst') { rows.push([`CGST (${bill.gstRate / 2}%)`, bill.cgst]); rows.push([`SGST (${bill.gstRate / 2}%)`, bill.sgst]); }
    else if (bill.supply === 'igst') rows.push([`IGST (${bill.gstRate}%)`, bill.igst]);
    else if (bill.gstRate > 0) rows.push([`GST (${bill.gstRate}%)`, bill.gst]);
    if (bill.roundOff) rows.push(['Round off', bill.roundOff]);
    rows.push(['Total', bill.total, 'big']);
    if (bill.paid > 0) rows.push(['Paid', bill.paid]);
    const due = B().due(bill);
    if (due > 0) rows.push(['Balance due', due, 'big']);
    return rows;
  }
  const signed = n => (n < 0 ? '- ' : n > 0 && false ? '+ ' : '') + money(Math.abs(n));

  /** 12450 -> "Rupees Twelve Thousand Four Hundred Fifty Only" (Indian style: Crore, Lakh, Thousand). Paise are added when present. */
  const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const below100 = n => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''));
  const below1000 = n => (n >= 100 ? ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + below100(n % 100) : '') : below100(n));
  function wordsOf(n) {
    if (n === 0) return 'Zero';
    const parts = [];
    [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']].forEach(([size, name]) => {
      const q = Math.floor(n / size); n %= size;
      if (q) parts.push(below1000(q) + ' ' + name);   // a count above 99 crore reads "Hundred ... Crore", which is still right
    });
    if (n) parts.push(below1000(n));
    return parts.join(' ');
  }
  function amountWords(total) {
    const v = Math.round(Math.abs(Number(total) || 0) * 100);
    const rupees = Math.floor(v / 100), paise = v % 100;
    return 'Rupees ' + wordsOf(rupees) + (paise ? ' and ' + below100(paise) + ' Paise' : '') + ' Only';
  }

  function element(bill, shop) {
    const challan = bill.kind === 'challan';
    const doc = node('div', 'bdoc');
    const head = node('div', 'bdoc-head');
    const left = node('div');
    if (shop.shopLogo) { const img = node('img'); img.src = shop.shopLogo; img.alt = ''; img.style.cssText = 'max-height:56px;max-width:160px;display:block;margin-bottom:6px'; left.append(img); } // Settings > Business details
    left.append(node('div', 'bdoc-shop', shop.shopName || 'Your shop name'));
    [shop.shopAddress, shop.shopPhone ? 'Phone ' + shop.shopPhone : '', shop.shopEmail, shop.shopGst ? 'GSTIN ' + shop.shopGst : '', bill.shopState || shop.shopState]
      .filter(Boolean).forEach(t => left.append(node('div', 'bdoc-small', t)));
    const right = node('div', 'bdoc-title');
    right.append(node('h2', '', docTitle(bill)), node('div', '', 'No. ' + bill.number), node('div', 'bdoc-small', dateText(bill.date)));
    head.append(left, right);
    doc.append(head);

    const meta = node('div', 'bdoc-meta');
    const to = node('div');
    to.append(node('div', 'bdoc-small', challan ? 'Delivered to' : 'Bill to'), node('strong', '', partyName(bill)));
    if (bill.customerContact) to.append(node('div', 'bdoc-small', 'Attn: ' + bill.customerContact));
    addressLines(bill).forEach(t => to.append(node('div', 'bdoc-small', t)));
    if (bill.customerPhone) to.append(node('div', 'bdoc-small', 'Phone ' + bill.customerPhone));
    if (bill.customerGst) to.append(node('div', 'bdoc-small', 'GSTIN ' + bill.customerGst));
    meta.append(to);
    const fs = facts(bill);
    if (fs.length) {
      const dl = node('dl');
      fs.forEach(([k, v]) => { dl.append(node('dt', '', k), node('dd', '', v)); });
      meta.append(dl);
    }
    doc.append(meta);

    const t = node('table');
    const cols = challan ? ['#', 'Item', 'Sizes', 'Qty'] : ['#', 'Item', 'Sizes', 'Qty', 'Rate', 'Amount'];
    const thead = node('thead'); const hr = node('tr');
    cols.forEach((c, i) => hr.append(node('th', i >= 3 ? 'num' : '', c)));
    thead.append(hr); t.append(thead);
    const tb = node('tbody');
    groupLines(bill).forEach((g, i) => {
      const tr = node('tr');
      tr.append(node('td', '', String(i + 1)), node('td', '', itemText(g, bill)), node('td', 'sizes', sizeText(g)), node('td', 'num', String(g.qty)));
      if (!challan) tr.append(node('td', 'num', money(g.rate)), node('td', 'num', money(g.amount)));
      tb.append(tr);
    });
    t.append(tb); doc.append(t);

    const totals = node('div', 'bdoc-totals');
    const row = (label, value, cls) => { const d = node('div', cls || ''); d.append(node('span', '', label), node('span', '', value)); totals.append(d); };
    row('Total pieces', String(qtyTotal(bill.lines)));
    totalRows(bill).forEach(([a, v, cls]) => row(a, signed(v), cls));
    doc.append(totals);
    if (!challan) {   // invoices only: amount in words, and the UPI QR to pay by (Settings > Business details)
      const pay = node('div', 'bdoc-pay');
      if (shop.shopQr) { const q = node('img', 'bdoc-qr'); q.src = shop.shopQr; q.alt = 'UPI QR code'; q.style.cssText = 'width:84px;height:84px;object-fit:contain;flex:none'; pay.append(q); }
      const w = node('div'); w.append(node('div', 'bdoc-small', 'Amount in words'), node('strong', '', amountWords(bill.total)));
      if (shop.shopQr) w.append(node('div', 'bdoc-small', 'Scan to pay by UPI'));
      pay.append(w);
      pay.style.cssText = 'display:flex;gap:12px;align-items:center;margin-top:10px';
      doc.append(pay);
    }

    if (bill.returns.length) {
      const r = node('div', 'bdoc-returns');
      bill.returns.forEach(x => r.append(node('div', '', `${x.kind === 'cancel' ? 'Cancelled' : 'Credit note ' + x.ref}, ${dateText(x.time)}: ${qtyTotal(x.lines)} pcs${x.kind === 'return' && !challan ? ', credit ' + money(x.value) : ''}`)));
      doc.append(r);
    }
    if (bill.note) doc.append(node('div', 'bdoc-returns', 'Remarks: ' + bill.note));
    // From Settings > Business details: bank details and the terms/footer text.
    if (!challan && shop.shopBank) doc.append(node('div', 'bdoc-returns', 'Bank details: ' + shop.shopBank));
    if (shop.shopTerms) doc.append(node('div', 'bdoc-returns', shop.shopTerms));
    const sign = node('div', 'bdoc-sign');
    sign.append(node('span', '', challan ? 'Received by' : 'Party signature'), node('span', '', 'Authorised signatory'));
    doc.append(sign);
    if (bill.status === 'cancelled') doc.append(node('div', 'bdoc-stamp', 'CANCELLED'));
    return doc;
  }

  function text(bill, shop) {
    const challan = bill.kind === 'challan';
    const out = [];
    out.push(`*${shop.shopName || 'Invoice'}*`);
    out.push(`${challan ? 'Delivery challan' : 'Invoice'} ${bill.number} · ${dateText(bill.date)}`);
    if (bill.customerName) out.push(`To: ${bill.customerName}`);
    addressLines(bill).forEach(t => out.push(t));
    facts(bill).filter(([k]) => ['Due on', 'Transport', 'LR no.', 'Vehicle no.', 'Bundles'].includes(k)).forEach(([k, v]) => out.push(`${k}: ${v}`));
    out.push('');
    groupLines(bill).forEach(g => out.push(`Design ${g.design} · ${g.colour}: ${sizeText(g)} = ${g.qty} pcs` + (challan ? '' : ` @ ${money(g.rate)} = ${money(g.amount)}`)));
    out.push('');
    out.push(`Pieces: ${qtyTotal(bill.lines)}`);
    totalRows(bill).forEach(([a, v, cls]) => out.push(cls ? `*${a}: ${signed(v)}*` : `${a}: ${signed(v)}`));
    if (bill.status === 'cancelled') out.push('(This bill is CANCELLED)');
    if (shop.shopPhone) out.push('', shop.shopPhone);
    return out.join('\n');
  }

  /* ---------- PDF (same layout as element(), drawn with App.pdf from js/pdf.js) ---------- */
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pdfDate = iso => { const d = new Date(iso); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
  const rs = n => (n < 0 ? '- ' : '') + 'Rs. ' + App.pdf.inr(Math.abs(n), 2);

  /** File name for the saved / shared PDF, e.g. Invoice-A-0001_2026-12-02.pdf */
  function fileName(bill) {
    return `${bill.kind === 'challan' ? 'Challan' : 'Invoice'}-${String(bill.number).replace(/[^A-Za-z0-9-]/g, '')}_${App.dateStamp(new Date(bill.date))}.pdf`;
  }

  /** Draw the bill as a PDF (A4, as many pages as needed). Returns the App.pdf document: call .blob() on it. */
  /** Logo for the PDF header, top-left, kept in proportion, at most maxW x maxH points. `logo` comes from App.pdf.loadImage().
   *  Returns the width used (0 when there is no logo) so the shop name block can move right. Swap this when the format changes. */
  function drawLogo(d, logo, x, y, maxW, maxH) {
    if (!logo || !logo.data) return { w: 0, h: 0 };
    const k = Math.min(maxW / logo.w, maxH / logo.h);
    const w = logo.w * k, h = logo.h * k;
    d.image(logo, x, y, w, h);
    return { w, h };
  }

  /** opts.logo = await App.pdf.loadImage(shop.shopLogo) (done by bill-share.js; optional, no logo = no gap). */
  function pdf(bill, shop, opts = {}) {
    const challan = bill.kind === 'challan';
    const title = docTitle(bill);
    const d = App.pdf.create({ title: `${title} ${bill.number}` });
    const M = 36, R = d.w - M, BOTTOM = d.h - 52;
    const GREY = [0.35, 0.35, 0.35], LIGHT = [0.8, 0.8, 0.8];
    let y = M + 12;
    const ensure = h => { if (y + h > BOTTOM) { d.addPage(); y = M + 10; return true; } return false; };

    // header: shop on the left, document title on the right
    const lg = drawLogo(d, opts.logo, M, M, 120, 51);   // max height about 18 mm
    const LX0 = lg.w ? M + lg.w + 10 : M;               // shop block starts after the logo
    d.text(LX0, y, shop.shopName || 'Your shop name', { size: 16, bold: true });
    d.text(R, y, title, { size: 15, bold: true, align: 'r' });
    d.text(R, y + 15, 'No. ' + bill.number, { size: 10, bold: true, align: 'r' });
    d.text(R, y + 28, pdfDate(bill.date), { size: 9, align: 'r', color: GREY });
    let yl = y + 15;
    d.wrap(shop.shopAddress || '', 300 - (LX0 - M), 9).filter(Boolean).concat(shop.shopPhone ? ['Phone ' + shop.shopPhone] : [], shop.shopEmail ? [shop.shopEmail] : [], shop.shopGst ? ['GSTIN ' + shop.shopGst] : [], (bill.shopState || shop.shopState) ? [bill.shopState || shop.shopState] : [])
      .forEach(t => { d.text(LX0, yl, t, { size: 9, color: GREY }); yl += 12; });
    y = Math.max(yl, y + 34, M + lg.h + 8) + 2;
    d.line(M, y, R, y, { w: 1.6 });
    y += 16;

    // party (left) and facts (right)
    const top = y;
    d.text(M, y, challan ? 'DELIVERED TO' : 'BILL TO', { size: 8, color: GREY });
    y += 13;
    d.text(M, y, partyName(bill), { size: 11, bold: true });
    y += 13;
    const cust = [];
    if (bill.customerContact) cust.push('Attn: ' + bill.customerContact);
    addressLines(bill).forEach(t => d.wrap(t, 250, 9).forEach(x => cust.push(x)));
    if (bill.customerPhone) cust.push('Phone ' + bill.customerPhone);
    if (bill.customerGst) cust.push('GSTIN ' + bill.customerGst);
    cust.forEach(t => { d.text(M, y, t, { size: 9, color: GREY }); y += 12; });
    let yr = top;
    facts(bill).forEach(([k, v]) => {
      d.wrap(v, 150, 9).forEach((line, i) => { if (i === 0) d.text(R - 230, yr, k, { size: 8.5, color: GREY }); d.text(R - 150, yr, line, { size: 9 }); yr += 12; });
    });
    y = Math.max(y, yr) + 8;

    // table columns (x positions)
    const X = challan ? { n: M, item: M + 24, sizes: M + 250, qty: R } : { n: M, item: M + 24, sizes: M + 215, qty: R - 120, rate: R - 62, amt: R };
    const itemW = X.sizes - X.item - 8;
    const sizesW = (challan ? X.qty - 40 : X.qty - 30) - X.sizes;
    const head = () => {
      d.rect(M, y - 11, R - M, 17, { fill: [0.93, 0.93, 0.93] });
      const o = { size: 8, bold: true };
      d.text(X.n + 2, y, '#', o); d.text(X.item, y, 'ITEM', o); d.text(X.sizes, y, 'SIZES x QTY', o);
      d.text(X.qty, y, 'QTY', { ...o, align: 'r' });
      if (!challan) { d.text(X.rate, y, 'RATE', { ...o, align: 'r' }); d.text(X.amt - 2, y, 'AMOUNT', { ...o, align: 'r' }); }
      y += 9;
    };
    head();
    groupLines(bill).forEach((g, i) => {
      const itemLines = d.wrap(itemText(g, bill), itemW, 9);
      const sizeLines = d.wrap(sizeText(g), sizesW, 9);
      const h = Math.max(itemLines.length, sizeLines.length) * 11 + 7;
      if (ensure(h + 4)) { head(); }
      const ty = y + 10;
      d.text(X.n + 2, ty, String(i + 1), { size: 9 });
      itemLines.forEach((t, k) => d.text(X.item, ty + k * 11, t, { size: 9 }));
      sizeLines.forEach((t, k) => d.text(X.sizes, ty + k * 11, t, { size: 9 }));
      d.text(X.qty, ty, String(g.qty), { size: 9, align: 'r' });
      if (!challan) { d.text(X.rate, ty, App.pdf.inr(g.rate, 2), { size: 9, align: 'r' }); d.text(X.amt - 2, ty, App.pdf.inr(g.amount, 2), { size: 9, align: 'r' }); }
      y += h;
      d.line(M, y, R, y, { w: 0.4, color: LIGHT });
    });
    y += 8;

    // totals
    const rows = [['Total pieces', String(qtyTotal(bill.lines))]].concat(totalRows(bill).map(([a, v, big]) => [a, rs(v), big ? 1 : 0]));
    ensure(Math.max(rows.length * 15 + 12, !challan && opts.qr ? 96 : 0) + (challan ? 0 : 24));
    const totalsTop = y - 8;
    const LX = R - 200;
    rows.forEach(([a, b, big]) => {
      if (big) { y += 3; d.line(LX, y - 11, R, y - 11, { w: 1.2 }); }
      d.text(LX, y, a, { size: big ? 11 : 9.5, bold: !!big });
      d.text(R, y, b, { size: big ? 11 : 9.5, bold: !!big, align: 'r' });
      y += 15;
    });

    // invoices: UPI QR (left, level with the totals) and the amount in words
    if (!challan) {
      const QS = 78, qy = totalsTop;
      if (opts.qr && opts.qr.data) { d.image(opts.qr, M, qy, QS, QS); d.text(M + QS / 2, qy + QS + 10, 'Scan to pay by UPI', { size: 7.5, color: GREY, align: 'c' }); y = Math.max(y, qy + QS + 16); }
      const words = d.wrap('Amount in words: ' + amountWords(bill.total), R - M, 9, true);
      ensure(words.length * 12 + 8);
      words.forEach((line, i) => d.text(M, y + 4 + i * 12, line, { size: 9, bold: true }));
      y += words.length * 12 + 8;
    }

    // credit notes, remarks
    const extra = [];
    bill.returns.forEach(x => extra.push(`${x.kind === 'cancel' ? 'Cancelled' : 'Credit note ' + x.ref}, ${pdfDate(x.time)}: ${qtyTotal(x.lines)} pcs${x.kind === 'return' && !challan ? ', credit ' + rs(x.value) : ''}`));
    if (bill.note) d.wrap('Remarks: ' + bill.note, R - M, 9).forEach(t => extra.push(t));
    if (extra.length) {
      y += 6; ensure(extra.length * 12 + 6);
      extra.forEach(t => { d.text(M, y, t, { size: 9, color: GREY }); y += 12; });
    }

    // bank details and terms (Settings > Business details)
    const foot = [];
    if (!challan && shop.shopBank) d.wrap('Bank details: ' + shop.shopBank, R - M, 9).forEach(x => foot.push(x));
    if (shop.shopTerms) d.wrap(shop.shopTerms, R - M, 9).forEach(x => foot.push(x));
    if (foot.length) { y += 6; ensure(foot.length * 12 + 6); foot.forEach(x => { d.text(M, y, x, { size: 9, color: GREY }); y += 12; }); }

    // signatures
    ensure(70); y += 44;
    d.line(M, y, M + 190, y, { w: 0.6, color: GREY }); d.line(R - 190, y, R, y, { w: 0.6, color: GREY });
    d.text(M + 95, y + 11, challan ? 'Received by' : 'Party signature', { size: 8.5, color: GREY, align: 'c' });
    d.text(R - 95, y + 11, 'Authorised signatory', { size: 8.5, color: GREY, align: 'c' });

    // on every page: footer, and the CANCELLED stamp
    const n = d.pages;
    for (let p = 0; p < n; p++) {
      d.setPage(p);
      d.text(d.w / 2, d.h - 26, `${bill.number} - page ${p + 1} of ${n}`, { size: 8, color: GREY, align: 'c' });
      if (bill.status === 'cancelled') d.text(d.w / 2, d.h / 2, 'CANCELLED', { size: 72, bold: true, color: [0.96, 0.82, 0.85], rotate: 25 });
    }
    return d;
  }

  App.billTemplate = { element, text, pdf, fileName, groupLines, amountWords };
})();
