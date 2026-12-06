import { rs2, billNo, clock, fmtDate, tableLabel } from '../util.js';

const amt = n => (Number.isInteger(Math.round(n * 100) / 100) ? String(Math.round(n)) : (Math.round(n * 100) / 100).toFixed(2));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function css(width) {
  return `@page { size: ${width}mm auto; margin: 0 }
  * { box-sizing: border-box; margin: 0; padding: 0 }
  body { width: ${width}mm; padding: 3mm 3.5mm 6mm; font-family: 'Courier New', ui-monospace, monospace; font-size: ${width < 70 ? 10.5 : 12}px; color: #000; line-height: 1.35 }
  .c { text-align: center } .b { font-weight: 700 } .big { font-size: 1.35em; font-weight: 700 } .xl { font-size: 1.7em; font-weight: 800 }
  img { display: block; width: 78%; margin: 0 auto 2mm }
  hr { border: 0; border-top: 1px dashed #000; margin: 1.6mm 0 }
  .r { display: flex; justify-content: space-between; gap: 2mm }
  .r span:first-child { flex: 1 }
  table { width: 100%; border-collapse: collapse } td, th { padding: .4mm 0; vertical-align: top; text-align: left }
  th { border-bottom: 1px dashed #000; font-weight: 700 } .n { text-align: right; white-space: nowrap; padding-left: 1.5mm }
  .note { font-size: .9em; font-style: italic }`;
}

function printHtml(html, width = 80) {
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(f);
  const d = f.contentDocument;
  d.open();
  d.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>${css(width)}</style></head><body>${html}</body></html>`);
  d.close();
  const go = () => {
    f.contentWindow.focus();
    f.contentWindow.print();
    setTimeout(() => f.remove(), 1500);
  };
  const imgs = [...d.images];
  if (!imgs.length) return setTimeout(go, 50);
  let left = imgs.length;
  const done = () => { if (--left <= 0) go(); };
  imgs.forEach(i => (i.complete ? done() : (i.onload = i.onerror = done)));
}

/** Customer bill. `estimate` prints "ESTIMATE" instead of a tax invoice. */
export function printBill(order, settings, { estimate = false } = {}) {
  const s = settings || {};
  const width = Number(s.print_width) || 80;
  const items = order.items.filter(i => !i.void);
  // Merge the same dish across KOTs so the bill is short.
  const merged = [];
  for (const i of items) {
    const m = merged.find(x => x.name === i.name && x.price === i.price);
    if (m) m.qty += i.qty; else merged.push({ name: i.name, price: i.price, qty: i.qty });
  }
  const rate = Number(s.gst_rate) || 0;
  const paid = order.payments || [];
  const when = order.paid_at || order.billed_at || order.created_at;
  const html = `
    <img src="${location.origin}/logo-print.png" alt="">
    <div class="c">${s.tagline ? esc(s.tagline) + '<br>' : ''}${s.address ? esc(s.address).replace(/\n/g, '<br>') + '<br>' : ''}${s.phone ? 'Ph: ' + esc(s.phone) + '<br>' : ''}${s.gstin ? 'GSTIN: ' + esc(s.gstin) : ''}</div>
    <hr><div class="c b">${estimate ? 'ESTIMATE (NOT A BILL)' : rate ? 'TAX INVOICE' : 'BILL'}</div><hr>
    <div class="r"><span>Bill: ${estimate ? '—' : billNo(order.bill_no)}</span><span>${fmtDate(when, { day: '2-digit', month: '2-digit', year: '2-digit' })} ${clock(when)}</span></div>
    <div class="r"><span>${order.type === 'parcel' ? 'Parcel' : 'Table'}: ${esc(tableLabel(order))}</span><span>${order.guests ? 'Guests: ' + order.guests : ''}</span></div>
    ${order.waiter ? `<div>Served by: ${esc(order.waiter.name)}</div>` : ''}
    ${order.customer_name || order.customer_phone ? `<div>Customer: ${esc(order.customer_name || '')} ${esc(order.customer_phone || '')}</div>` : ''}
    <hr>
    <table><tr><th>Item</th><th class="n">Qty</th><th class="n">Rate</th><th class="n">Amt</th></tr>
    ${merged.map(i => `<tr><td>${esc(i.name)}</td><td class="n">${i.qty}</td><td class="n">${amt(i.price)}</td><td class="n">${amt(i.price * i.qty)}</td></tr>`).join('')}
    </table><hr>
    <div class="r"><span>Subtotal</span><span>${rs2(order.subtotal)}</span></div>
    ${order.discount ? `<div class="r"><span>Discount${order.discount_type === 'percent' ? ` (${order.discount_value}%)` : ''}</span><span>-${rs2(order.discount)}</span></div>` : ''}
    ${rate ? `<div class="r"><span>CGST ${rate / 2}%${s.gst_inclusive === '1' ? ' (incl.)' : ''}</span><span>${rs2(order.tax / 2)}</span></div>
    <div class="r"><span>SGST ${rate / 2}%${s.gst_inclusive === '1' ? ' (incl.)' : ''}</span><span>${rs2(order.tax / 2)}</span></div>` : ''}
    ${order.round_off ? `<div class="r"><span>Round off</span><span>${rs2(order.round_off)}</span></div>` : ''}
    <hr><div class="r xl"><span>TOTAL</span><span>₹${rs2(order.total)}</span></div>
    ${paid.length ? '<hr>' + paid.map(p => `<div class="r"><span>Paid (${p.mode.toUpperCase()})</span><span>${rs2(p.tendered || p.amount)}</span></div>${p.change_due ? `<div class="r"><span>Change</span><span>${rs2(p.change_due)}</span></div>` : ''}`).join('') : ''}
    <hr><div class="c">${esc(s.bill_footer || 'Thank you! Visit again')}</div>`;
  printHtml(html, width);
}

/** Kitchen order ticket: big text, no prices. */
export function printKot(kot, settings) {
  const width = Number(settings?.print_width) || 80;
  const items = kot.items.filter(i => !i.void);
  const html = `
    <div class="c big">KOT #${kot.kot_no}</div>
    <div class="c xl">${kot.type === 'parcel' ? 'PARCEL ' : ''}${esc(kot.table_name || '')}${kot.sub_label && kot.sub_label !== 'A' ? '-' + kot.sub_label : ''}</div>
    <div class="r"><span>${clock(kot.created_at)}</span><span>${esc(kot.created_by_name || '')}</span></div><hr>
    <table>${items.map(i => `<tr><td class="big" style="width:12mm">${i.qty} x</td><td class="big">${esc(i.name)}${i.is_parcel ? ' [PARCEL]' : ''}${i.note ? `<div class="note">» ${esc(i.note)}</div>` : ''}</td></tr>`).join('')}</table>
    ${kot.note ? `<hr><div class="b">Note: ${esc(kot.note)}</div>` : ''}<hr>`;
  printHtml(html, width);
}
