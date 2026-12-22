// Safe text rendering shared by the companion and the hub: everything is escaped first, then only **bold** and "- " lists
// become markup, so generated text never becomes HTML.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const prose = (s) => `<div class="prose">${String(s).split(/\n{2,}/).map((p) => {
  const fmt = (x) => esc(x).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  const out = []; let list = null, para = [];
  const flush = () => { if (para.length) out.push(`<p>${para.map(fmt).join('<br>')}</p>`); para = []; };
  for (const l of p.split('\n')) {
    if (/^\s*[-*] /.test(l)) { flush(); (list ||= []).push(`<li>${fmt(l.replace(/^\s*[-*] /, ''))}</li>`); }
    else { if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; } para.push(l); }
  }
  flush(); if (list) out.push(`<ul>${list.join('')}</ul>`);
  return out.join('');
}).join('')}</div>`;
