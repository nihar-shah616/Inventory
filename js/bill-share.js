/* bill-share.js - turn a bill into a PDF file and hand it to the phone: save it, or share it to WhatsApp, Gmail, Drive...
 * The PDF is built only when the owner taps (nothing is generated in advance). The layout comes from App.billTemplate.pdf().
 *
 *   App.billShare.exportPdf(bill)  -> saves/downloads Invoice-A-0001_2026-12-02.pdf
 *   App.billShare.share(bill)      -> phone share sheet with the PDF file (WhatsApp, Gmail, Drive ...).
 *                                     If the browser cannot share files: downloads the PDF and offers a WhatsApp text link.
 *   App.billShare.whatsappText(bill) -> opens wa.me with the plain bill text (no file)
 */
(() => {
  'use strict';
  const App = window.App;
  const ui = App.ui;

  const make = async bill => {
    const shop = App.billing.settings.get();
    let logo = null;                                   // a logo that cannot be read is skipped, the PDF is still made
    try { logo = await App.pdf.loadImage(shop.shopLogo, 300); } catch { logo = null; }
    let qr = null;
    try { qr = await App.pdf.loadImage(shop.shopQr, 400); } catch { qr = null; }
    const blob = App.billTemplate.pdf(bill, shop, { logo, qr }).blob();
    return { blob, name: App.billTemplate.fileName(bill), shop };
  };

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener';
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function whatsappText(bill) {
    const shop = App.billing.settings.get();
    let phone = String(bill.customerPhone || '').replace(/\D/g, '');
    if (phone.length === 11 && phone[0] === '0') phone = phone.slice(1);   // 098765... -> 98765...
    if (phone.length === 10 && shop.countryCode) phone = String(shop.countryCode).replace(/\D/g, '') + phone;
    window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(App.billTemplate.text(bill, shop)), '_blank', 'noopener');
  }

  async function exportPdf(bill) {
    try {
      const { blob, name } = await make(bill);
      download(blob, name);
      ui.notify(`PDF saved: ${name}`, 'success');
    } catch (e) {
      console.error('PDF failed', e);
      ui.notify('Could not make the PDF. Try Print instead.', 'error');
    }
  }

  async function share(bill) {
    let made;
    try { made = await make(bill); } catch (e) { console.error('PDF failed', e); ui.notify('Could not make the PDF. Try Print instead.', 'error'); return; }
    const { blob, name, shop } = made;
    const label = `${bill.kind === 'challan' ? 'Challan' : 'Invoice'} ${bill.number}`;
    try {
      const file = new File([blob], name, { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: label, text: `${label}${shop.shopName ? ' from ' + shop.shopName : ''}` });
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;        // the owner closed the share sheet
      console.warn('File share failed, saving instead', e);
    }
    // Fallback: this browser cannot share files. Save the PDF and offer the plain-text WhatsApp message.
    download(blob, name);
    const v = await ui.dialog({
      title: 'PDF saved',
      text: `${name} is saved on this phone (Downloads). This browser cannot send files straight to other apps. Open WhatsApp, Gmail or Drive and attach the file, or send the bill as a WhatsApp message.`,
      actions: [{ label: 'Close', value: 'close' }, { label: 'WhatsApp message', value: 'wa', kind: 'primary' }]
    });
    if (v === 'wa') whatsappText(bill);
  }

  App.billShare = { exportPdf, share, whatsappText, make };
})();
