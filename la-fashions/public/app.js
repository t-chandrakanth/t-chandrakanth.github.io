import { firebaseConfig } from './firebase-config.js';
import { createStore, newId } from './store.js';

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const e = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const inr = (v) => '₹' + Math.round(num(v)).toLocaleString('en-IN');
const pct = (v) => (num(v) * 100).toFixed(1) + '%';
const pad = (n) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const nice = (iso) => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`; };
const phoneDigits = (p) => String(p || '').replace(/\D/g, '').slice(-10);
const waLink = (phone, text) => `https://wa.me/91${phoneDigits(phone)}${text ? '?text=' + encodeURIComponent(text) : ''}`;
const now = () => new Date().toISOString();

const DEFAULTS = {
  categories: ['Clothing', 'Jewellery', 'Accessories'],
  types: ['Track pants', 'Jackets', 'Hoodies', 'Drop shoulder T-shirts', 'Shirts', 'Baggy pants', 'T-shirts', 'Jeans', 'Jewels', 'Chains', 'Rings', 'Bracelets', 'Caps', 'Belts', 'Other'],
  sizes: ['Free size', 'S', 'M', 'L', 'XL', 'XXL', '28', '30', '32', '34', '36'],
  payModes: ['Cash', 'UPI', 'Card', 'Credit (pay later)'],
  premiumFrom: 10000,
  specialFrom: 25000,
  targetMargin: 40,
  reorderLevel: 3,
};
const TIERS = ['Regular', 'Premium', 'Special'];
// Names offered on the sign-in screen. Each one needs a matching login in the Firebase project.
const LOGINS = ['Victor', 'User 1', 'User 2', 'User 3'];

const S = {
  store: null, user: null, role: null, page: 'home', unsubs: [],
  data: { products: [], customers: [], sales: [], purchases: [], suppliers: [], users: [], settings: [] },
  ui: { q: '', filter: '' },
};
const isOwner = () => S.role === 'owner';
const cfg = () => ({ ...DEFAULTS, ...(S.data.settings.find((s) => s.id === 'main') || {}) });
const byId = (col, id) => S.data[col].find((r) => r.id === id);

function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ''), 2600);
}
// Writes are not awaited by the screens: Firestore queues them when the shop's internet drops.
function save(ops, okMsg) {
  S.store.batch(ops).catch((err) => toast('Not saved: ' + (err.code === 'permission-denied' ? 'you are not allowed to do this' : err.message), true));
  if (okMsg) toast(okMsg);
}

// ---------- derived figures ----------
const margin = (p) => num(p.sell) - num(p.cost);
const marginPct = (p) => (num(p.sell) ? margin(p) / num(p.sell) : 0);
const status = (p) => (num(p.qty) <= 0 ? 'out' : num(p.qty) <= num(p.reorder) ? 'low' : 'ok');
const STATUS = { out: 'Out of stock', low: 'Low stock', ok: 'In stock' };
const saleCost = (s) => (s.items || []).reduce((t, i) => t + num(i.cost) * num(i.qty), 0);
const saleProfit = (s) => num(s.total) - saleCost(s);

function customerStats() {
  const m = {};
  for (const s of S.data.sales) {
    if (!s.customerId) continue;
    const c = (m[s.customerId] ||= { spent: 0, visits: 0, last: '' });
    c.spent += num(s.total); c.visits += 1; if (s.date > c.last) c.last = s.date;
  }
  return m;
}
function suggestedTier(spent) {
  const c = cfg();
  return spent >= num(c.specialFrom) ? 'Special' : spent >= num(c.premiumFrom) ? 'Premium' : 'Regular';
}
function supplierStats() {
  const m = {};
  for (const p of S.data.purchases) {
    const s = (m[p.supplierId || ''] ||= { total: 0, paid: 0 });
    s.total += num(p.qty) * num(p.price); s.paid += num(p.paid);
  }
  return m;
}
function nextCode(prefix, rows, field) {
  const max = rows.reduce((m, r) => { const x = /(\d+)$/.exec(r[field] || ''); return x ? Math.max(m, Number(x[1])) : m; }, 0);
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
}

