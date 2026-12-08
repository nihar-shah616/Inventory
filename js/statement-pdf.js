/* statement-pdf.js - the party statement as a clean A4 PDF (shop header, party, period, opening balance,
 * invoices / payments / returns with a running balance, ageing 0-30 / 31-60 / 61+ days, closing balance).
 *   App.statementPdf.make(partyId) -> { blob, name }
 *   App.statementPdf.share(partyId) / .exportPdf(partyId)   (buttons on the Party statement screen)
 * Uses the same tiny PDF writer as the bills (pdf.js); the file save / share step is App.backup.saveOrShare. */
(() => {
  'use strict';
  const App = window.App;
  const B = App.billing;
  const inr = n => (n < 0 ? '- ' : '') + 'Rs. ' + App.pdf.inr(Math.abs(n), 2);
  const day = iso => (iso ? App.prettyDate(new Date(String(iso).length === 10 ? iso + 'T00:00:00' : iso)) : '');

  async function make(partyId) {
    const p = App.customers.get(partyId);
    if (!p) throw new Error('shop not found');
    const st = B.statement(partyId);
    const shop = B.settings.get();
    let logo = null;
    try { logo = await App.pdf.loadImage(shop.shopLogo, 300); } catch { logo = null; }

    const d = App.pdf.create({ title: 'Statement ' + p.name });
    const M = 36, R = d.w - M, BOTTOM = d.h - 52;
    const GREY = [0.35, 0.35, 0.35], LIGHT = [0.8, 0.8, 0.8];
    let y = M + 12;
    const ensure = h => { if (y + h > BOTTOM) { d.addPage(); y = M + 10; return true; } return false; };

    // header
    let lw = 0, lh = 0;
    if (logo && logo.data) { const k = Math.min(120 / logo.w, 51 / logo.h); lh = logo.h * k; d.image(logo, M, M, logo.w * k, lh); lw = logo.w * k + 10; }
    d.text(M + lw, y, shop.shopName || 'Your shop name', { size: 16, bold: true });
    d.text(R, y, 'STATEMENT OF ACCOUNT', { size: 13, bold: true, align: 'r' });
    d.text(R, y + 14, 'As on ' + App.prettyDate(new Date()), { size: 9, align: 'r', color: GREY });
    let yl = y + 15;
    d.wrap(shop.shopAddress || '', 280 - lw, 9).filter(Boolean).concat(shop.shopPhone ? ['Phone ' + shop.shopPhone] : [], shop.shopGst ? ['GSTIN ' + shop.shopGst] : [])
      .forEach(t => { d.text(M + lw, yl, t, { size: 9, color: GREY }); yl += 12; });
    y = Math.max(yl, y + 34, M + lh + 8) + 4;
    d.line(M, y, R, y, { w: 1.6 });
    y += 16;

    // party and period
    d.text(M, y, 'ACCOUNT OF', { size: 8, color: GREY });
    const periodY = y;   // the period sits on this short line, so a long name or address never reaches it
    y += 13;
    d.text(M, y, p.name, { size: 12, bold: true });
    y += 13;
    const info = [p.contact ? 'Attn: ' + p.contact : '', p.phone ? 'Phone ' + p.phone : '', p.gst ? 'GSTIN ' + p.gst : '', [p.address, p.area, p.pincode].filter(Boolean).join(', ')].filter(Boolean);
    info.forEach(t => d.wrap(t, 260, 9).forEach(x => { d.text(M, y, x, { size: 9, color: GREY }); y += 12; }));
    const rows = st.rows || [];
    const dated = rows.filter(r => r.time);
    const period = dated.length ? `${day(dated[0].time)} to ${day(dated[dated.length - 1].time)}` : 'No entries yet';
    const openRow = rows.find(r => r.type === 'opening');
    d.text(R, periodY, 'Period: ' + period, { size: 9, align: 'r' });
    y += 8;
    if (openRow) { d.text(M, y, 'Opening balance: ' + inr(openRow.balance), { size: 9.5, bold: true }); y += 16; }

    // table
    const X = { date: M + 2, text: M + 74, debit: R - 165, credit: R - 85, bal: R };
    const textW = X.debit - X.text - 60;
    const head = () => {
      d.rect(M, y - 11, R - M, 17, { fill: [0.93, 0.93, 0.93] });
      const o = { size: 8, bold: true };
      d.text(X.date, y, 'DATE', o); d.text(X.text, y, 'ENTRY', o);
      d.text(X.debit, y, 'BILLED', { ...o, align: 'r' }); d.text(X.credit, y, 'RECEIVED', { ...o, align: 'r' }); d.text(X.bal, y, 'BALANCE', { ...o, align: 'r' });
      y += 9;
    };
    head();
    rows.filter(r => r.type !== 'opening').forEach(r => {
      const label = [r.text, r.ref && r.ref !== r.text ? '(' + r.ref + ')' : ''].filter(Boolean).join(' ');
      const lines = d.wrap(label, textW, 9);
      const h = lines.length * 11 + 7;
      if (ensure(h + 4)) head();
      const ty = y + 10;
      d.text(X.date, ty, day(r.time), { size: 8.5 });
      lines.forEach((t, i) => d.text(X.text, ty + i * 11, t, { size: 9 }));
      if (r.debit > 0) d.text(X.debit, ty, App.pdf.inr(r.debit, 2), { size: 9, align: 'r' });
      if (r.credit > 0) d.text(X.credit, ty, App.pdf.inr(r.credit, 2), { size: 9, align: 'r' });
      d.text(X.bal, ty, App.pdf.inr(r.balance, 2), { size: 9, align: 'r' });
      y += h;
      d.line(M, y, R, y, { w: 0.4, color: LIGHT });
    });
    if (!rows.filter(r => r.type !== 'opening').length) { y += 14; d.text(M, y, 'No bills or payments yet.', { size: 9, color: GREY }); y += 8; }
    y += 14;

    // ageing and closing balance
    ensure(110);
    d.text(M, y, 'AGEING OF WHAT IS DUE', { size: 8, color: GREY });
    y += 14;
    const a = st.ageing || { b0: 0, b31: 0, b61: 0 };
    const cw = (R - M) / 3;
    [['0 to 30 days', a.b0], ['31 to 60 days', a.b31], ['61+ days', a.b61]].forEach(([l, v], i) => {
      d.rect(M + i * cw, y - 10, cw - 6, 34, { stroke: LIGHT, w: 0.6 });
      d.text(M + i * cw + 8, y + 2, l, { size: 8, color: GREY });
      d.text(M + i * cw + 8, y + 17, inr(v), { size: 11, bold: true });
    });
    y += 46;
    d.line(R - 280, y - 12, R, y - 12, { w: 1.2 });
    d.text(R - 280, y, st.closing >= 0 ? 'Closing balance (due)' : 'Closing balance (credit)', { size: 10, bold: true });
    d.text(R, y, inr(Math.abs(st.closing)), { size: 12, bold: true, align: 'r' });

    const n = d.pages;
    for (let i = 0; i < n; i++) { d.setPage(i); d.text(d.w / 2, d.h - 26, `${p.name} - statement - page ${i + 1} of ${n}`, { size: 8, color: GREY, align: 'c' }); }
    const name = `Statement-${p.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}_${App.dateStamp()}.pdf`;
    return { blob: d.blob(), name };
  }

  async function run(partyId, share) {
    try {
      const { blob, name } = await make(partyId);
      const r = await App.backup.saveOrShare(blob, name, share);
      if (r === 'cancelled') return;
      App.ui.notify(r === 'shared' ? 'Statement shared.' : 'Statement PDF saved: ' + name, 'success');
    } catch (e) {
      console.error('Statement PDF failed', e);
      App.ui.notify('Could not make the statement PDF.', 'error');
    }
  }
  App.statementPdf = { make, share: id => run(id, true), exportPdf: id => run(id, false) };
})();
