// Shared helpers for every screen.
async function api(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json();
  if (!res.ok) { toast(data.error || 'Error', true); throw Object.assign(new Error(data.error), { data }); }
  return data;
}
function toast(msg, isError) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.style.background = isError ? 'var(--bad)' : 'var(--ink)'; t.style.display = 'block';
  clearTimeout(toast.timer); toast.timer = setTimeout(() => (t.style.display = 'none'), 4000);
}
// Live updates (prices, orders, complaints) through Server-Sent Events.
function live(onChange) {
  const es = new EventSource('/api/events');
  es.onmessage = (e) => onChange(JSON.parse(e.data));
}
const money = (n) => `€${Number(n).toFixed(2)}`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pill = (s) => `<span class="pill ${esc(String(s).replace(/ /g, '-'))}">${esc(s)}</span>`;
const time = (iso) => (iso ? new Date(iso).toLocaleTimeString() : '');
function traceHtml(trace) {
  return `<ul class="trace">${trace.map((t) => `<li><span class="lane">${esc(t.lane)}</span>${esc(t.name)}${t.note ? ` <span class="muted">— ${esc(t.note)}</span>` : ''}</li>`).join('')}</ul>`;
}
function nav(active) {
  const links = [['/', 'Home'], ['/kiosk', 'Kiosk'], ['/remote', 'Remote order'], ['/staff', 'Staff'], ['/admin', 'Prices & stock'], ['/diagram', 'Diagram']];
  document.body.insertAdjacentHTML('afterbegin', `<header class="top"><span class="brand">🍔 TO-BE prototype</span>${links.map(([h, l]) => `<a href="${h}" class="${h === active ? 'active' : ''}">${l}</a>`).join('')}</header>`);
}