// ---------- shell ----------
const NAV = [
  ['home', 'Home', 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'],
  ['stock', 'Stock', 'M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10'],
  ['sales', 'Sales', 'M6 2h12v20l-3-2-3 2-3-2-3 2zM9 7h6M9 11h6M9 15h4'],
  ['customers', 'Customers', 'M16 11a4 4 0 1 0-8 0 4 4 0 0 0 8 0zM4 21a8 8 0 0 1 16 0'],
  ['more', 'More', 'M5 12h.01M12 12h.01M19 12h.01'],
];
const icon = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

function shell() {
  const moreTabs = ['purchases', 'suppliers', 'export', 'settings'];
  $('#app').innerHTML = `
    <header class="top">
      <div class="brand">La <span>'</span> Fashions</div>
      <div class="who">${S.store.mode === 'local' ? '<span class="pill warn">Demo mode</span>' : `<span class="pill">${e(isOwner() ? 'Owner' : 'Staff')}</span>`}</div>
    </header>
    <nav class="tabs" aria-label="Sections">
      ${NAV.map(([id, label, d]) => `<button data-nav="${id}" class="${S.page === id || (id === 'more' && moreTabs.includes(S.page)) ? 'on' : ''}">${icon(d)}<span>${label}</span></button>`).join('')}
    </nav>
    <main id="main"></main>`;
  PAGES[S.page].page();
}
function go(page) { S.page = page; S.ui = { q: '', filter: '' }; shell(); window.scrollTo(0, 0); }
function refresh() {
  if (!$('#main')) return;
  const p = PAGES[S.page];
  if (p.list && $('#list')) p.list(); else p.page();
}
const toolbar = (placeholder, filters, addLabel) => `
  <div class="bar">
    <input id="q" type="search" placeholder="${e(placeholder)}" value="${e(S.ui.q)}" aria-label="Search">
    ${filters ? `<select id="filter" aria-label="Filter">${filters.map(([v, l]) => `<option value="${e(v)}" ${S.ui.filter === v ? 'selected' : ''}>${e(l)}</option>`).join('')}</select>` : ''}
    ${addLabel ? `<button class="btn primary" data-act="add">+ ${e(addLabel)}</button>` : ''}
  </div>`;
const empty = (msg) => `<div class="empty">${e(msg)}</div>`;
const match = (q, ...vals) => { const s = q.trim().toLowerCase(); return !s || vals.some((v) => String(v ?? '').toLowerCase().includes(s)); };

// ---------- dialog / forms ----------
function openDialog(html) {
  const d = $('#dlg'); d.innerHTML = html;
  if (!d.open) d.showModal();
  return d;
}
function closeDialog() { const d = $('#dlg'); if (d.open) d.close(); d.innerHTML = ''; }
function field(f) {
  const attrs = `name="${f.name}" id="f_${f.name}" ${f.required ? 'required' : ''} ${f.readonly ? 'readonly' : ''}`;
  let input;
  if (f.type === 'select') {
    const opts = f.options.map((o) => (Array.isArray(o) ? o : [o, o]));
    input = `<select ${attrs}>${f.blank !== undefined ? `<option value="">${e(f.blank)}</option>` : ''}${opts.map(([v, l]) => `<option value="${e(v)}" ${String(f.value ?? '') === String(v) ? 'selected' : ''}>${e(l)}</option>`).join('')}</select>`;
  } else if (f.type === 'textarea') {
    input = `<textarea ${attrs} rows="2">${e(f.value)}</textarea>`;
  } else {
    input = `<input ${attrs} type="${f.type || 'text'}" value="${e(f.value)}" ${f.type === 'number' ? `inputmode="decimal" step="${f.step || 'any'}" min="${f.min ?? 0}"` : ''} ${f.type === 'tel' ? 'inputmode="numeric" maxlength="13"' : ''} ${f.placeholder ? `placeholder="${e(f.placeholder)}"` : ''}>`;
  }
  return `<label class="f ${f.half ? 'half' : ''}"><span>${e(f.label)}</span>${input}</label>`;
}
function formDialog({ title, fields, extra = '', submit = 'Save', onSubmit, onInput, onDelete }) {
  const d = openDialog(`
    <form method="dialog" class="form" novalidate>
      <h2>${e(title)}</h2>
      <div class="grid">${fields.map(field).join('')}</div>
      <div id="extra">${extra}</div>
      <div class="actions">
        ${onDelete ? '<button type="button" class="btn danger" data-del>Delete</button>' : ''}
        <span class="grow"></span>
        <button type="button" class="btn" data-cancel>Cancel</button>
        <button type="submit" class="btn primary">${e(submit)}</button>
      </div>
    </form>`);
  const form = $('form', d);
  const values = () => Object.fromEntries(new FormData(form).entries());
  $('[data-cancel]', d).onclick = closeDialog;
  if (onDelete) $('[data-del]', d).onclick = () => { if (confirm('Delete this? It cannot be undone.')) { onDelete(); closeDialog(); } };
  if (onInput) { form.addEventListener('input', () => onInput(values(), form)); onInput(values(), form); }
  form.onsubmit = (ev) => {
    ev.preventDefault();
    if (!form.reportValidity()) return;
    const err = onSubmit(values(), form);
    if (err) toast(err, true); else closeDialog();
  };
  return form;
}

// ---------- pages ----------
const PAGES = {};

PAGES.home = {
  page() {
    const c = cfg(), t = today(), month = t.slice(0, 7);
    const sales = S.data.sales, prods = S.data.products;
    const sum = (rows, fn) => rows.reduce((a, r) => a + fn(r), 0);
    const tSales = sales.filter((s) => s.date === t), mSales = sales.filter((s) => (s.date || '').startsWith(month));
    const low = prods.filter((p) => status(p) !== 'ok').sort((a, b) => num(a.qty) - num(b.qty));
    const sold = {};
    for (const s of mSales) for (const i of s.items || []) { const k = i.name; (sold[k] ||= { qty: 0, amt: 0 }); sold[k].qty += num(i.qty); sold[k].amt += num(i.qty) * num(i.price); }
    const top = Object.entries(sold).sort((a, b) => b[1].qty - a[1].qty).slice(0, 5);
    const cs = customerStats();
    const upgrades = S.data.customers.filter((cu) => TIERS.indexOf(suggestedTier(cs[cu.id]?.spent || 0)) > TIERS.indexOf(cu.tier || 'Regular'));
    const ss = supplierStats();
    const dues = S.data.suppliers.map((s) => ({ s, due: (ss[s.id]?.total || 0) - (ss[s.id]?.paid || 0) })).filter((x) => x.due > 0);
    const card = (label, value, sub) => `<div class="card"><div class="k">${e(label)}</div><div class="v">${e(value)}</div>${sub ? `<div class="s">${e(sub)}</div>` : ''}</div>`;
    $('#main').innerHTML = `
      ${S.store.mode === 'local' ? '<div class="note">Demo mode: everything you enter is saved only in this browser on this device. Connect Firebase to share it with staff and keep it safe.</div>' : ''}
      <div class="cards">
        ${card('Sales today', inr(sum(tSales, (s) => num(s.total))), `${tSales.length} bill${tSales.length === 1 ? '' : 's'}`)}
        ${card('Sales this month', inr(sum(mSales, (s) => num(s.total))), `${mSales.length} bill${mSales.length === 1 ? '' : 's'}`)}
        ${isOwner() ? card('Profit this month', inr(sum(mSales, saleProfit)), sum(mSales, (s) => num(s.total)) ? pct(sum(mSales, saleProfit) / sum(mSales, (s) => num(s.total))) + ' of sales' : '') : ''}
        ${card('Pieces in stock', sum(prods, (p) => num(p.qty)).toLocaleString('en-IN'), `${prods.length} item${prods.length === 1 ? '' : 's'}`)}
        ${isOwner() ? card('Stock value at cost', inr(sum(prods, (p) => num(p.qty) * num(p.cost))), 'At selling price ' + inr(sum(prods, (p) => num(p.qty) * num(p.sell)))) : ''}
        ${isOwner() ? card('Due to suppliers', inr(sum(dues, (x) => x.due)), `${dues.length} supplier${dues.length === 1 ? '' : 's'}`) : ''}
      </div>
      <div class="quick">
        <button class="btn primary big" data-act="newsale">+ New sale</button>
        ${isOwner() ? '<button class="btn big" data-act="newpurchase">+ Stock in</button>' : ''}
      </div>
      <section><h3>Needs restocking <span class="count">${low.length}</span></h3>
        ${low.length ? low.slice(0, 8).map((p) => `<div class="row" data-open="product:${p.id}"><div><b>${e(p.name)}</b><small>${e([p.code, p.size, p.colour].filter(Boolean).join(' · '))}</small></div><span class="badge ${status(p)}">${num(p.qty)} left</span></div>`).join('') : empty('Nothing is running low.')}
      </section>
      <section><h3>Top sellers this month</h3>
        ${top.length ? top.map(([name, v]) => `<div class="row"><div><b>${e(name)}</b></div><span>${v.qty} sold · ${inr(v.amt)}</span></div>`).join('') : empty('No sales yet this month.')}
      </section>
      ${upgrades.length ? `<section><h3>Customers ready for an upgrade <span class="count">${upgrades.length}</span></h3>
        ${upgrades.slice(0, 6).map((cu) => `<div class="row" data-open="customer:${cu.id}"><div><b>${e(cu.name)}</b><small>Spent ${inr(cs[cu.id].spent)}, now ${e(cu.tier || 'Regular')}</small></div><span class="badge tier-${suggestedTier(cs[cu.id].spent)}">${suggestedTier(cs[cu.id].spent)}</span></div>`).join('')}</section>` : ''}
      ${isOwner() && dues.length ? `<section><h3>Supplier dues</h3>${dues.map((x) => `<div class="row" data-open="supplier:${x.s.id}"><div><b>${e(x.s.name)}</b><small>${e(x.s.place || '')}</small></div><span class="badge low">${inr(x.due)}</span></div>`).join('')}</section>` : ''}
      <p class="foot">Premium from ${inr(c.premiumFrom)} spent, Special from ${inr(c.specialFrom)}. Change these in More, Settings.</p>`;
  },
};

PAGES.stock = {
  page() {
    const c = cfg();
    $('#main').innerHTML = toolbar('Search name, code, colour…', [['', 'All items'], ['low', 'Low or out of stock'], ...c.categories.map((x) => ['c:' + x, x]), ...c.types.map((x) => ['t:' + x, x])], isOwner() ? 'Item' : '') + '<div id="list"></div>';
    this.list();
  },
  list() {
    const f = S.ui.filter, target = num(cfg().targetMargin) / 100;
    const rows = S.data.products
      .filter((p) => match(S.ui.q, p.name, p.code, p.colour, p.type, p.size))
      .filter((p) => !f || (f === 'low' ? status(p) !== 'ok' : f.startsWith('c:') ? p.category === f.slice(2) : p.type === f.slice(2)))
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    $('#list').innerHTML = rows.length ? rows.map((p) => `
      <div class="item" data-open="product:${p.id}">
        <div class="main"><b>${e(p.name)}</b>
          <small>${e([p.code, p.type, p.size, p.colour].filter(Boolean).join(' · '))}</small>
          ${isOwner() ? `<small>Buy ${inr(p.cost)} · Margin ${inr(margin(p))} <span class="${marginPct(p) < target ? 'neg' : 'pos'}">(${pct(marginPct(p))})</span></small>` : ''}
        </div>
        <div class="side"><div class="price">${inr(p.sell)}</div><span class="badge ${status(p)}">${num(p.qty)} · ${STATUS[status(p)]}</span></div>
      </div>`).join('') : empty(S.data.products.length ? 'No items match.' : 'No items yet. Add your first item.');
  },
  add() { productForm(); },
};

function productForm(p) {
  const c = cfg(), owner = isOwner();
  if (!owner && !p) return;
  const sup = S.data.suppliers.map((s) => [s.id, s.name]);
  const fields = [
    { name: 'name', label: 'Item name', required: true, value: p?.name, placeholder: 'Oversized hoodie' },
    { name: 'code', label: 'Item code', required: true, value: p?.code || nextCode('LF', S.data.products, 'code'), half: true },
    { name: 'category', label: 'Category', type: 'select', options: c.categories, value: p?.category, half: true },
    { name: 'type', label: 'Type', type: 'select', options: c.types, value: p?.type, half: true },
    { name: 'size', label: 'Size', type: 'select', options: c.sizes, value: p?.size, blank: 'No size', half: true },
    { name: 'colour', label: 'Colour', value: p?.colour, half: true },
    { name: 'rack', label: 'Rack / shelf', value: p?.rack, half: true },
    ...(owner ? [{ name: 'cost', label: 'Buying price ₹', type: 'number', required: true, value: p?.cost, half: true }] : []),
    { name: 'sell', label: 'Selling price ₹', type: 'number', required: true, value: p?.sell, half: true },
    { name: 'qty', label: p ? 'In stock now' : 'Opening stock', type: 'number', step: 1, min: -9999, value: p?.qty ?? 0, half: true },
    { name: 'reorder', label: 'Alert when stock is at or below', type: 'number', step: 1, value: p?.reorder ?? c.reorderLevel, half: true },
    ...(owner ? [{ name: 'supplierId', label: 'Usual supplier', type: 'select', options: sup, blank: 'Not set', value: p?.supplierId }] : []),
    { name: 'notes', label: 'Notes', type: 'textarea', value: p?.notes },
  ];
  const form = formDialog({
    title: p ? (owner ? 'Edit item' : 'Item details') : 'New item', fields, extra: owner ? '<div class="calc" id="calc"></div>' : '',
    onInput: owner ? (v) => {
      const m = num(v.sell) - num(v.cost);
      $('#calc').innerHTML = v.sell && v.cost ? `Margin <b>${inr(m)}</b> per piece · Profit margin <b>${pct(num(v.sell) ? m / num(v.sell) : 0)}</b> · Markup <b>${pct(num(v.cost) ? m / num(v.cost) : 0)}</b>${m < 0 ? ' <span class="neg">Selling below buying price</span>' : ''}` : 'Enter both prices to see the margin.';
    } : null,
    onDelete: owner && p ? () => save([{ type: 'delete', col: 'products', id: p.id }], 'Item deleted') : null,
    onSubmit(v) {
      if (!owner) return null;
      if (S.data.products.some((x) => x.id !== p?.id && (x.code || '').toLowerCase() === v.code.trim().toLowerCase())) return 'That item code is already used.';
      const data = { name: v.name.trim(), code: v.code.trim(), category: v.category, type: v.type, size: v.size, colour: v.colour.trim(), rack: v.rack.trim(), cost: num(v.cost), sell: num(v.sell), qty: num(v.qty), reorder: num(v.reorder), supplierId: v.supplierId || '', notes: v.notes.trim(), updatedAt: now() };
      save([p ? { type: 'update', col: 'products', id: p.id, data } : { type: 'set', col: 'products', id: newId(), data: { ...data, createdAt: now() } }], 'Item saved');
    },
  });
  if (!owner) { form.querySelectorAll('input,select,textarea').forEach((x) => (x.disabled = true)); $('[type=submit]', form).hidden = true; }
}

PAGES.sales = {
  page() {
    $('#main').innerHTML = toolbar('Search bill no., customer, item…', [['', 'All dates'], ['today', 'Today'], ['month', 'This month']], 'New sale') + '<div id="list"></div>';
    this.list();
  },
  list() {
    const t = today(), f = S.ui.filter;
    const rows = S.data.sales
      .filter((s) => !f || (f === 'today' ? s.date === t : (s.date || '').startsWith(t.slice(0, 7))))
      .filter((s) => match(S.ui.q, s.billNo, s.customerName, s.customerPhone, ...(s.items || []).map((i) => i.name)))
      .sort((a, b) => (b.date + (b.createdAt || '')).localeCompare(a.date + (a.createdAt || '')));
    const total = rows.reduce((a, s) => a + num(s.total), 0), profit = rows.reduce((a, s) => a + saleProfit(s), 0);
    $('#list').innerHTML = (rows.length ? `<div class="sumline">${rows.length} bill${rows.length === 1 ? '' : 's'} · ${inr(total)}${isOwner() ? ` · Profit ${inr(profit)}` : ''}</div>` : '') + (rows.length ? rows.map((s) => `
      <div class="item" data-open="sale:${s.id}">
        <div class="main"><b>${e(s.billNo)} · ${e(s.customerName || 'Walk-in')}</b>
          <small>${e(nice(s.date))} · ${e((s.items || []).map((i) => `${i.name} ×${i.qty}`).join(', '))}</small>
          <small>${e(s.payMode || '')}${s.soldBy ? ' · by ' + e(s.soldBy) : ''}</small></div>
        <div class="side"><div class="price">${inr(s.total)}</div>${isOwner() ? `<small class="${saleProfit(s) < 0 ? 'neg' : 'pos'}">Profit ${inr(saleProfit(s))}</small>` : ''}</div>
      </div>`).join('') : empty(S.data.sales.length ? 'No bills match.' : 'No sales yet. Tap New sale to bill your first customer.'));
  },
  add() { saleForm(); },
};

function saleForm() {
  const c = cfg();
  const draft = { items: [] };
  const lines = () => {
    const sub = draft.items.reduce((a, i) => a + i.qty * i.price, 0);
    const disc = num($('#f_discount')?.value);
    $('#lines').innerHTML = (draft.items.length ? draft.items.map((i, n) => `
      <div class="line"><div class="grow"><b>${e(i.name)}</b><small>${e(i.code)} · ${i.stock} in stock</small></div>
        <button type="button" class="step" data-step="${n}:-1" aria-label="Less">−</button><span class="qty">${i.qty}</span><button type="button" class="step" data-step="${n}:1" aria-label="More">+</button>
        <input class="lp" type="number" inputmode="decimal" min="0" value="${i.price}" data-price="${n}" aria-label="Price"></div>`).join('') : '<div class="hint">Search above and tap an item to add it to the bill.</div>')
      + `<div class="total"><span>Total</span><b>${inr(Math.max(0, sub - disc))}</b></div>`;
  };
  const results = (q) => {
    const rows = q.trim() ? S.data.products.filter((p) => match(q, p.name, p.code, p.colour, p.type)).slice(0, 6) : [];
    $('#results').innerHTML = rows.map((p) => `<button type="button" class="res" data-pick="${p.id}"><span><b>${e(p.name)}</b> <small>${e([p.code, p.size, p.colour].filter(Boolean).join(' · '))}</small></span><span>${inr(p.sell)} · ${num(p.qty)} left</span></button>`).join('');
  };
  const form = formDialog({
    title: 'New sale', submit: 'Save bill',
    fields: [
      { name: 'date', label: 'Date', type: 'date', value: today(), required: true, half: true },
      { name: 'billNo', label: 'Bill no.', value: nextCode('S', S.data.sales, 'billNo'), required: true, half: true },
      { name: 'phone', label: 'Customer phone', type: 'tel', half: true, placeholder: 'Leave empty for walk-in' },
      { name: 'cname', label: 'Customer name', half: true },
      { name: 'discount', label: 'Discount ₹', type: 'number', value: 0, half: true },
      { name: 'payMode', label: 'Payment', type: 'select', options: c.payModes, half: true },
    ],
    extra: `<label class="f"><span>Add item</span><input id="pick" type="search" placeholder="Search name or code" autocomplete="off"></label><div id="results"></div><div id="lines"></div><div id="cinfo" class="hint"></div>`,
    onInput(v) {
      const cu = S.data.customers.find((x) => phoneDigits(x.phone) === phoneDigits(v.phone) && phoneDigits(v.phone).length === 10);
      const nameEl = $('#f_cname');
      if (cu && nameEl.dataset.auto !== cu.id) { nameEl.value = cu.name; nameEl.dataset.auto = cu.id; }
      if (!cu && nameEl.dataset.auto) { nameEl.value = ''; delete nameEl.dataset.auto; }
      $('#cinfo').textContent = cu ? `${cu.tier || 'Regular'} customer. Spent ${inr(customerStats()[cu.id]?.spent || 0)} so far.` : phoneDigits(v.phone).length === 10 ? 'New customer: will be added to your customer list.' : '';
      if ($('#lines')) lines();
    },
    onSubmit(v) {
      if (!draft.items.length) return 'Add at least one item.';
      const ph = phoneDigits(v.phone);
      if (v.phone && ph.length !== 10) return 'Enter a 10-digit phone number, or leave it empty.';
      if (ph && !v.cname.trim()) return 'Enter the customer name.';
      const ops = [];
      let cu = ph ? S.data.customers.find((x) => phoneDigits(x.phone) === ph) : null;
      if (ph && !cu) { cu = { id: newId(), name: v.cname.trim(), phone: ph, tier: 'Regular', createdAt: now() }; ops.push({ type: 'set', col: 'customers', id: cu.id, data: { name: cu.name, phone: ph, tier: 'Regular', area: '', notes: '', createdAt: cu.createdAt } }); }
      const sub = draft.items.reduce((a, i) => a + i.qty * i.price, 0), discount = Math.min(num(v.discount), sub);
      const sale = { date: v.date, billNo: v.billNo.trim(), customerId: cu?.id || '', customerName: cu?.name || v.cname.trim(), customerPhone: ph, items: draft.items.map(({ productId, code, name, qty, price, cost }) => ({ productId, code, name, qty, price, cost })), discount, total: sub - discount, payMode: v.payMode, soldBy: S.user.name || '', createdAt: now() };
      const id = newId();
      ops.push({ type: 'set', col: 'sales', id, data: sale });
      for (const i of draft.items) ops.push({ type: 'update', col: 'products', id: i.productId, data: { updatedAt: now() }, inc: { qty: -i.qty } });
      save(ops, 'Bill saved');
      setTimeout(() => saleView({ ...sale, id }), 50);
    },
  });
  $('#pick').addEventListener('input', (ev) => { ev.stopPropagation(); results(ev.target.value); });
  $('#extra').addEventListener('click', (ev) => {
    const pick = ev.target.closest('[data-pick]'), step = ev.target.closest('[data-step]');
    if (pick) {
      const p = byId('products', pick.dataset.pick), ex = draft.items.find((i) => i.productId === p.id);
      if (ex) ex.qty += 1; else draft.items.push({ productId: p.id, code: p.code, name: [p.name, p.size, p.colour].filter(Boolean).join(' '), qty: 1, price: num(p.sell), cost: num(p.cost), stock: num(p.qty) });
      $('#pick').value = ''; results(''); lines();
    }
    if (step) {
      const [n, d] = step.dataset.step.split(':').map(Number);
      draft.items[n].qty += d; if (draft.items[n].qty <= 0) draft.items.splice(n, 1);
      lines();
    }
  });
  $('#extra').addEventListener('change', (ev) => { if (ev.target.dataset.price) { draft.items[Number(ev.target.dataset.price)].price = num(ev.target.value); lines(); } });
  lines();
  return form;
}

function billText(s) {
  return [`La ' Fashions`, `Bill ${s.billNo} · ${nice(s.date)}`, '', ...(s.items || []).map((i) => `${i.name} × ${i.qty} = ${inr(i.qty * i.price)}`), s.discount ? `Discount: -${inr(s.discount)}` : null, `Total: ${inr(s.total)}`, `Paid by: ${s.payMode}`, '', 'Thank you for shopping with us!'].filter((x) => x !== null).join('\n');
}
function saleView(s) {
  const d = openDialog(`<div class="form"><h2>Bill ${e(s.billNo)}</h2>
    <p class="hint">${e(nice(s.date))} · ${e(s.customerName || 'Walk-in')}${s.customerPhone ? ' · ' + e(s.customerPhone) : ''}</p>
    ${(s.items || []).map((i) => `<div class="row"><div><b>${e(i.name)}</b><small>${e(i.code)} · ${i.qty} × ${inr(i.price)}</small></div><span>${inr(i.qty * i.price)}</span></div>`).join('')}
    ${s.discount ? `<div class="row"><div>Discount</div><span>-${inr(s.discount)}</span></div>` : ''}
    <div class="total"><span>Total · ${e(s.payMode || '')}</span><b>${inr(s.total)}</b></div>
    ${isOwner() ? `<p class="hint">Cost ${inr(saleCost(s))} · Profit <b class="${saleProfit(s) < 0 ? 'neg' : 'pos'}">${inr(saleProfit(s))}</b>${s.soldBy ? ' · Sold by ' + e(s.soldBy) : ''}</p>` : ''}
    <div class="actions">
      ${isOwner() ? '<button class="btn danger" data-del>Delete bill</button>' : ''}<span class="grow"></span>
      ${s.customerPhone ? `<a class="btn wa" target="_blank" rel="noopener" href="${e(waLink(s.customerPhone, billText(s)))}">Send on WhatsApp</a>` : ''}
      <button class="btn primary" data-cancel>Done</button></div></div>`);
  $('[data-cancel]', d).onclick = closeDialog;
  const del = $('[data-del]', d);
  if (del) del.onclick = () => {
    if (!confirm('Delete this bill? The items go back into stock.')) return;
    const ops = [{ type: 'delete', col: 'sales', id: s.id }];
    for (const i of s.items || []) if (byId('products', i.productId)) ops.push({ type: 'update', col: 'products', id: i.productId, data: { updatedAt: now() }, inc: { qty: num(i.qty) } });
    save(ops, 'Bill deleted, stock restored'); closeDialog();
  };
}

PAGES.customers = {
  page() {
    $('#main').innerHTML = toolbar('Search name, phone, area…', [['', 'All customers'], ...TIERS.map((t) => [t, t])], 'Customer') + '<div id="list"></div>';
    this.list();
  },
  list() {
    const cs = customerStats();
    const rows = S.data.customers
      .filter((c) => match(S.ui.q, c.name, c.phone, c.area, c.waGroup) && (!S.ui.filter || (c.tier || 'Regular') === S.ui.filter))
      .sort((a, b) => (cs[b.id]?.spent || 0) - (cs[a.id]?.spent || 0) || (a.name || '').localeCompare(b.name || ''));
    $('#list').innerHTML = rows.length ? rows.map((c) => {
      const st = cs[c.id] || { spent: 0, visits: 0, last: '' };
      return `<div class="item" data-open="customer:${c.id}">
        <div class="main"><b>${e(c.name)}</b> <span class="badge tier-${e(c.tier || 'Regular')}">${e(c.tier || 'Regular')}</span>
          <small>${e([c.phone, c.area].filter(Boolean).join(' · '))}</small>
          <small>${st.visits} bill${st.visits === 1 ? '' : 's'}${st.last ? ' · last ' + e(nice(st.last)) : ''}</small></div>
        <div class="side"><div class="price">${inr(st.spent)}</div>${c.phone ? `<a class="mini wa" target="_blank" rel="noopener" href="${e(waLink(c.phone))}" data-stop>WhatsApp</a>` : ''}</div></div>`;
    }).join('') : empty(S.data.customers.length ? 'No customers match.' : 'No customers yet. They are added automatically when you bill with a phone number.');
  },
  add() { customerForm(); },
};
function customerForm(c) {
  const st = c ? customerStats()[c.id] : null;
  formDialog({
    title: c ? 'Edit customer' : 'New customer',
    fields: [
      { name: 'name', label: 'Name', required: true, value: c?.name },
      { name: 'phone', label: 'Phone', type: 'tel', required: true, value: c?.phone, half: true },
      { name: 'tier', label: 'Customer type', type: 'select', options: TIERS, value: c?.tier || 'Regular', half: true },
      { name: 'area', label: 'Area', value: c?.area, half: true },
      { name: 'birthday', label: 'Birthday', type: 'date', value: c?.birthday, half: true },
      { name: 'waGroup', label: 'WhatsApp group', value: c?.waGroup },
      { name: 'notes', label: 'Notes (sizes, preferences)', type: 'textarea', value: c?.notes },
    ],
    extra: st ? `<div class="calc">Spent <b>${inr(st.spent)}</b> over ${st.visits} bill${st.visits === 1 ? '' : 's'} · Suggested type <b>${suggestedTier(st.spent)}</b></div>` : '',
    onDelete: c && isOwner() ? () => save([{ type: 'delete', col: 'customers', id: c.id }], 'Customer deleted') : null,
    onSubmit(v) {
      const ph = phoneDigits(v.phone);
      if (ph.length !== 10) return 'Enter a 10-digit phone number.';
      if (S.data.customers.some((x) => x.id !== c?.id && phoneDigits(x.phone) === ph)) return 'A customer with this phone number already exists.';
      const data = { name: v.name.trim(), phone: ph, tier: v.tier, area: v.area.trim(), birthday: v.birthday, waGroup: v.waGroup.trim(), notes: v.notes.trim() };
      save([c ? { type: 'update', col: 'customers', id: c.id, data } : { type: 'set', col: 'customers', id: newId(), data: { ...data, createdAt: now() } }], 'Customer saved');
    },
  });
}

PAGES.more = {
  page() {
    const b = (id, title, sub) => `<div class="item" data-nav="${id}"><div class="main"><b>${title}</b><small>${sub}</small></div><div class="side">›</div></div>`;
    $('#main').innerHTML = (isOwner() ? b('purchases', 'Purchases (stock in)', 'Record what you bought, from whom, and what is still due') + b('suppliers', 'Suppliers', 'Place, phone and WhatsApp group names') + b('export', 'Export to Google Sheets', 'Download each list as a file you can open in Sheets') + b('settings', 'Settings and staff', 'Categories, sizes, customer levels, staff access') : '<div class="note">Purchases, suppliers and settings are for the owner.</div>')
      + (S.store.mode === 'firebase' ? `<div class="item" data-act="password"><div class="main"><b>Change password</b><small>Signed in as ${e(S.user.name)}</small></div><div class="side">›</div></div><div class="item" data-act="signout"><div class="main"><b>Sign out</b></div></div>` : '');
  },
  password() { passwordScreen(false); },
  signout() { S.store.auth.signOut(); },
};

PAGES.purchases = {
  page() { $('#main').innerHTML = '<button class="back" data-nav="more">‹ More</button>' + toolbar('Search supplier, item, bill no.…', [['', 'All'], ['due', 'With balance due']], 'Stock in') + '<div id="list"></div>'; this.list(); },
  list() {
    const rows = S.data.purchases
      .map((p) => ({ ...p, total: num(p.qty) * num(p.price), supplier: byId('suppliers', p.supplierId)?.name || p.supplierName || 'No supplier' }))
      .filter((p) => match(S.ui.q, p.supplier, p.productName, p.billNo) && (!S.ui.filter || p.total - num(p.paid) > 0))
      .sort((a, b) => (b.date + (b.createdAt || '')).localeCompare(a.date + (a.createdAt || '')));
    $('#list').innerHTML = rows.length ? rows.map((p) => `
      <div class="item" data-open="purchase:${p.id}"><div class="main"><b>${e(p.productName)} ×${num(p.qty)}</b>
        <small>${e(nice(p.date))} · ${e(p.supplier)}${p.billNo ? ' · ' + e(p.billNo) : ''}</small><small>${inr(p.price)} each · ${e(p.payMode || '')}</small></div>
        <div class="side"><div class="price">${inr(p.total)}</div>${p.total - num(p.paid) > 0 ? `<span class="badge low">Due ${inr(p.total - num(p.paid))}</span>` : '<span class="badge ok">Paid</span>'}</div></div>`).join('') : empty(S.data.purchases.length ? 'Nothing matches.' : 'No purchases yet.');
  },
  add() { purchaseForm(); },
};
function purchaseForm(p) {
  if (!S.data.products.length) return toast('Add the item on the Stock tab first.', true);
  const c = cfg();
  formDialog({
    title: p ? 'Edit payment' : 'Stock in', submit: p ? 'Save' : 'Add to stock',
    fields: p ? [
      { name: 'paid', label: `Paid so far ₹ (bill ${inr(num(p.qty) * num(p.price))})`, type: 'number', value: p.paid },
      { name: 'notes', label: 'Notes', type: 'textarea', value: p.notes },
    ] : [
      { name: 'date', label: 'Date', type: 'date', value: today(), required: true, half: true },
      { name: 'billNo', label: 'Supplier bill no.', half: true },
      { name: 'supplierId', label: 'Purchased from', type: 'select', options: S.data.suppliers.map((s) => [s.id, `${s.name}${s.place ? ' (' + s.place + ')' : ''}`]), blank: 'Choose supplier' },
      { name: 'productId', label: 'Item', type: 'select', required: true, blank: 'Choose item', options: S.data.products.slice().sort((a, b) => a.name.localeCompare(b.name)).map((x) => [x.id, `${x.name} ${[x.size, x.colour].filter(Boolean).join(' ')} (${x.code})`]) },
      { name: 'qty', label: 'Quantity', type: 'number', step: 1, min: 1, required: true, half: true },
      { name: 'price', label: 'Buying price per piece ₹', type: 'number', required: true, half: true },
      { name: 'paid', label: 'Paid now ₹', type: 'number', value: '', half: true, placeholder: 'Empty = fully paid' },
      { name: 'payMode', label: 'Payment', type: 'select', options: c.payModes, half: true },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
    extra: p ? '' : '<div class="calc" id="calc"></div>',
    onInput: p ? null : (v, form) => {
      const pr = byId('products', v.productId);
      if (pr && form.dataset.pid !== pr.id) { form.dataset.pid = pr.id; $('#f_price').value = pr.cost || ''; v.price = pr.cost; }
      $('#calc').innerHTML = num(v.qty) && num(v.price) ? `Bill total <b>${inr(num(v.qty) * num(v.price))}</b>${pr && num(v.price) !== num(pr.cost) ? ` · The item's buying price will change from ${inr(pr.cost)} to ${inr(v.price)}` : ''}` : '';
    },
    onDelete: p ? () => {
      const ops = [{ type: 'delete', col: 'purchases', id: p.id }];
      if (byId('products', p.productId)) ops.push({ type: 'update', col: 'products', id: p.productId, data: { updatedAt: now() }, inc: { qty: -num(p.qty) } });
      save(ops, 'Purchase deleted, stock reduced');
    } : null,
    onSubmit(v) {
      if (p) return void save([{ type: 'update', col: 'purchases', id: p.id, data: { paid: num(v.paid), notes: v.notes.trim() } }], 'Saved');
      const pr = byId('products', v.productId), qty = num(v.qty), price = num(v.price);
      if (!pr || qty <= 0) return 'Choose an item and a quantity.';
      const total = qty * price;
      save([
        { type: 'set', col: 'purchases', id: newId(), data: { date: v.date, billNo: v.billNo.trim(), supplierId: v.supplierId, productId: pr.id, productName: [pr.name, pr.size, pr.colour].filter(Boolean).join(' '), productCode: pr.code, qty, price, paid: v.paid === '' ? total : Math.min(num(v.paid), total), payMode: v.payMode, notes: v.notes.trim(), createdAt: now() } },
        { type: 'update', col: 'products', id: pr.id, data: { cost: price, updatedAt: now(), ...(v.supplierId ? { supplierId: v.supplierId } : {}) }, inc: { qty } },
      ], 'Stock added');
    },
  });
}

PAGES.suppliers = {
  page() { $('#main').innerHTML = '<button class="back" data-nav="more">‹ More</button>' + toolbar('Search name, place, WhatsApp group…', null, 'Supplier') + '<div id="list"></div>'; this.list(); },
  list() {
    const ss = supplierStats();
    const rows = S.data.suppliers.filter((s) => match(S.ui.q, s.name, s.place, s.phone, s.waGroups, s.supplies)).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    $('#list').innerHTML = rows.length ? rows.map((s) => {
      const st = ss[s.id] || { total: 0, paid: 0 }, due = st.total - st.paid;
      return `<div class="item" data-open="supplier:${s.id}"><div class="main"><b>${e(s.name)}</b>
        <small>${e([s.place, s.phone].filter(Boolean).join(' · '))}</small>
        ${s.waGroups ? `<small>WhatsApp: ${e(s.waGroups)}</small>` : ''}${s.supplies ? `<small>Supplies: ${e(s.supplies)}</small>` : ''}</div>
        <div class="side"><div class="price">${inr(st.total)}</div>${due > 0 ? `<span class="badge low">Due ${inr(due)}</span>` : ''}
        ${s.phone ? `<a class="mini" href="tel:${e(s.phone)}" data-stop>Call</a><a class="mini wa" target="_blank" rel="noopener" href="${e(waLink(s.phone))}" data-stop>WhatsApp</a>` : ''}</div></div>`;
    }).join('') : empty(S.data.suppliers.length ? 'No suppliers match.' : 'No suppliers yet. Add the people and shops you buy from.');
  },
  add() { supplierForm(); },
};
function supplierForm(s) {
  formDialog({
    title: s ? 'Edit supplier' : 'New supplier',
    fields: [
      { name: 'name', label: 'Supplier / shop name', required: true, value: s?.name },
      { name: 'place', label: 'Place', value: s?.place, half: true, placeholder: 'Begum Bazaar, Hyderabad' },
      { name: 'phone', label: 'Phone number', type: 'tel', value: s?.phone, half: true },
      { name: 'waGroups', label: 'WhatsApp group names', value: s?.waGroups, placeholder: 'Separate several with commas' },
      { name: 'supplies', label: 'What they supply', value: s?.supplies, placeholder: 'Hoodies, track pants' },
      { name: 'notes', label: 'Notes (minimum order, payment terms)', type: 'textarea', value: s?.notes },
    ],
    onDelete: s ? () => save([{ type: 'delete', col: 'suppliers', id: s.id }], 'Supplier deleted') : null,
    onSubmit(v) {
      const data = { name: v.name.trim(), place: v.place.trim(), phone: phoneDigits(v.phone), waGroups: v.waGroups.trim(), supplies: v.supplies.trim(), notes: v.notes.trim() };
      save([s ? { type: 'update', col: 'suppliers', id: s.id, data } : { type: 'set', col: 'suppliers', id: newId(), data: { ...data, createdAt: now() } }], 'Supplier saved');
    },
  });
}

// CSV columns follow the tabs of the Google Sheet register.
const EXPORTS = {
  Stock: () => [['Item code', 'Item name', 'Category', 'Type', 'Size', 'Colour', 'Buying price (₹)', 'Selling price (₹)', 'Margin (₹)', 'Profit margin %', 'In stock', 'Reorder level', 'Status', 'Stock value at cost (₹)', 'Supplier', 'Rack / shelf', 'Notes'],
    ...S.data.products.map((p) => [p.code, p.name, p.category, p.type, p.size, p.colour, p.cost, p.sell, margin(p), pct(marginPct(p)), p.qty, p.reorder, STATUS[status(p)], num(p.qty) * num(p.cost), byId('suppliers', p.supplierId)?.name || '', p.rack, p.notes])],
  Purchases: () => [['Date', 'Bill no.', 'Supplier', 'Item code', 'Item name', 'Qty', 'Buying price per piece (₹)', 'Total (₹)', 'Paid (₹)', 'Balance due (₹)', 'Payment mode', 'Notes'],
    ...S.data.purchases.map((p) => [p.date, p.billNo, byId('suppliers', p.supplierId)?.name || '', p.productCode, p.productName, p.qty, p.price, num(p.qty) * num(p.price), p.paid, num(p.qty) * num(p.price) - num(p.paid), p.payMode, p.notes])],
  Sales: () => [['Date', 'Bill no.', 'Customer phone', 'Item code', 'Item name', 'Qty', 'Selling price per piece (₹)', 'Bill discount (₹)', 'Line amount (₹)', 'Cost (₹)', 'Payment mode', 'Sold by', 'Customer name'],
    ...S.data.sales.flatMap((s) => (s.items || []).map((i, n) => [s.date, s.billNo, s.customerPhone, i.code, i.name, i.qty, i.price, n === 0 ? s.discount : 0, num(i.qty) * num(i.price), num(i.qty) * num(i.cost), s.payMode, s.soldBy, s.customerName]))],
  Customers: () => { const cs = customerStats(); return [['Phone', 'Name', 'Customer type', 'Area', 'Birthday', 'WhatsApp group', 'Notes', 'Bills', 'Total spent (₹)', 'Last visit', 'Suggested type'],
    ...S.data.customers.map((c) => [c.phone, c.name, c.tier, c.area, c.birthday, c.waGroup, c.notes, cs[c.id]?.visits || 0, cs[c.id]?.spent || 0, cs[c.id]?.last || '', suggestedTier(cs[c.id]?.spent || 0)])]; },
  Suppliers: () => { const ss = supplierStats(); return [['Supplier name', 'Place', 'Phone', 'WhatsApp group name', 'What they supply', 'Notes', 'Total purchased (₹)', 'Paid (₹)', 'Balance due (₹)'],
    ...S.data.suppliers.map((s) => [s.name, s.place, s.phone, s.waGroups, s.supplies, s.notes, ss[s.id]?.total || 0, ss[s.id]?.paid || 0, (ss[s.id]?.total || 0) - (ss[s.id]?.paid || 0)])]; },
};
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
PAGES.export = {
  page() {
    $('#main').innerHTML = '<button class="back" data-nav="more">‹ More</button><div class="note">Each button downloads one list. In Google Sheets choose File, Import, Upload to open it, or paste it into a new tab of your register.</div>'
      + Object.keys(EXPORTS).map((k) => `<div class="item" data-act="csv" data-arg="${k}"><div class="main"><b>${k}</b><small>${S.data[k.toLowerCase() === 'stock' ? 'products' : k.toLowerCase()].length} rows</small></div><div class="side">Download</div></div>`).join('')
      + '<div class="item" data-act="backup"><div class="main"><b>Full backup</b><small>One file with everything, for safe keeping</small></div><div class="side">Download</div></div>';
  },
  csv(k) {
    const cell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    download(`la-fashions-${k.toLowerCase()}-${today()}.csv`, EXPORTS[k]().map((r) => r.map(cell).join(',')).join('\r\n'), 'text/csv');
  },
  backup() { const { users, ...rest } = S.data; download(`la-fashions-backup-${today()}.json`, JSON.stringify(rest, null, 1), 'application/json'); },
};

PAGES.settings = {
  page() {
    const c = cfg();
    const staff = S.data.users.filter((u) => u.role !== 'owner');
    const list = (name, label) => `<label class="f"><span>${label} (one per line)</span><textarea name="${name}" rows="4">${e(c[name].join('\n'))}</textarea></label>`;
    $('#main').innerHTML = `<button class="back" data-nav="more">‹ More</button>
      <form id="settings" class="form flat">
        <h3>Customer levels and alerts</h3>
        <div class="grid">
          <label class="f half"><span>Premium from total spend ₹</span><input name="premiumFrom" type="number" min="0" value="${e(c.premiumFrom)}"></label>
          <label class="f half"><span>Special from total spend ₹</span><input name="specialFrom" type="number" min="0" value="${e(c.specialFrom)}"></label>
          <label class="f half"><span>Target profit margin %</span><input name="targetMargin" type="number" min="0" max="100" value="${e(c.targetMargin)}"></label>
          <label class="f half"><span>Default low-stock alert level</span><input name="reorderLevel" type="number" min="0" value="${e(c.reorderLevel)}"></label>
        </div>
        <h3>Lists</h3>
        <div class="grid">${list('categories', 'Categories')}${list('types', 'Types')}${list('sizes', 'Sizes')}${list('payModes', 'Payment modes')}</div>
        <div class="actions"><span class="grow"></span><button class="btn primary" type="submit">Save settings</button></div>
      </form>
      ${S.store.mode === 'firebase' ? `<section><h3>Staff access</h3>
        <p class="hint">Staff sign in with their name and password. Staff can bill and add customers; they do not see buying prices, profit, purchases or suppliers. Switch a login off here if someone leaves.</p>
        ${staff.length ? staff.map((u) => `<div class="row"><div><b>${e(u.name)}</b></div>
          <span>${u.approved ? `<span class="badge ok">On</span> <button class="mini" data-act="staff" data-arg="${u.id}:0">Switch off</button>` : `<button class="btn primary" data-act="staff" data-arg="${u.id}:1">Switch on</button>`}</span></div>`).join('') : empty('No staff logins yet.')}</section>` : ''}`;
    $('#settings').onsubmit = (ev) => {
      ev.preventDefault();
      const v = Object.fromEntries(new FormData(ev.target).entries());
      const lines = (s) => [...new Set(s.split('\n').map((x) => x.trim()).filter(Boolean))];
      const data = { premiumFrom: num(v.premiumFrom), specialFrom: num(v.specialFrom), targetMargin: num(v.targetMargin), reorderLevel: num(v.reorderLevel), categories: lines(v.categories), types: lines(v.types), sizes: lines(v.sizes), payModes: lines(v.payModes) };
      if (!data.categories.length || !data.types.length || !data.payModes.length) return toast('Each list needs at least one entry.', true);
      save([{ type: 'set', col: 'settings', id: 'main', data }], 'Settings saved');
    };
  },
  staff(arg) { const [id, on] = arg.split(':'); save([{ type: 'update', col: 'users', id, data: { approved: on === '1' } }], on === '1' ? 'Login switched on' : 'Login switched off'); },
};

const OPEN = {
  product: (id) => productForm(byId('products', id)),
  customer: (id) => customerForm(byId('customers', id)),
  supplier: (id) => supplierForm(byId('suppliers', id)),
  purchase: (id) => purchaseForm(byId('purchases', id)),
  sale: (id) => saleView(byId('sales', id)),
};

// ---------- events ----------
document.addEventListener('click', (ev) => {
  if (ev.target.closest('[data-stop]')) return;
  const nav = ev.target.closest('[data-nav]');
  if (nav) return go(nav.dataset.nav);
  const act = ev.target.closest('[data-act]');
  if (act) {
    const a = act.dataset.act;
    if (a === 'newsale') return saleForm();
    if (a === 'newpurchase') return purchaseForm();
    return PAGES[S.page][a]?.(act.dataset.arg);
  }
  const open = ev.target.closest('[data-open]');
  if (open && !ev.target.closest('dialog')) { const [kind, id] = open.dataset.open.split(':'); OPEN[kind](id); }
});
document.addEventListener('input', (ev) => { if (ev.target.id === 'q') { S.ui.q = ev.target.value; PAGES[S.page].list?.(); } });
document.addEventListener('change', (ev) => { if (ev.target.id === 'filter') { S.ui.filter = ev.target.value; PAGES[S.page].list?.(); } });
$('#dlg').addEventListener('click', (ev) => { if (ev.target.id === 'dlg') closeDialog(); });

// ---------- sign-in and start ----------
const authError = (x) => {
  const c = String(x.code || x.message || x);
  if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(c)) return 'Wrong password.';
  if (/too-many-requests/.test(c)) return 'Too many tries. Wait a few minutes and try again.';
  if (/network/.test(c)) return 'No internet connection.';
  return c.replace('auth/', '').replace(/-/g, ' ');
};
function loginScreen(msg) {
  $('#app').innerHTML = `<div class="login"><div class="brand big">La <span>'</span> Fashions</div><p class="hint">Stock, sales and customers</p>
    <form id="login" class="form flat">
      <label class="f"><span>Name</span><select name="name" required><option value="">Choose your name</option>${LOGINS.map((n) => `<option>${e(n)}</option>`).join('')}</select></label>
      <label class="f"><span>Password</span><input name="password" type="password" required autocomplete="current-password"></label>
      <button class="btn primary big" type="submit">Sign in</button>
      <p class="hint">Forgot your password? Ask the owner.</p>
      <p class="neg" id="err">${e(msg || '')}</p>
    </form></div>`;
  $('#login').onsubmit = (ev) => {
    ev.preventDefault();
    const v = Object.fromEntries(new FormData(ev.target).entries());
    $('#err').textContent = '';
    S.store.auth.signIn(v.name, v.password).catch((x) => ($('#err').textContent = authError(x)));
  };
}
// Shown on first sign-in (the starting password is the same for everyone) and from More.
function passwordScreen(first) {
  const html = `<form id="pw" class="form ${first ? 'flat' : ''}">
      ${first ? '' : '<h2>Change password</h2>'}
      <label class="f"><span>Current password</span><input name="old" type="password" required autocomplete="current-password"></label>
      <label class="f" style="margin-top:10px"><span>New password (4 or more characters)</span><input name="new1" type="password" required minlength="4" autocomplete="new-password"></label>
      <label class="f" style="margin-top:10px"><span>New password again</span><input name="new2" type="password" required minlength="4" autocomplete="new-password"></label>
      <p class="neg" id="err"></p>
      <div class="actions"><span class="grow"></span>${first ? '<button type="button" class="btn" id="out">Sign out</button>' : '<button type="button" class="btn" data-cancel>Cancel</button>'}<button class="btn primary" type="submit">Save password</button></div>
    </form>`;
  if (first) $('#app').innerHTML = `<div class="login"><div class="brand big">La <span>'</span> Fashions</div><p>Hello ${e(S.user.name)}. Choose your own password before you start.</p>${html}</div>`;
  else openDialog(html);
  const form = $('#pw');
  if (first) $('#out').onclick = () => S.store.auth.signOut(); else $('[data-cancel]', form).onclick = closeDialog;
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const v = Object.fromEntries(new FormData(form).entries()), err = (m) => ($('#err').textContent = m);
    if (v.new1.length < 4) return err('Use at least 4 characters.');
    if (v.new1 !== v.new2) return err('The two new passwords do not match.');
    if (v.new1 === v.old || v.new1 === '1234') return err('Choose a password different from the starting one.');
    try {
      await S.store.auth.changePassword(v.old, v.new1);
      save([{ type: 'update', col: 'users', id: S.user.uid, data: { mustChange: false } }]);
      toast('Password changed');
      if (first) { shell(); listen(); } else closeDialog();
    } catch (x) { err(/invalid-credential|wrong-password/.test(String(x.code)) ? 'The current password is wrong.' : authError(x)); }
  };
}

function listen() {
  S.unsubs.forEach((u) => u()); S.unsubs = [];
  const cols = ['settings', 'products', 'customers', 'sales', ...(isOwner() ? ['purchases', 'suppliers'] : []), ...(isOwner() && S.store.mode === 'firebase' ? ['users'] : [])];
  let timer;
  for (const col of cols) S.unsubs.push(S.store.subscribe(col, (rows) => { S.data[col] = rows; clearTimeout(timer); timer = setTimeout(() => { if (!$('#dlg').open) refresh(); else S.stale = true; }, 30); }));
}
$('#dlg').addEventListener('close', () => { if (S.stale) { S.stale = false; refresh(); } });

async function start() {
  try { S.store = await createStore(firebaseConfig); }
  catch (err) { $('#app').innerHTML = `<div class="login"><p class="neg">Could not start: ${e(err.message)}</p></div>`; return; }
  S.store.auth.onChange(async (user) => {
    S.unsubs.forEach((u) => u()); S.unsubs = [];
    if (!user) { S.user = null; return loginScreen(); }
    S.user = user;
    try {
      const me = await S.store.claim(user);
      if (!me.approved) {
        $('#app').innerHTML = `<div class="login"><div class="brand big">La <span>'</span> Fashions</div><p>Hello ${e(user.name)}. Your login cannot open the shop right now.</p><p class="hint">This login is switched off. Ask the owner to switch it on in More, Settings and staff.</p><button class="btn" id="out">Sign out</button></div>`;
        $('#out').onclick = () => S.store.auth.signOut();
        return;
      }
      S.role = me.role;
      if (me.mustChange) return passwordScreen(true);
    } catch (err) { return loginScreen('Could not load your access: ' + (err.code || err.message)); }
    shell(); listen();
  });
}
start();
