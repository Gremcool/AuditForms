/* DARC Standard Compliance Audit Working Paper: front end (no external libraries). */
(() => {
'use strict';

// Never print "null" or "false" when an optional piece of the page is absent.
const _replaceChildren = Element.prototype.replaceChildren;
Element.prototype.replaceChildren = function (...kids) { return _replaceChildren.apply(this, kids.flat(Infinity).filter((x) => x != null && x !== false)); };

const TZ = 'Africa/Kigali';
let SCHEMA = null;
let ME = null;
let COUNT = null;          // number of submissions on file (for the nav tab)
let GUARD = null;          // () => true when there are unsaved changes

// ---------------------------------------------------------------------------
// tiny helpers
// ---------------------------------------------------------------------------
const PROPS = new Set(['value', 'checked', 'disabled', 'readOnly', 'type', 'placeholder', 'rows', 'id', 'htmlFor', 'title', 'href', 'name', 'colSpan', 'min', 'max', 'autocomplete', 'spellcheck', 'tabIndex', 'src', 'alt', 'width', 'height', 'selected', 'open']);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (PROPS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return el;
}
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '').slice(0, 14) : Math.random().toString(36).slice(2, 16));
const clone = (o) => JSON.parse(JSON.stringify(o));
const setCount = () => { const c = document.querySelector('.tabs .count'); if (c && COUNT != null) c.textContent = COUNT; };
async function loadSchema() { SCHEMA = await api('GET', '/api/schema'); }
const activeSecs = () => SCHEMA.sections.filter((x) => !x.archived);
const secLabel = (x) => (x.no ? x.no + '. ' : '') + x.short;
function sectionHasData(sec, d) {
  const x = d && d[sec.id];
  if (!x) return false;
  if (sec.type === 'table') return x.some((r) => !isBlankRow(sec.cols, r));
  if (sec.type === 'sheet') return sec.fields.some((f) => x[f.k]);
  return false;
}
const secsFor = (data) => SCHEMA.sections.filter((x) => !x.archived || sectionHasData(x, data));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const todayStr = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
function fmtDate(s) {
  if (!s) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return s;
  return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
function fmtStamp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const date = d.toLocaleDateString('en-GB', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' });
  const time = d.toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  return `${date}, ${time}`;
}
function fmtDay(iso) {
  return iso ? new Date(iso).toLocaleDateString('en-GB', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

async function api(method, url, body) {
  const r = await fetch(url, {
    method, credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'darc' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = null;
  try { j = await r.json(); } catch (_) { /* empty body */ }
  if (!r.ok) {
    const e = new Error((j && j.error) || 'Something went wrong. Try again.');
    e.status = r.status; e.data = j;
    if (r.status === 401 && url !== '/api/login') { ME = null; GUARD = null; renderApp(); }
    throw e;
  }
  return j;
}

function toast(msg, tone) {
  const t = h('div', { class: 'toast ' + (tone || ''), role: 'status' }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.classList.add('out'), 3800);
  setTimeout(() => t.remove(), 4300);
}

// ---------------------------------------------------------------------------
// modal / drawer
// ---------------------------------------------------------------------------
function overlay(content, { side = false, onClose } = {}) {
  const prev = document.activeElement;
  const box = h('div', { class: side ? 'drawer' : 'modal', role: 'dialog', 'aria-modal': 'true' }, content);
  const back = h('div', { class: 'backdrop' + (side ? ' side' : '') }, box);
  const close = () => { document.removeEventListener('keydown', esc); back.remove(); if (prev && prev.focus) prev.focus(); if (onClose) onClose(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  document.addEventListener('keydown', esc);
  document.body.append(back);
  const f = $('[autofocus], input, textarea, button.primary', box);
  if (f) setTimeout(() => f.focus(), 30);
  return { close, box };
}

function confirmDialog({ title, message, confirmText = 'Continue', cancelText = 'Go back', danger = false, extra }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } m.close(); };
    const m = overlay([
      h('h3', null, title),
      h('div', { class: 'modal-body' }, typeof message === 'string' ? h('p', null, message) : message, extra),
      h('div', { class: 'modal-actions' },
        h('button', { class: 'btn', onclick: () => finish(false) }, cancelText),
        h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => finish(true) }, confirmText)),
    ], { onClose: () => { if (!done) { done = true; resolve(false); } } });
  });
}

// ---------------------------------------------------------------------------
// schema-driven blank data
// ---------------------------------------------------------------------------
const pad = (n) => String(n).padStart(2, '0');

function newRow(cols, patch) {
  const r = { _id: uid() };
  cols.forEach((c) => { r[c.k] = ''; if (c.with_text) r[c.k + '_text'] = ''; });
  return Object.assign(r, patch || {});
}

function blankData() {
  const d = { _meta: { form_date: todayStr() } };
  for (const s of SCHEMA.sections) {
    if (s.type === 'grid' || s.type === 'sheet') {
      d[s.id] = {};
      s.fields.forEach((f) => { d[s.id][f.k] = f.type === 'daterange' ? { from: '', to: '' } : ''; });
    } else if (s.type === 'table') {
      d[s.id] = Array.from({ length: s.seed }, (_, i) => newRow(s.cols, { ref: s.prefix + pad(i + 1) }));
    } else if (s.type === 'findings') {
      d[s.id] = [newRow(s.fields)];
    } else if (s.type === 'extra') {
      d[s.id] = [];
    } else if (s.type === 'conclusion') {
      d[s.id] = {};
      s.items.forEach((i) => { d[s.id][i.k] = { answer: '', text: '' }; });
    } else if (s.type === 'signoff') {
      d[s.id] = { review_status: '' };
      s.slots.forEach((sl) => { d[s.id][sl.k] = { name: sl.name, designation: sl.designation }; });
    } else if (s.type === 'checklist') {
      d[s.id] = {};
      s.items.forEach((i) => { d[s.id][i.k] = { answer: '', note: '' }; });
    }
  }
  const s11 = SCHEMA.sections.find((s) => s.id === 's11');
  const me = ME || {};
  d.s1.prepared_by = [me.name, me.designation, fmtDate(d._meta.form_date)].filter(Boolean).join(' / ');
  d.s1.reviewed_1 = [s11.slots[1].name, s11.slots[1].designation].filter(Boolean).join(' / ');
  d.s1.reviewed_2 = [s11.slots[2].name, s11.slots[2].designation].filter(Boolean).join(' / ');
  return d;
}

// Fill in anything the saved data lacks (older submissions after a schema change).
function complete(data) {
  const b = blankData();
  for (const k of Object.keys(b)) if (data[k] == null) data[k] = b[k];
  return data;
}

const isBlankRow = (cols, r) => cols.every((c) => c.k === 'ref' || (!r[c.k] && !(c.with_text && r[c.k + '_text'])));

// Drop untouched spare rows so saved papers hold only real entries (keeps at least one row per table).
function tidy(data) {
  const d = clone(data);
  for (const s of SCHEMA.sections) {
    if (s.type === 'extra') { d[s.id] = (d[s.id] || []).filter((p) => p.title.trim() || p.text.trim() || p.cols.length); continue; }
    if (s.type !== 'table' && s.type !== 'findings') continue;
    const cols = s.type === 'table' ? s.cols : s.fields;
    const rows = d[s.id];
    if (!rows) continue;
    const kept = rows.filter((r) => !isBlankRow(cols, r));
    d[s.id] = kept.length ? kept : rows.slice(0, 1);
  }
  return d;
}

// ---------------------------------------------------------------------------
// progress / blanks
// ---------------------------------------------------------------------------
function sectionStats(s, d) {
  let filled = 0, total = 0;
  const see = (v) => { total++; if (v) filled++; };
  const x = d[s.id];
  if (s.type === 'grid' || s.type === 'sheet') {
    s.fields.forEach((f) => see(f.type === 'daterange' ? (x[f.k].from && (f.optional_end || x[f.k].to)) : x[f.k]));
  } else if (s.type === 'table' || s.type === 'findings') {
    const cols = s.type === 'table' ? s.cols : s.fields;
    x.filter((r) => !isBlankRow(cols, r) || x.length === 1).forEach((r) => cols.forEach((c) => { if (c.k !== 'ref') see(r[c.k] || (c.with_text && r[c.k + '_text'])); }));
    if (!total) total = cols.filter((c) => c.k !== 'ref').length;
  } else if (s.type === 'extra') {
    x.forEach((p) => see(p.title || p.text));
  } else if (s.type === 'conclusion') {
    s.items.forEach((i) => see(x[i.k].answer || x[i.k].text));
  } else if (s.type === 'checklist') {
    s.items.forEach((i) => see(x[i.k].answer));
  } else if (s.type === 'signoff') {
    s.slots.forEach((sl) => see(x[sl.k].name));
    see(x.review_status);
  }
  return { filled, total };
}

// ---------------------------------------------------------------------------
// form builder
// ---------------------------------------------------------------------------
function autosize(ta) { ta.style.height = 'auto'; ta.style.height = (ta.scrollHeight + 2) + 'px'; }
function sizeAll(root) { $$('textarea.inp', root).forEach(autosize); }

function field(ctx, obj, k, o = {}) {
  const ro = ctx.ro;
  const label = o.label || k;
  if (ro) {
    const v = obj[k] || '';
    return h('div', { class: 'ro-text', dataset: { tone: v } }, o.type === 'date' ? fmtDate(v) : v);
  }
  let el;
  const sync = () => { obj[k] = el.value; if (el.dataset.tone !== undefined) el.dataset.tone = el.value; ctx.touch(); };
  if (o.options) {
    el = h('select', { class: 'inp sel', disabled: ro, 'aria-label': label, dataset: o.tone || o.rating ? { tone: obj[k] || '' } : null },
      h('option', { value: '' }, ro ? '' : (o.short || 'Select')),
      o.options.map((v) => h('option', { value: v }, v)));
    el.value = obj[k] || '';
    el.addEventListener('change', sync);
  } else if (o.area) {
    el = h('textarea', { class: 'inp', rows: 1, readOnly: ro, placeholder: o.ph || '', 'aria-label': label, spellcheck: 'true' });
    el.value = obj[k] || '';
    el.addEventListener('input', () => { sync(); autosize(el); });
  } else {
    const type = o.type || 'text';
    el = h('input', { class: 'inp', type, readOnly: ro && type !== 'date', disabled: ro && type === 'date', placeholder: o.ph || '', 'aria-label': label, autocomplete: 'off' });
    el.value = obj[k] || '';
    if (o.list) {
      const id = 'dl-' + uid();
      el.setAttribute('list', id);
      el.addEventListener('input', sync);
      return [el, h('datalist', { id }, o.list.map((v) => h('option', { value: v })))];
    }
    el.addEventListener('input', sync);
  }
  if (o.invalidKey) el.dataset.field = o.invalidKey;
  if (o.invalidKey === 'wp_ref') {
    el.addEventListener('input', () => {
      const pos = el.selectionStart, up = el.value.toUpperCase().replace(/\s+/g, '');
      if (up !== el.value) { el.value = up; try { el.setSelectionRange(pos, pos); } catch (_) { /* ignore */ } obj[k] = up; }
    }, true);
  }
  return el;
}

function dateRange(ctx, obj, k, f) {
  const v = obj[k];
  if (ctx.ro) return h('div', { class: 'ro-text' }, [fmtDate(v.from), v.to ? ' to ' + fmtDate(v.to) : ''].join(''));
  const a = h('input', { class: 'inp', type: 'date', 'aria-label': f.label + (f.optional_end ? ' (from)' : ' start'), disabled: ctx.ro });
  const b = h('input', { class: 'inp', type: 'date', 'aria-label': f.label + (f.optional_end ? ' (to, optional)' : ' end'), disabled: ctx.ro });
  a.value = v.from || ''; b.value = v.to || '';
  a.addEventListener('input', () => { v.from = a.value; if (b.value && b.value < a.value) { b.value = ''; v.to = ''; } b.min = a.value; ctx.touch(); });
  b.addEventListener('input', () => { v.to = b.value; ctx.touch(); });
  if (a.value) b.min = a.value;
  return h('div', { class: 'dr' }, a, h('span', { class: 'dr-sep', 'aria-hidden': 'true' }, f.optional_end ? 'to' : '–'), b);
}

function sectionShell(s, ctx, body, extra) {
  return h('section', { class: 'sec', id: 'sec-' + s.id, dataset: { sec: s.id } },
    h('h2', { class: 'sec-h' }, `${s.no ? s.no + '. ' : ''}${s.title}`),
    s.note ? h('p', { class: 'note' }, s.note) : null,
    body, extra,
    s.foot ? h('p', { class: 'note' }, s.foot) : null);
}

function buildGrid(s, ctx) {
  const d = ctx.data[s.id];
  const rows = [];
  for (let i = 0; i < s.fields.length; i += 2) {
    const tr = h('tr');
    [s.fields[i], s.fields[i + 1]].forEach((f) => {
      if (!f) return;
      const cell = f.type === 'daterange' ? dateRange(ctx, d, f.k, f) : field(ctx, d, f.k, { ph: f.ph, label: f.label, area: true, invalidKey: f.k });
      tr.append(h('th', { class: 'rowh', scope: 'row' }, f.label, f.req && !ctx.ro ? h('span', { class: 'req', title: 'Required' }, '*') : null),
        h('td', { class: 'cell', dataset: { label: f.label } }, cell,
          f.hint && !ctx.ro ? h('div', { class: 'hint', 'data-hint': f.k }, f.hint) : null));
    });
    rows.push(tr);
  }
  return sectionShell(s, ctx, h('table', { class: 'grid4' },
    h('thead', null, h('tr', null, ['Field', 'Details', 'Field', 'Details'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, rows)));
}

function buildSheet(s, ctx) {
  const d = ctx.data[s.id];
  return sectionShell(s, ctx, h('table', { class: 'sheet2' },
    h('thead', null, h('tr', null, s.head.map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, s.fields.map((f) =>
      h('tr', null, h('th', { class: 'rowh', scope: 'row' }, f.label),
        h('td', { class: 'cell', dataset: { label: f.label } }, field(ctx, d, f.k, { ph: f.ph, area: true, label: f.label })))))));
}

function nextRef(s, rows) {
  let max = 0;
  rows.forEach((r) => { const m = /(\d+)\s*$/.exec(r.ref || ''); if (m) max = Math.max(max, +m[1]); });
  return s.prefix + pad(Math.max(max, rows.length) + 1);
}

function buildTable(s, ctx) {
  const rows = ctx.data[s.id];
  const body = h('div', { class: 'tbl-wrap' + (s.wide ? ' wide' : '') });
  const draw = () => {
    body.replaceChildren(h('table', { class: 'reg' + (s.wide ? ' wide' : '') },
      h('colgroup', null, s.cols.map((c) => h('col', { class: c.w ? 'c-ref' : '' })), ctx.ro ? null : h('col', { class: 'c-act' })),
      h('thead', null, h('tr', null, s.cols.map((c) => h('th', { scope: 'col' }, c.label)), ctx.ro ? null : h('th', { class: 'act-h', scope: 'col' }, h('span', { class: 'sr' }, 'Remove row')))),
      h('tbody', null, rows.map((r, idx) => h('tr', { dataset: { id: r._id } },
        s.cols.map((c) => h('td', { class: 'cell' + (c.k === 'ref' ? ' refcell' : ''), dataset: { label: c.label } },
          field(ctx, r, c.k, { ph: c.ph, area: c.k !== 'ref' && !c.type && !c.options, options: c.options, type: c.type, label: `${c.label}, row ${idx + 1}`, tone: c.tone, rating: c.k === 'inherent' })),
        ),
        ctx.ro ? null : h('td', { class: 'act' }, h('button', {
          class: 'icon-btn', type: 'button', title: 'Remove this row', 'aria-label': 'Remove row ' + (r.ref || idx + 1),
          onclick: async () => {
            const filled = !isBlankRow(s.cols, r);
            if (filled && !(await confirmDialog({ title: `Remove ${r.ref || 'this row'}?`, message: 'The content of this row will be deleted from the form. After submission, removals are recorded in the audit trail.', confirmText: 'Remove row', danger: true }))) return;
            rows.splice(idx, 1); if (!rows.length) rows.push(newRow(s.cols, { ref: s.prefix + '01' }));
            ctx.touch(); draw();
          },
        }, '×')))))));
    sizeAll(body);
  };
  draw();
  const add = ctx.ro ? null : h('button', {
    class: 'btn ghost sm add', type: 'button', onclick: () => {
      rows.push(newRow(s.cols, { ref: nextRef(s, rows) })); ctx.touch(); draw();
      const last = $('tbody tr:last-child .inp', body); if (last) last.focus();
    },
  }, '+ Add row');
  return sectionShell(s, ctx, body, add);
}

function buildFindings(s, ctx) {
  const list = ctx.data[s.id];
  const box = h('div', { class: 'findings' });
  const draw = () => {
    box.replaceChildren(...list.map((f, i) => h('div', { class: 'finding' },
      list.length > 1 || !ctx.ro ? h('div', { class: 'finding-h' },
        h('span', null, `Finding ${i + 1}`),
        !ctx.ro && list.length > 1 ? h('button', {
          class: 'btn ghost sm', type: 'button', onclick: async () => {
            if (!isBlankRow(s.fields, f) && !(await confirmDialog({ title: `Remove finding ${i + 1}?`, message: 'Its content will be deleted from the form. After submission, removals are recorded in the audit trail.', confirmText: 'Remove finding', danger: true }))) return;
            list.splice(i, 1); ctx.touch(); draw();
          },
        }, 'Remove finding') : null) : null,
      h('table', { class: 'sheet2' },
        h('thead', null, h('tr', null, s.head.map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', null, s.fields.map((fd) => h('tr', null,
          h('th', { class: 'rowh', scope: 'row' }, fd.label),
          h('td', { class: 'cell', dataset: { label: fd.label } },
            fd.options
              ? h('div', { class: 'combo' },
                field(ctx, f, fd.k, { options: fd.options, label: fd.label, tone: true, short: 'Rating' }),
                field(ctx, f, fd.k + '_text', { ph: 'Rationale', area: true, label: fd.label + ' rationale' }))
              : field(ctx, f, fd.k, { ph: fd.ph, area: true, label: fd.label }))))),
      ))));
    sizeAll(box);
  };
  draw();
  const add = ctx.ro ? null : h('button', { class: 'btn ghost sm add', type: 'button', onclick: () => { list.push(newRow(s.fields)); ctx.touch(); draw(); } }, '+ Add another finding');
  return sectionShell(s, ctx, box, add);
}

function buildConclusion(s, ctx) {
  const d = ctx.data[s.id];
  return sectionShell(s, ctx, h('table', { class: 'sheet2' },
    h('thead', null, h('tr', null, s.head.map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, s.items.map((it) => h('tr', null,
      h('th', { class: 'rowh', scope: 'row' }, it.label),
      h('td', { class: 'cell', dataset: { label: it.label } },
        h('div', { class: 'combo' },
          it.options ? field(ctx, d[it.k], 'answer', { options: it.options, label: it.label, short: 'Select', tone: it.k === 'q2' }) : null,
          field(ctx, d[it.k], 'text', { ph: it.ph, area: true, label: it.label + ' explanation' }))))))));
}

function sigFor(ctx, slot) {
  const mine = (ctx.sigs || []).filter((x) => x.slot === slot);
  const valid = mine.filter((x) => x.content_hash === ctx.contentHash).pop();
  const any = mine[mine.length - 1];
  return { valid, any };
}

function buildSignoff(s, ctx) {
  const d = ctx.data[s.id];
  const rows = s.slots.map((sl) => {
    const { valid, any } = sigFor(ctx, sl.k);
    let sigCell;
    if (ctx.mode === 'new') sigCell = h('div', { class: 'sig-ph' }, 'Signed after submission');
    else if (ctx.mode === 'edit') sigCell = h('div', { class: 'sig-ph' }, 'Sign after saving the revision');
    else if (valid) sigCell = h('div', { class: 'sig ok' }, h('img', { src: valid.image, alt: `Signature of ${valid.name}` }), h('div', { class: 'sig-cap' }, `${valid.name}`));
    else {
      const stale = any && ctx.isLatest;
      sigCell = h('div', { class: 'sig' + (stale ? ' stale' : '') },
        any ? h('img', { src: any.image, alt: 'Earlier signature', class: 'faded' }) : null,
        h('div', { class: 'sig-cap' }, stale ? `Signed on revision ${any.rev_no}. Content has changed since, so it needs signing again.` : (any ? 'Not signed on this revision' : 'Awaiting signature')),
        ME && ME.slot === sl.k && ctx.isLatest ? h('button', { class: 'btn primary sm', type: 'button', onclick: () => signModal(sl, ctx) }, stale ? 'Sign this revision' : 'Sign') : null);
    }
    return h('tr', null,
      h('th', { class: 'rowh', scope: 'row' }, sl.label),
      h('td', { class: 'cell', dataset: { label: 'Name' } }, field(ctx, d[sl.k], 'name', { ph: 'Name', area: true, label: sl.label + ' name' })),
      h('td', { class: 'cell', dataset: { label: 'Designation' } }, field(ctx, d[sl.k], 'designation', { ph: sl.k === 'prepared' ? 'Auditor / title' : 'Designation', area: true, label: sl.label + ' designation' })),
      h('td', { class: 'cell sigcell', dataset: { label: 'Signature' } }, sigCell),
      h('td', { class: 'cell datecell', dataset: { label: 'Date' } }, valid ? h('span', null, fmtDay(valid.signed_at)) : h('span', { class: 'blankline' }, '')));
  });
  const status = h('div', { class: 'status-row' }, h('strong', null, 'Review status:'),
    s.status_options.map((o) => {
      const on = d.review_status === o.v;
      const b = h('button', {
        class: 'chip' + (on ? ' on' : ''), type: 'button', role: 'radio', 'aria-checked': String(on), disabled: ctx.ro,
        onclick: () => { d.review_status = d.review_status === o.v ? '' : o.v; ctx.touch(); $$('.status-row .chip', status).forEach((c) => { const sel = c.dataset.v === d.review_status; c.classList.toggle('on', sel); c.setAttribute('aria-checked', String(sel)); }); },
        dataset: { v: o.v },
      }, h('span', { class: 'box', 'aria-hidden': 'true' }), o.label);
      return b;
    }));
  return sectionShell(s, ctx, h('table', { class: 'reg signoff' },
    h('thead', null, h('tr', null, ['Responsibility', 'Name', 'Designation', 'Signature', 'Date'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, rows)), status);
}

function buildChecklist(s, ctx) {
  const d = ctx.data[s.id];
  return sectionShell(s, ctx, h('table', { class: 'reg check' },
    h('thead', null, h('tr', null, s.head.map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, s.items.map((it) => h('tr', null,
      h('th', { class: 'rowh', scope: 'row' }, it.label),
      h('td', { class: 'cell', dataset: { label: 'Yes / No / N/A' } }, field(ctx, d[it.k], 'answer', { options: s.options, label: it.label, short: 'Select' })),
      h('td', { class: 'cell', dataset: { label: 'Reviewer note / reference' } }, field(ctx, d[it.k], 'note', { ph: 'Note or reference', area: true, label: it.label + ' note' })))))));
}

function buildAppendix(ctx) {
  const ref = (ctx.data.s1.wp_ref || '').trim();
  const ok = /^CA-[A-Z0-9]+-\d{2,}$/.test(ref);
  const r = ok ? ref : 'CA-PROC-01';
  const items = [['Working paper', r], ['Criteria', r + '-CR01'], ['Risk', r + '-R01'], ['Test', r + '-T01'], ['Evidence', r + '-E01'], ['Finding', r + '-F01'], ['Review note', r + '-RN01']];
  const ap = h('section', { class: 'sec', id: 'sec-appx', dataset: { sec: 'appx' } },
    h('h2', { class: 'sec-h' }, 'APPENDIX: REFERENCE NAMING STANDARD'),
    h('ul', { class: 'naming' }, items.map(([k, v], i) => h('li', null, `${k}: `, h('b', { 'data-naming': i }, v), i === 0 ? ' (Compliance Audit - Procurement).' : '.'))),
    h('p', { class: 'note' }, 'Governance note: This is a DARC working-paper template, not a substitute for the approved audit methodology, engagement programme, applicable professional standards or legal advice. Adapt criteria and procedures to each engagement.'),
    h('p', { class: 'conf' }, 'CONFIDENTIAL - CONTROLLED AUDIT DOCUMENT'));
  ap.refresh = () => {
    const w = (ctx.data.s1.wp_ref || '').trim();
    const good = /^CA-[A-Z0-9]+-\d{2,}$/.test(w) ? w : 'CA-PROC-01';
    const suf = ['', '-CR01', '-R01', '-T01', '-E01', '-F01', '-RN01'];
    $$('[data-naming]', ap).forEach((b, i) => { b.textContent = good + suf[i]; });
  };
  return ap;
}

function sheetHeader(ctx) {
  const head = h('header', { class: 'sheet-head' },
    h('div', { class: 'orgline' }, 'RMS LTD  |  AUDIT, RISK & COMPLIANCE'),
    h('h1', null, 'STANDARD COMPLIANCE AUDIT WORKING PAPER'),
    h('p', { class: 'subtitle' }, 'DARC - STANDARD TEMPLATE / AUDIT TOOL'),
    h('p', { class: 'purpose' }, 'Purpose: provide a consistent record of compliance audit planning, criteria, testing, evidence, exceptions, conclusions and review. Complete all relevant fields. Mark non-applicable fields N/A. The auditor must verify the applicable legal, regulatory, contractual and internal criteria and their effective versions before testing.'));
  return head;
}

function metaBar(ctx) {
  const p = ctx.paper;
  if (ctx.ro) {
    return h('div', { class: 'metabar' },
      h('div', { class: 'datestamp' }, h('span', { class: 'ds-l' }, 'Form date'), h('span', { class: 'ds-v' }, fmtDate(ctx.data._meta.form_date))),
      h('div', { class: 'meta-txt' },
        h('div', null, h('b', null, `Submission #${p.id}`), `  ·  revision ${ctx.rev} of ${p.latest_rev}`),
        h('div', { class: 'muted' }, ctx.rev === 1 ? `Submitted ${fmtStamp(p.revisions[0].saved_at)} by ${p.revisions[0].saved_by}` : `Revision ${ctx.rev} saved ${fmtStamp(p.revisions[ctx.rev - 1].saved_at)} by ${p.revisions[ctx.rev - 1].saved_by}`)),
      h('div', { class: 'fp', title: 'Fingerprint of this revision. It changes if even one character changes.' }, h('span', { class: 'muted' }, 'Fingerprint'), h('span', { class: 'fp-v' }, ctx.contentHash.slice(0, 12))));
  }
  const inp = h('input', { class: 'inp date-big', type: 'date', 'aria-label': 'Form date', value: ctx.data._meta.form_date });
  inp.addEventListener('input', () => { ctx.data._meta.form_date = inp.value; ctx.touch(); });
  return h('div', { class: 'metabar' },
    h('label', { class: 'datestamp edit' }, h('span', { class: 'ds-l' }, 'Form date'), inp),
    h('div', { class: 'meta-txt' },
      ctx.mode === 'edit'
        ? [h('div', null, h('b', null, `Editing submission #${p.id}`), `  ·  from revision ${ctx.rev}`), h('div', { class: 'muted' }, 'Saving creates a new revision. The earlier one stays on file.')]
        : [h('div', null, h('b', null, 'New working paper')), h('div', { class: 'muted' }, 'Pick the date this paper is for. The system also logs the exact time you submit.')]));
}

function buildForm(ctx) {
  const root = h('div', { class: 'sheet' + (ctx.ro ? ' ro' : '') });
  root.append(sheetHeader(ctx), metaBar(ctx));
  const builders = { grid: buildGrid, sheet: buildSheet, table: buildTable, findings: buildFindings, conclusion: buildConclusion, signoff: buildSignoff, checklist: buildChecklist, extra: buildExtra };
  ctx.secs.forEach((s) => root.append(builders[s.type](s, ctx)));
  const appx = buildAppendix(ctx);
  root.append(appx);
  root.appx = appx;
  return root;
}

// ---------------------------------------------------------------------------
// page: section rail
// ---------------------------------------------------------------------------
function buildRail(ctx, sheet) {
  const items = ctx.secs.map((s) => {
    const bar = h('span', { class: 'bar' }, h('i'));
    const a = h('a', { href: '#sec-' + s.id, dataset: { target: s.id }, onclick: (e) => { e.preventDefault(); const t = $('#sec-' + s.id); if (t) { t.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); } } },
      h('span', { class: 'no' }, s.no), h('span', { class: 'nm' }, s.short), bar);
    return a;
  });
  const appx = h('a', { href: '#sec-appx', dataset: { target: 'appx' }, onclick: (e) => { e.preventDefault(); $('#sec-appx').scrollIntoView({ block: 'start' }); } }, h('span', { class: 'no' }, 'A'), h('span', { class: 'nm' }, 'Naming standard'));
  const nav = h('nav', { class: 'rail', 'aria-label': 'Sections' }, h('div', { class: 'rail-t' }, 'Sections'), items, appx);
  const update = () => {
    ctx.secs.forEach((s, i) => {
      const st = sectionStats(s, ctx.data);
      const pct = st.total ? Math.round((st.filled / st.total) * 100) : 0;
      const a = items[i];
      $('.bar i', a).style.width = pct + '%';
      a.classList.toggle('done', pct === 100);
      a.title = `${st.filled} of ${st.total} filled`;
    });
  };
  nav.update = update;
  update();
  // highlight the section in view
  const io = new IntersectionObserver((es) => {
    es.forEach((e) => { if (e.isIntersecting) { $$('a', nav).forEach((a) => a.classList.toggle('cur', a.dataset.target === e.target.dataset.sec)); } });
  }, { rootMargin: '-15% 0px -75% 0px' });
  $$('.sec', sheet).forEach((s) => io.observe(s));
  return nav;
}

function jumpSelect(secs) {
  const sel = h('select', { class: 'inp jump', 'aria-label': 'Jump to section', onchange: (e) => { const t = $('#sec-' + e.target.value); if (t) t.scrollIntoView({ block: 'start' }); e.target.value = ''; } },
    h('option', { value: '' }, 'Jump to section…'),
    secs.map((s) => h('option', { value: s.id }, secLabel(s))), h('option', { value: 'appx' }, 'Appendix'));
  return sel;
}

// ---------------------------------------------------------------------------
// top bar / shell
// ---------------------------------------------------------------------------
function nav(href) { return (e) => { if (GUARD && GUARD() && !confirm('You have unsaved changes. Leave without saving?')) { e.preventDefault(); return; } }; }

function topbar(active) {
  const initials = ME.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const menu = h('div', { class: 'menu', hidden: true },
    h('div', { class: 'menu-who' }, h('b', null, ME.name), h('span', { class: 'muted' }, ME.designation || (ME.role === 'admin' ? 'Administrator' : 'Auditor'))),
    h('button', { class: 'menu-i', onclick: () => { menu.hidden = true; openGuide(0); } }, 'How it works'),
    h('button', { class: 'menu-i', onclick: () => { menu.hidden = true; passwordModal(false); } }, 'Change password'),
    ME.role === 'admin' ? h('button', { class: 'menu-i', onclick: () => { menu.hidden = true; location.hash = '#/people'; } }, 'Add or manage people') : null,
    h('button', { class: 'menu-i', onclick: async () => { if (GUARD && GUARD() && !confirm('You have unsaved changes. Sign out anyway?')) return; GUARD = null; await api('POST', '/api/logout'); ME = null; renderApp(); } }, 'Sign out'));
  const btn = h('button', { class: 'who', 'aria-haspopup': 'true', onclick: (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; } }, h('span', { class: 'avatar' }, initials), h('span', { class: 'who-n' }, ME.name));
  document.addEventListener('click', () => { menu.hidden = true; });
  return h('header', { class: 'top' },
    h('div', { class: 'top-in' },
      h('a', { class: 'brand', href: '#/new', onclick: nav() }, h('span', { class: 'mark' }, 'R'), h('span', { class: 'brand-t' }, h('b', null, 'RMS LTD'), h('span', null, 'Audit, Risk & Compliance'))),
      h('nav', { class: 'tabs', 'aria-label': 'Main' },
        h('a', { href: '#/new', class: active === 'new' ? 'on' : '', onclick: nav() }, 'New working paper'),
        h('a', { href: '#/submissions', class: active === 'subs' ? 'on' : '', onclick: nav() }, 'Submissions', COUNT != null ? h('span', { class: 'count' }, COUNT) : null),
        ME.role === 'admin' ? h('a', { href: '#/people', class: active === 'people' ? 'on' : '', onclick: nav() }, 'People') : null,
        ME.role === 'admin' ? h('a', { href: '#/sections', class: active === 'sections' ? 'on' : '', onclick: nav() }, 'Form sections') : null),
      h('button', { class: 'howbtn', type: 'button', onclick: () => openGuide(0) }, h('span', { 'aria-hidden': 'true' }, '?'), 'How it works'),
      h('div', { class: 'who-wrap' }, btn, menu)));
}

// ---------------------------------------------------------------------------
// auth screens
// ---------------------------------------------------------------------------
function loginScreen() {
  const err = h('div', { class: 'form-err', role: 'alert' });
  const u = h('input', { class: 'inp', id: 'lu', autocomplete: 'username', autofocus: true, spellcheck: false });
  const p = h('input', { class: 'inp', id: 'lp', type: 'password', autocomplete: 'current-password' });
  const go = async () => {
    err.textContent = '';
    try { const r = await api('POST', '/api/login', { username: u.value, password: p.value }); ME = r.user; await renderApp(); } catch (e) { err.textContent = e.message; }
  };
  [u, p].forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
  return h('main', { class: 'auth' },
    h('div', { class: 'auth-card' },
      h('div', { class: 'brand big' }, h('span', { class: 'mark' }, 'R'), h('span', { class: 'brand-t' }, h('b', null, 'RMS LTD'), h('span', null, 'Audit, Risk & Compliance'))),
      h('h1', null, 'Standard compliance audit working paper'),
      h('p', { class: 'muted' }, 'Sign in to fill in, review and sign working papers.'),
      h('label', { for: 'lu', class: 'lbl' }, 'Username'), u,
      h('label', { for: 'lp', class: 'lbl' }, 'Password'), p, err,
      h('button', { class: 'btn primary wide', onclick: go }, 'Sign in'),
      h('p', { class: 'fine' }, 'Forgot your password? Ask the administrator to reset it (People tab). Confidential: every change you make is recorded against your name.')));
}

function forcedPasswordScreen() {
  return h('main', { class: 'auth' }, h('div', { class: 'auth-card' },
    h('h1', null, 'Set your own password'),
    h('p', { class: 'muted' }, `Welcome, ${ME.name}. Replace the temporary password you were given before you continue.`),
    passwordForm(true)));
}

function passwordForm(forced, done) {
  const err = h('div', { class: 'form-err', role: 'alert' });
  const o = h('input', { class: 'inp', type: 'password', autocomplete: 'current-password', id: 'pw0' });
  const n = h('input', { class: 'inp', type: 'password', autocomplete: 'new-password', id: 'pw1' });
  const c = h('input', { class: 'inp', type: 'password', autocomplete: 'new-password', id: 'pw2' });
  const go = async () => {
    err.textContent = '';
    if (n.value !== c.value) { err.textContent = 'The two new passwords do not match.'; return; }
    try {
      await api('POST', '/api/change-password', { old: o.value, new: n.value });
      toast('Password changed', 'ok');
      if (forced) { ME.must_change = false; renderApp(); } else if (done) done();
    } catch (e) { err.textContent = e.message; }
  };
  return h('div', { class: 'pwform' },
    h('label', { class: 'lbl', for: 'pw0' }, forced ? 'Temporary password' : 'Current password'), o,
    h('label', { class: 'lbl', for: 'pw1' }, 'New password (10 characters or more)'), n,
    h('label', { class: 'lbl', for: 'pw2' }, 'Repeat new password'), c, err,
    h('button', { class: 'btn primary wide', onclick: go }, forced ? 'Save and continue' : 'Change password'));
}

function passwordModal() {
  const m = overlay([h('h3', null, 'Change password'), h('div', { class: 'modal-body' }, passwordForm(false, () => m.close()))]);
}

async function verifyModal() {
  const body = h('div', { class: 'modal-body' }, h('p', { class: 'muted' }, 'Checking every saved revision, signature and audit entry…'));
  const m = overlay([h('h3', null, 'Record integrity'), body, h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: () => m.close() }, 'Close'))]);
  try {
    const r = await api('GET', '/api/verify');
    body.replaceChildren(
      h('div', { class: 'verdict ' + (r.ok ? 'ok' : 'bad') }, r.ok ? 'All records are intact.' : 'Some records do not match their fingerprints.'),
      h('p', { class: 'muted' }, `Checked ${r.checked.revisions} revisions, ${r.checked.signatures} signatures and ${r.checked.audit_entries} audit entries.`),
      r.problems.length ? h('ul', { class: 'problems' }, r.problems.map((p) => h('li', null, p))) : null);
  } catch (e) { body.replaceChildren(h('p', { class: 'form-err' }, e.message)); }
}

// ---------------------------------------------------------------------------
// signing
// ---------------------------------------------------------------------------
function signModal(slot, ctx) {
  const W = 560, H = 180;
  const canvas = h('canvas', { class: 'sigpad', width: W * 2, height: H * 2, 'aria-label': 'Draw your signature here' });
  const g = canvas.getContext('2d');
  g.scale(2, 2); g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#0d2a4a';
  let drawing = false, dirty = false, last = null, mode = 'draw';
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) }; };
  canvas.addEventListener('pointerdown', (e) => { if (mode !== 'draw') return; drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); g.beginPath(); g.moveTo(last.x, last.y); g.lineTo(last.x + .01, last.y + .01); g.stroke(); dirty = true; });
  canvas.addEventListener('pointermove', (e) => { if (!drawing) return; const p = pos(e); g.beginPath(); g.moveTo(last.x, last.y); g.lineTo(p.x, p.y); g.stroke(); last = p; });
  ['pointerup', 'pointercancel'].forEach((ev) => canvas.addEventListener(ev, () => { drawing = false; }));
  const wipe = () => { g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); g.restore(); dirty = false; };
  const typed = h('input', { class: 'inp', value: ME.name, 'aria-label': 'Type your name', hidden: true });
  const renderTyped = async () => {
    wipe(); await document.fonts.load('600 64px Caveat');
    g.save(); g.fillStyle = '#0d2a4a'; g.font = '600 64px Caveat, cursive'; g.textBaseline = 'middle'; g.fillText(typed.value || '', 24, H / 2); g.restore(); dirty = !!typed.value;
  };
  typed.addEventListener('input', renderTyped);
  const tabs = h('div', { class: 'seg', role: 'tablist' });
  const setMode = (m) => { mode = m; typed.hidden = m !== 'type'; $$('button', tabs).forEach((b) => b.classList.toggle('on', b.dataset.m === m)); canvas.classList.toggle('typed', m === 'type'); if (m === 'type') renderTyped(); else wipe(); };
  tabs.append(h('button', { class: 'on', dataset: { m: 'draw' }, role: 'tab', onclick: () => setMode('draw') }, 'Draw'), h('button', { dataset: { m: 'type' }, role: 'tab', onclick: () => setMode('type') }, 'Type'));
  const pw = h('input', { class: 'inp', type: 'password', autocomplete: 'current-password', 'aria-label': 'Your password' });
  const ok = h('input', { type: 'checkbox', id: 'signok' });
  const err = h('div', { class: 'form-err', role: 'alert' });
  const go = h('button', { class: 'btn primary', onclick: async () => {
    err.textContent = '';
    if (!dirty) { err.textContent = 'Add your signature first.'; return; }
    if (!ok.checked) { err.textContent = 'Tick the confirmation to continue.'; return; }
    go.disabled = true;
    try {
      await api('POST', `/api/papers/${ctx.paper.id}/sign`, { slot: slot.k, password: pw.value, image: canvas.toDataURL('image/png'), rev_no: ctx.rev });
      m.close(); toast('Signed', 'ok'); route();
    } catch (e) { err.textContent = e.message; go.disabled = false; }
  } }, 'Sign this revision');
  const m = overlay([
    h('h3', null, `Sign as ${slot.label}`),
    h('div', { class: 'modal-body' },
      h('p', { class: 'muted' }, `You are signing revision ${ctx.rev} of ${ctx.data.s1.wp_ref || 'this paper'}, dated ${fmtDate(ctx.data._meta.form_date)}. If anyone changes the paper afterwards, the signature will show as out of date and needs to be signed again.`),
      tabs, typed, h('div', { class: 'padwrap' }, canvas, h('button', { class: 'link-btn', onclick: () => { if (mode === 'draw') wipe(); else { typed.value = ''; wipe(); } } }, 'Clear')),
      h('label', { class: 'lbl' }, 'Confirm with your password'), pw,
      h('label', { class: 'confirm' }, ok, h('span', null, 'I have reviewed this revision and this is my signature.')), err),
    h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), go)]);
}

// ---------------------------------------------------------------------------
// page: new working paper
// ---------------------------------------------------------------------------
const draftKey = () => `darc.draft.${ME.id}`;

function readDraft() {
  try { const d = JSON.parse(localStorage.getItem(draftKey())); if (d && d.data) return d; } catch (_) { /* ignore */ }
  return null;
}

async function pageNew(view, banner) {
  view.replaceChildren(h('div', { class: 'loading' }, 'Loading…'));
  try { await loadSchema(); } catch (e) { if (e.status === 401) return; }
  let list = [];
  try { list = (await api('GET', '/api/papers')).papers; COUNT = list.length; setCount(); } catch (e) { if (e.status === 401) return; }
  const draft = readDraft();
  const data = draft ? complete(draft.data) : blankData();
  const snapshot = () => JSON.stringify(data);
  const start = snapshot();
  let timer = null;
  const ctx = { mode: 'new', ro: false, data, secs: activeSecs(), touch: () => { rail.update(); sheet.appx.refresh(); wpCheck(); clearTimeout(timer); timer = setTimeout(save, 500); } };
  const save = () => { try { if (snapshot() === JSON.stringify(blankData())) { localStorage.removeItem(draftKey()); } else { localStorage.setItem(draftKey(), JSON.stringify({ data, at: new Date().toISOString() })); } stamp.textContent = 'Draft saved on this device ' + new Date().toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }); } catch (_) { /* storage full or blocked */ } };
  const sheet = buildForm(ctx);
  const rail = buildRail(ctx, sheet);
  const stamp = h('span', { class: 'muted draft' }, draft ? `Draft restored (saved ${fmtStamp(draft.at)})` : '');
  const wpInput = $('input[data-field="wp_ref"]', sheet);
  const wpHint = $('[data-hint="wp_ref"]', sheet);
  const wpCheck = () => { const v = (data.s1.wp_ref || '').trim(); const bad = v && !/^CA-[A-Z0-9]+-\d{2,}$/.test(v); if (wpHint) wpHint.classList.toggle('warn', !!bad); };

  const prevBar = h('div', { class: 'prevbar' },
    list.length
      ? [h('div', null, h('b', null, `${list.length} submission${list.length === 1 ? '' : 's'} on file`), h('span', { class: 'muted' }, `  ·  latest: ${list[0].wp_ref || 'untitled'}, form dated ${fmtDate(list[0].form_date)}`)),
        h('a', { class: 'btn', href: '#/submissions' }, 'Review previous submissions')]
      : h('div', { class: 'muted' }, 'No submissions yet. Yours will be the first.'));

  // ---- survey-style steps: one section at a time ----
  const sections = ctx.secs;
  const last = sections.length - 1;
  let step = 0;
  sheet.classList.add('wiz');
  const stepTitle = h('div', { class: 'step-t' });
  const fill = h('i');
  const stepSel = h('select', { class: 'inp step-sel', 'aria-label': 'Go to step', onchange: (e) => go(+e.target.value) },
    sections.map((s, i) => h('option', { value: i }, secLabel(s))));
  const stepbar = h('div', { class: 'stepbar' }, h('div', { class: 'step-row' }, stepTitle, stepSel), h('div', { class: 'step-prog' }, fill));
  const backBtn = h('button', { class: 'btn', onclick: () => go(step - 1) }, 'Back');
  const nextBtn = h('button', { class: 'btn primary', onclick: () => go(step + 1) }, 'Next');
  const submitBtn = h('button', { class: 'btn primary', onclick: submit }, 'Submit working paper');
  function render() {
    $$('.sec', sheet).forEach((el) => el.classList.toggle('cur', el.dataset.sec === sections[step].id || (el.dataset.sec === 'appx' && step === last)));
    sheet.classList.toggle('step0', step === 0);
    stepTitle.textContent = `Step ${step + 1} of ${sections.length}`;
    fill.style.width = ((step + 1) / sections.length * 100) + '%';
    stepSel.value = String(step);
    backBtn.hidden = step === 0; nextBtn.hidden = step === last; submitBtn.hidden = step !== last;
    sizeAll(sheet);
  }
  function checkHead() {
    $$('.invalid', sheet).forEach((e) => e.classList.remove('invalid'));
    const miss = [];
    [['wp_ref', 'WP reference'], ['entity', 'Entity / auditee'], ['engagement_title', 'Engagement title']].forEach(([k, l]) => { if (!(data.s1[k] || '').trim()) miss.push([k, l]); });
    if (!data._meta.form_date) miss.push(['form_date', 'Form date']);
    if (!miss.length) return true;
    step = 0; render();
    const elOf = (k) => (k === 'form_date' ? $('.date-big', sheet) : $(`[data-field="${k}"]`, sheet));
    miss.forEach(([k]) => { const el = elOf(k); if (el) el.classList.add('invalid'); });
    const first = elOf(miss[0][0]); if (first) { first.scrollIntoView({ block: 'center' }); first.focus(); }
    toast(`Fill in ${miss.map((m) => m[1]).join(', ')} first.`, 'bad');
    return false;
  }
  function go(i) {
    const t = Math.max(0, Math.min(last, i));
    if (t > 0 && step === 0 && !checkHead()) return;
    step = t; render(); window.scrollTo(0, 0);
  }
  const bar = h('div', { class: 'actionbar' },
    h('div', { class: 'ab-l' }, backBtn, stamp, draft ? h('button', { class: 'link-btn', onclick: discard }, 'Discard draft') : null),
    h('div', { class: 'ab-r' }, h('button', { class: 'btn ghost', onclick: discard }, 'Clear form'), nextBtn, submitBtn));

  async function discard() {
    const dirty = snapshot() !== JSON.stringify(blankData());
    if (dirty && !(await confirmDialog({ title: 'Clear the whole form?', message: 'Everything you have typed on this device will be removed. Submitted papers are not affected.', confirmText: 'Clear form', danger: true }))) return;
    localStorage.removeItem(draftKey()); pageNew(view);
  }

  async function submit() {
    if (!checkHead()) return;
    const clean = tidy(data);
    submitBtn.disabled = true;
    try {
      const r = await api('POST', '/api/papers', { data: clean });
      localStorage.removeItem(draftKey());
      COUNT = (COUNT || 0) + 1; setCount();
      window.scrollTo(0, 0);
      pageNew(view, { id: r.id, ref: clean.s1.wp_ref, date: clean._meta.form_date });
    } catch (e) { toast(e.message, 'bad'); submitBtn.disabled = false; }
  }

  GUARD = null;
  const layout = h('div', { class: 'layout' }, rail, h('main', { class: 'main' },
    banner ? h('div', { class: 'banner ok' }, h('div', null, h('b', null, `Submitted ${banner.ref}`), `, form dated ${fmtDate(banner.date)}, saved as submission #${banner.id}. The form below is blank for your next paper.`), h('a', { class: 'btn sm', href: '#/paper/' + banner.id }, 'View submission')) : null,
    prevBar, stepbar, sheet, bar));
  view.replaceChildren(layout);
  render(); wpCheck();
  if (!draft) save();
  window.__onresize = () => sizeAll(sheet);
}

// ---------------------------------------------------------------------------
// page: submissions list
// ---------------------------------------------------------------------------
const SLOT_SHORT = { prepared: 'Prepared', review1: 'Review 1', review2: 'Review 2' };
const STATUS_LABEL = { approved: 'Approved', approved_comments: 'Approved with comments', requires_review: 'Requires further review' };

function sigDots(p) {
  return h('div', { class: 'dots', 'aria-label': 'Sign-off status' }, ['prepared', 'review1', 'review2'].map((k) => {
    const st = p.signatures[k] || 'none';
    return h('span', { class: 'dot ' + st, title: `${SLOT_SHORT[k]}: ${st === 'valid' ? 'signed' : st === 'stale' ? 'signed, changed since' : 'not signed'}` }, h('i'), SLOT_SHORT[k]);
  }));
}
const sigState = (p) => { const n = Object.values(p.signatures).filter((v) => v === 'valid').length; const stale = Object.values(p.signatures).includes('stale'); return stale ? 'resign' : n === 3 ? 'full' : 'open'; };

async function pageSubmissions(view) {
  view.replaceChildren(h('div', { class: 'loading' }, 'Loading…'));
  GUARD = null;
  let all = [];
  try { all = (await api('GET', '/api/papers')).papers; COUNT = all.length; $('.tabs .count') && ($('.tabs .count').textContent = COUNT); } catch (e) { if (e.status === 401) return; toast(e.message, 'bad'); }
  let filter = 'all';
  const q = h('input', { class: 'inp search', type: 'search', placeholder: 'Search by WP reference, title, entity or person', 'aria-label': 'Search submissions' });
  const chips = h('div', { class: 'chips' });
  const out = h('div', { class: 'list-out' });
  const F = [['all', 'All'], ['open', 'Awaiting signatures'], ['full', 'Fully signed'], ['resign', 'Needs signing again']];
  const draw = () => {
    const t = q.value.trim().toLowerCase();
    const rows = all.filter((p) => (filter === 'all' || sigState(p) === filter) && (!t || [p.wp_ref, p.title, p.entity, p.created_by, p.form_date, '#' + p.id].join(' ').toLowerCase().includes(t)));
    chips.replaceChildren(...F.map(([k, l]) => h('button', { class: 'chip flat' + (filter === k ? ' on' : ''), onclick: () => { filter = k; draw(); } }, l, h('span', { class: 'n' }, k === 'all' ? all.length : all.filter((p) => sigState(p) === k).length))));
    out.replaceChildren(rows.length
      ? h('table', { class: 'list' },
        h('thead', null, h('tr', null, ['Working paper', 'Engagement', 'Form date', 'Submitted', 'Rev.', 'Sign-off', 'Review status'].map((t2) => h('th', { scope: 'col' }, t2)))),
        h('tbody', null, rows.map((p) => h('tr', { class: 'clickable', tabIndex: 0, onclick: () => { location.hash = '#/paper/' + p.id; }, onkeydown: (e) => { if (e.key === 'Enter') location.hash = '#/paper/' + p.id; } },
          h('td', { dataset: { label: 'Working paper' } }, h('a', { class: 'ref', href: '#/paper/' + p.id, onclick: (e) => e.stopPropagation() }, p.wp_ref || 'No reference'), h('div', { class: 'muted' }, `#${p.id}`)),
          h('td', { dataset: { label: 'Engagement' } }, h('div', null, p.title || 'Untitled'), h('div', { class: 'muted' }, p.entity)),
          h('td', { dataset: { label: 'Form date' } }, fmtDate(p.form_date)),
          h('td', { dataset: { label: 'Submitted' } }, h('div', null, fmtStamp(p.created_at)), h('div', { class: 'muted' }, p.created_by)),
          h('td', { dataset: { label: 'Revision' } }, p.rev_no > 1 ? h('span', { class: 'revtag', title: `Last saved ${fmtStamp(p.saved_at)} by ${p.saved_by}` }, 'Rev ' + p.rev_no) : h('span', { class: 'muted' }, 'Original')),
          h('td', { dataset: { label: 'Sign-off' } }, sigDots(p)),
          h('td', { dataset: { label: 'Review status' } }, p.review_status ? STATUS_LABEL[p.review_status] : h('span', { class: 'muted' }, 'Not set'))))))
      : h('div', { class: 'empty' }, all.length ? h('p', null, 'Nothing matches. Clear the search or choose another filter.') : [h('p', null, 'No submissions yet.'), h('a', { class: 'btn primary', href: '#/new' }, 'Start the first working paper')]));
  };
  q.addEventListener('input', draw);
  view.replaceChildren(h('main', { class: 'page-narrow' },
    h('div', { class: 'pagehead' }, h('div', null, h('h1', { class: 'ph1' }, 'Submissions'), h('p', { class: 'muted' }, 'Every submitted working paper, newest first. Open one to read it, edit it, sign it or see its audit trail.')),
      h('a', { class: 'btn primary', href: '#/new' }, 'New working paper')),
    h('div', { class: 'toolbar' }, q, chips), out));
  draw();
}

// ---------------------------------------------------------------------------
// page: people (admin)
// ---------------------------------------------------------------------------
function genPassword() {
  const abc = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const a = new Uint32Array(10); crypto.getRandomValues(a);
  return [...a].map((n) => abc[n % abc.length]).join('');
}

async function pagePeople(view) {
  GUARD = null;
  if (ME.role !== 'admin') { location.hash = '#/new'; return; }
  view.replaceChildren(h('div', { class: 'loading' }, 'Loading…'));
  const cred = h('div', { class: 'cred', hidden: true });
  const tableBox = h('div');
  const showCred = (x, title) => {
    const text = `RMS DARC working paper\nAddress: ${location.origin}\nUsername: ${x.username}\nPassword: ${x.password}`;
    cred.hidden = false;
    cred.replaceChildren(
      h('div', { class: 'cred-t' }, title),
      h('div', { class: 'cred-grid' }, h('span', null, 'Name'), h('b', null, x.name), h('span', null, 'Username'), h('b', null, x.username), h('span', null, 'Password'), h('b', null, x.password)),
      h('div', { class: 'cred-a' }, h('button', { class: 'btn sm', onclick: async () => { try { await navigator.clipboard.writeText(text); toast('Login details copied', 'ok'); } catch (_) { toast('Select and copy the details by hand', 'bad'); } } }, 'Copy login details'),
        h('span', { class: 'muted' }, 'Share these privately. They can change the password themselves from the menu.')));
    cred.scrollIntoView({ block: 'nearest' });
  };

  // add-person form
  const name = h('input', { class: 'inp box', placeholder: 'e.g. Jean Habimana', 'aria-label': 'Full name', autocomplete: 'off' });
  const desig = h('input', { class: 'inp box', placeholder: 'Optional', 'aria-label': 'Designation', autocomplete: 'off' });
  const user = h('input', { class: 'inp box', placeholder: 'Made from the name', 'aria-label': 'Username', autocomplete: 'off', spellcheck: false });
  const pw = h('input', { class: 'inp box', 'aria-label': 'Password', autocomplete: 'off', spellcheck: false });
  pw.value = genPassword();
  const role = h('select', { class: 'inp box sel', 'aria-label': 'Role' }, h('option', { value: 'user' }, 'Auditor (fills in and edits papers)'), h('option', { value: 'admin' }, 'Administrator (also manages people)'));
  const slot = h('select', { class: 'inp box sel', 'aria-label': 'Signs as' }, h('option', { value: '' }, 'Does not sign'), SCHEMA.sections.find((x) => x.id === 's11').slots.map((x) => h('option', { value: x.k }, x.label)));
  let edited = false;
  user.addEventListener('input', () => { edited = true; });
  name.addEventListener('input', () => { if (!edited) user.value = name.value.trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9._-]/g, ''); });
  const err = h('div', { class: 'form-err', role: 'alert' });
  const addBtn = h('button', { class: 'btn primary', onclick: async () => {
    err.textContent = '';
    if (!name.value.trim()) { err.textContent = 'Enter the person\'s full name.'; name.focus(); return; }
    addBtn.disabled = true;
    try {
      const x = await api('POST', '/api/users', { name: name.value, designation: desig.value, username: user.value, password: pw.value, role: role.value, slot: slot.value });
      showCred(x, `${x.name} has been added`);
      name.value = ''; desig.value = ''; user.value = ''; edited = false; pw.value = genPassword(); role.value = 'user'; slot.value = '';
      await load();
    } catch (e) { err.textContent = e.message; } finally { addBtn.disabled = false; }
  } }, 'Add person');
  const lab = (t, el, cls) => h('label', { class: 'fld ' + (cls || '') }, h('span', null, t), el);
  const addCard = h('section', { class: 'people-card' },
    h('h2', null, 'Add a person'),
    h('p', { class: 'muted' }, 'Fill in the name and press Add person. They get an account straight away and can sign in with the details shown. A password is suggested for you; change it if you prefer.'),
    h('div', { class: 'add-grid' }, lab('Full name', name), lab('Designation', desig), lab('Role', role), lab('Signs as', slot), lab('Username', user), lab('Password', pw)),
    err, h('div', { class: 'add-actions' }, addBtn, h('button', { class: 'link-btn', onclick: () => { pw.value = genPassword(); } }, 'Suggest another password')));

  async function load() {
    const r = await api('GET', '/api/users');
    const slotOpts = (cur) => [h('option', { value: '', selected: !cur }, 'Does not sign'), r.slots.map((x) => h('option', { value: x.k, selected: cur === x.k }, x.label))];
    const update = async (u, patch) => { try { await api('POST', `/api/users/${u.id}/update`, { role: u.role, slot: u.sign_slot, ...patch }); toast('Saved', 'ok'); await load(); } catch (e) { toast(e.message, 'bad'); await load(); } };
    tableBox.replaceChildren(h('table', { class: 'list people' },
      h('thead', null, h('tr', null, ['Person', 'Role', 'Signs as', 'Status', ''].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', null, r.users.map((u) => h('tr', { class: u.active ? '' : 'off' },
        h('td', { dataset: { label: 'Person' } }, h('b', null, u.display_name), h('div', { class: 'muted' }, u.username + (u.designation ? '  ·  ' + u.designation : ''))),
        h('td', { dataset: { label: 'Role' } }, h('select', { class: 'inp box sel sm', 'aria-label': 'Role of ' + u.display_name, onchange: (e) => update(u, { role: e.target.value }) },
          h('option', { value: 'user', selected: u.role !== 'admin' }, 'Auditor'), h('option', { value: 'admin', selected: u.role === 'admin' }, 'Administrator'))),
        h('td', { dataset: { label: 'Signs as' } }, h('select', { class: 'inp box sel sm', 'aria-label': 'Signs as, ' + u.display_name, onchange: (e) => update(u, { slot: e.target.value || null }) }, slotOpts(u.sign_slot))),
        h('td', { dataset: { label: 'Status' } }, u.active ? 'Active' : 'Deactivated'),
        h('td', { class: 'acts' },
          h('button', { class: 'btn ghost sm', onclick: async () => { try { const x = await api('POST', `/api/users/${u.id}/reset`, {}); showCred(x, `New password for ${x.name}`); } catch (e) { toast(e.message, 'bad'); } } }, 'Reset password'),
          h('button', { class: 'btn ghost sm', onclick: async () => { try { await api('POST', `/api/users/${u.id}/active`, { active: !u.active }); await load(); } catch (e) { toast(e.message, 'bad'); } } }, u.active ? 'Deactivate' : 'Reactivate')))))));
  }
  view.replaceChildren(h('main', { class: 'page-narrow' },
    h('div', { class: 'pagehead' }, h('div', null, h('h1', { class: 'ph1' }, 'People'), h('p', { class: 'muted' }, 'Add colleagues and choose which sign-off line each one signs.'))),
    cred, addCard, h('h2', { class: 'sub-h' }, 'Everyone with an account'), tableBox));
  await load();
}

// ---------------------------------------------------------------------------
// page: one submission (view / edit / audit)
// ---------------------------------------------------------------------------
async function pagePaper(view, pid, sub, revParam) {
  view.replaceChildren(h('div', { class: 'loading' }, 'Loading…'));
  try { await loadSchema(); } catch (e) { if (e.status === 401) return; }
  let p;
  try { p = await api('GET', `/api/papers/${pid}` + (revParam ? `?rev=${revParam}` : '')); } catch (e) {
    view.replaceChildren(h('main', { class: 'page-narrow' }, h('div', { class: 'empty' }, h('p', null, e.message), h('a', { class: 'btn', href: '#/submissions' }, 'Back to submissions')))); return;
  }
  const data = complete(p.data);
  const editing = sub === 'edit';
  if (editing && p.rev_no !== p.latest_rev) { location.hash = `#/paper/${pid}/edit`; return; }
  const isLatest = p.rev_no === p.latest_rev;
  const wp = data.s1.wp_ref || 'No reference';

  const head = h('div', { class: 'pagehead tight' },
    h('div', null,
      h('a', { class: 'crumb', href: '#/submissions', onclick: nav() }, '‹ Submissions'),
      h('h1', { class: 'ph1' }, wp, h('span', { class: 'ph-sub' }, data.s1.engagement_title || '')),
    ),
    null);

  if (sub === 'audit') { location.hash = `#/paper/${pid}`; return; }

  const ctx = { mode: editing ? 'edit' : 'view', ro: !editing, data, secs: secsFor(data), paper: p, rev: p.rev_no, isLatest, sigs: p.signatures, contentHash: p.content_hash, touch: () => { if (!ctx.ro) { rail.update(); sheet.appx.refresh(); updateSave(); } } };
  const original = JSON.stringify(data);
  const sheet = buildForm(ctx);
  const rail = buildRail(ctx, sheet);
  const dirty = () => editing && JSON.stringify(data) !== original;
  GUARD = editing ? dirty : null;
  window.onbeforeunload = editing ? (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } } : null;

  let bar;
  if (editing) {
    const reason = h('input', { class: 'inp reason', placeholder: 'Reason for this change (required, kept in the audit trail)', 'aria-label': 'Reason for change', maxlength: 500 });
    const save = h('button', { class: 'btn primary', disabled: true, onclick: async () => {
      const clean = tidy(data);
      save.disabled = true;
      try {
        const r = await api('PUT', `/api/papers/${pid}`, { data: clean, base_rev: p.latest_rev, reason: reason.value });
        GUARD = null; window.onbeforeunload = null;
        toast(r.unchanged ? 'No changes to save' : `Saved as revision ${r.rev_no}`, r.unchanged ? '' : 'ok');
        location.hash = `#/paper/${pid}`;
      } catch (e) { toast(e.message, 'bad'); save.disabled = false; if (e.status === 409) { GUARD = null; setTimeout(() => { location.hash = `#/paper/${pid}`; route(); }, 1500); } }
    } }, 'Save as new revision');
    window.__updateSave = () => { save.disabled = !(dirty() && reason.value.trim().length >= 3); };
    reason.addEventListener('input', window.__updateSave);
    bar = h('div', { class: 'actionbar' }, h('div', { class: 'ab-l grow' }, reason), h('div', { class: 'ab-r' },
      h('a', { class: 'btn ghost', href: `#/paper/${pid}`, onclick: nav() }, 'Cancel'), save));
  } else {
    bar = h('div', { class: 'actionbar' },
      h('div', { class: 'ab-l' }, isLatest ? null : h('span', { class: 'muted' }, 'You are reading an earlier revision.')),
      h('div', { class: 'ab-r' },
        h('a', { class: 'btn ghost', href: `/api/papers/${pid}/download?rev=${p.rev_no}`, download: '' }, 'Download Word'),
        h('button', { class: 'btn ghost', onclick: () => window.print() }, 'Print or save as PDF'),
        h('button', { class: 'btn ghost', onclick: async () => { localStorage.setItem(draftKey(), JSON.stringify({ data: dupe(data), at: new Date().toISOString() })); toast('Copied into a new form'); location.hash = '#/new'; } }, 'Start a new form from this'),
        isLatest ? h('a', { class: 'btn primary', href: `#/paper/${pid}/edit` }, 'Edit') : h('a', { class: 'btn primary', href: `#/paper/${pid}` }, 'Go to latest revision')));
  }
  function updateSave() { if (window.__updateSave) window.__updateSave(); }

  const revSel = h('select', { class: 'inp revsel', 'aria-label': 'Revision', onchange: (e) => { location.hash = +e.target.value === p.latest_rev ? `#/paper/${pid}` : `#/paper/${pid}/rev/${e.target.value}`; } },
    p.revisions.slice().reverse().map((r) => h('option', { value: r.rev_no, selected: r.rev_no === p.rev_no }, `Revision ${r.rev_no}${r.rev_no === p.latest_rev ? ' (current)' : ''}: ${fmtStamp(r.saved_at)}, ${r.saved_by}`)));

  const notes = [];
  if (!isLatest && !editing) notes.push(h('div', { class: 'banner warn' }, h('div', null, h('b', null, `Revision ${p.rev_no} is not the current version.`), ` It was replaced on ${fmtStamp(p.revisions[p.rev_no].saved_at)}. Reason given: “${p.revisions[p.rev_no].reason}”.`)));
  if (editing) notes.push(h('div', { class: 'banner info' }, h('div', null, 'Editing creates revision ' + (p.latest_rev + 1) + '. The original text stays on file and every change is listed in the audit trail. Existing signatures will need to be signed again.')));

  const layout = h('div', { class: 'layout' }, rail, h('main', { class: 'main' }, head, notes,
    !editing && p.revisions.length > 1 ? h('div', { class: 'revbar' }, h('span', { class: 'muted' }, 'Viewing'), revSel) : null,
    h('div', { class: 'jumpwrap' }, jumpSelect(ctx.secs)), sheet,
    editing ? null : historyBox(pid, p),
    h('p', { class: 'printmeta' }, `Printed ${fmtStamp(new Date().toISOString())} by ${ME.name}. Submission #${pid}, revision ${p.rev_no}, fingerprint ${p.content_hash.slice(0, 12)}.`), bar));
  view.replaceChildren(layout);
  sizeAll(sheet);
  window.__onresize = () => sizeAll(sheet);
}

function historyBox(pid, p) {
  const body = h('div', { class: 'hist-body' });
  const d = h('details', { class: 'history' }, h('summary', null, `History and changes (${p.revisions.length} revision${p.revisions.length === 1 ? '' : 's'})`), body);
  let loaded = false;
  d.addEventListener('toggle', async () => {
    if (!d.open || loaded) return;
    loaded = true; body.textContent = 'Loading…';
    try { const a = await api('GET', `/api/papers/${pid}/audit`); body.replaceChildren(auditView(a.entries, p)); } catch (e) { body.textContent = e.message; loaded = false; }
  });
  return d;
}

function dupe(data) {
  // Copy for "start a new form from this": fresh row ids, today's date, results kept, sign-offs not carried.
  const d = clone(data);
  d._meta.form_date = todayStr();
  d.s11.review_status = '';
  SCHEMA.sections.forEach((s) => { if ((s.type === 'table' || s.type === 'findings') && d[s.id]) d[s.id].forEach((r) => { r._id = uid(); }); });
  return d;
}

// ---------------------------------------------------------------------------
// audit trail view
// ---------------------------------------------------------------------------
function auditView(entries, p) {
  const text = (e) => {
    const d = e.detail;
    if (e.action === 'created') return ['Submitted the working paper', `Revision 1 · form dated ${fmtDate(d.form_date)}`];
    if (e.action === 'revised') return [`Saved revision ${e.rev_no}`, d.reason];
    if (e.action === 'signed') return [`Signed as ${d.label}`, `On revision ${e.rev_no}`];
    if (e.action === 'downloaded') return ['Downloaded a Word copy', `Revision ${e.rev_no}`];
    return [e.action.replace(/_/g, ' '), ''];
  };
  const ledger = h('ol', { class: 'ledger' }, entries.map((e) => {
    const [t, sub] = text(e);
    const changes = e.action === 'revised' ? e.detail.changes || [] : [];
    return h('li', { class: 'led ' + e.action },
      h('div', { class: 'led-time' }, h('div', null, fmtStamp(e.ts))),
      h('div', { class: 'led-dot', 'aria-hidden': 'true' }),
      h('div', { class: 'led-body' },
        h('div', { class: 'led-t' }, h('b', null, t), h('span', { class: 'muted' }, ` by ${e.user}`)),
        sub ? h('div', { class: e.action === 'revised' ? 'led-reason' : 'muted' }, e.action === 'revised' ? `“${sub}”` : sub) : null,
        changes.length ? h('details', { class: 'chg' }, h('summary', null, `${e.detail.n_changes} change${e.detail.n_changes === 1 ? '' : 's'}`),
          h('div', { class: 'chg-wrap' }, h('table', { class: 'difft' }, h('thead', null, h('tr', null, ['Where', 'Before', 'After'].map((x) => h('th', null, x)))),
            h('tbody', null, changes.map((c) => h('tr', null,
              h('td', null, h('div', { class: 'muted' }, c.section), h('div', null, c.label)),
              h('td', { class: 'del' }, c.old || h('span', { class: 'muted' }, 'empty')),
              h('td', { class: 'ins' }, c.new || h('span', { class: 'muted' }, 'removed')))))),
            e.detail.n_changes > changes.length ? h('p', { class: 'muted pad' }, `Showing the first ${changes.length} of ${e.detail.n_changes}.`) : null)) : null,
        h('div', { class: 'led-fp muted' }, e.detail.hash ? `Fingerprint ${e.detail.hash.slice(0, 12)}` : '', e.ip ? `  ·  ${e.ip}` : '')));
  }));
  return h('div', { class: 'audit' },
    h('div', { class: 'audit-head' }, h('p', { class: 'muted' }, 'Every action on this submission, oldest first. Entries cannot be edited or deleted, and each one is chained to the one before it.'),
      h('button', { class: 'btn', onclick: verifyModal }, 'Check record integrity')),
    ledger);
}

// ---------------------------------------------------------------------------
// extra pages: people add as many pages as they like, each with notes and an optional table
// ---------------------------------------------------------------------------
function newXRow(pg) { const cells = {}; pg.cols.forEach((c) => { cells[c._id] = ''; }); return { _id: uid(), cells }; }

function buildExtra(s, ctx) {
  const pages = ctx.data[s.id];
  const box = h('div', { class: 'xpages' });
  const hasContent = (pg) => pg.title || pg.text || pg.rows.some((r) => Object.values(r.cells).some(Boolean));

  function pageCard(pg, i) {
    const tbox = h('div', { class: 'xtable-box' });
    const drawT = () => {
      if (!pg.cols.length) {
        tbox.replaceChildren(ctx.ro ? null : h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { pg.cols.push({ _id: uid(), name: 'Column 1' }, { _id: uid(), name: 'Column 2' }); pg.rows.push(newXRow(pg)); ctx.touch(); drawT(); } }, '+ Add a table to this page'));
        return;
      }
      const head = pg.cols.map((c) => h('th', { scope: 'col' }, ctx.ro ? c.name : h('div', { class: 'xh' },
        h('input', { class: 'xh-in', value: c.name, placeholder: 'Column name', 'aria-label': 'Column name', oninput: (e) => { c.name = e.target.value; const ci = pg.cols.indexOf(c); $$('tbody tr', tbox).forEach((tr, ri) => { const el = tr.children[ci] && $('.inp', tr.children[ci]); if (el) el.setAttribute('aria-label', `${c.name || 'Column'}, row ${ri + 1}`); if (tr.children[ci]) tr.children[ci].dataset.label = c.name || 'Column'; }); ctx.touch(); } }),
        pg.cols.length > 1 ? h('button', { class: 'xh-x', type: 'button', title: 'Remove this column', 'aria-label': 'Remove column ' + c.name, onclick: () => { pg.cols.splice(pg.cols.indexOf(c), 1); pg.rows.forEach((r) => delete r.cells[c._id]); ctx.touch(); drawT(); } }, '×') : null)));
      const body = pg.rows.map((r, ri) => h('tr', null,
        pg.cols.map((c) => h('td', { class: 'cell', dataset: { label: c.name || 'Column' } }, field(ctx, r.cells, c._id, { ph: '', area: true, label: `${c.name || 'Column'}, row ${ri + 1}` }))),
        ctx.ro ? null : h('td', { class: 'act' }, h('button', { class: 'icon-btn', type: 'button', title: 'Remove this row', 'aria-label': 'Remove row ' + (ri + 1), onclick: () => { pg.rows.splice(ri, 1); ctx.touch(); drawT(); } }, '×'))));
      tbox.replaceChildren(
        h('div', { class: 'tbl-wrap' }, h('table', { class: 'xtable' }, h('thead', null, h('tr', null, head, ctx.ro ? null : h('th', { class: 'act-h' }))), h('tbody', null, body))),
        ctx.ro ? null : h('div', { class: 'xt-actions' },
          h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { pg.rows.push(newXRow(pg)); ctx.touch(); drawT(); } }, '+ Add row'),
          pg.cols.length < 10 ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { pg.cols.push({ _id: uid(), name: 'Column ' + (pg.cols.length + 1) }); pg.rows.forEach((r) => { r.cells[pg.cols[pg.cols.length - 1]._id] = ''; }); ctx.touch(); drawT(); } }, '+ Add column') : null,
          h('button', { class: 'btn ghost sm danger-text', type: 'button', onclick: async () => {
            if (pg.rows.some((r) => Object.values(r.cells).some(Boolean)) && !(await confirmDialog({ title: 'Remove this table?', message: 'The table and what is typed in it will be deleted from this page.', confirmText: 'Remove table', danger: true }))) return;
            pg.cols.length = 0; pg.rows.length = 0; ctx.touch(); drawT();
          } }, 'Remove table')));
      sizeAll(tbox);
    };
    drawT();
    return h('div', { class: 'xpage' },
      h('div', { class: 'xpage-h' }, h('span', null, `Page ${i + 1}`),
        ctx.ro ? null : h('button', { class: 'btn ghost sm danger-text', type: 'button', onclick: async () => {
          if (hasContent(pg) && !(await confirmDialog({ title: `Remove page ${i + 1}?`, message: 'Everything on this page will be deleted from the form.', confirmText: 'Remove page', danger: true }))) return;
          pages.splice(i, 1); ctx.touch(); draw();
        } }, 'Remove page')),
      h('label', { class: 'xf' }, h('span', null, 'Page title'), h('div', { class: 'xf-box' }, field(ctx, pg, 'title', { ph: 'e.g. Annex A: Site visit photos', label: 'Page title' }))),
      h('label', { class: 'xf' }, h('span', null, 'Notes'), h('div', { class: 'xf-box' }, field(ctx, pg, 'text', { ph: 'Write anything this page needs to record', area: true, label: 'Page notes' }))),
      tbox);
  }
  function draw() {
    box.replaceChildren(...pages.map(pageCard),
      pages.length ? null : h('div', { class: 'xempty' }, ctx.ro ? 'No extra pages were added to this paper.' : 'No extra pages yet. Press “+ Add a page” whenever this audit needs more room.'));
    sizeAll(box);
  }
  draw();
  const add = ctx.ro ? null : h('button', { class: 'btn primary add-page', type: 'button', onclick: () => {
    pages.push({ _id: uid(), title: '', text: '', cols: [], rows: [] }); ctx.touch(); draw();
    const last = $$('.xpage', box).pop(); if (last) { last.scrollIntoView({ block: 'center' }); const i = $('.inp', last); if (i) i.focus(); }
  } }, '+ Add a page');
  return sectionShell(s, ctx, box, add);
}

// ---------------------------------------------------------------------------
// page: form sections (admin)
// ---------------------------------------------------------------------------
async function pageFormSections(view) {
  GUARD = null;
  if (ME.role !== 'admin') { location.hash = '#/new'; return; }
  view.replaceChildren(h('div', { class: 'loading' }, 'Loading…'));
  const listBox = h('div');
  let kind = 'table';
  const title = h('input', { class: 'inp box', placeholder: 'e.g. Follow-up actions', 'aria-label': 'Section title', autocomplete: 'off' });
  const note = h('input', { class: 'inp box', placeholder: 'Optional short instruction shown above the section', 'aria-label': 'Instruction', autocomplete: 'off' });
  const cols = h('textarea', { class: 'inp box', rows: 4, 'aria-label': 'Columns or questions', spellcheck: 'true' });
  const colsLab = h('span');
  const seg = h('div', { class: 'seg', role: 'tablist' },
    h('button', { class: 'on', dataset: { k: 'table' }, type: 'button', onclick: () => setKind('table') }, 'Table (people can add rows)'),
    h('button', { dataset: { k: 'questions' }, type: 'button', onclick: () => setKind('questions') }, 'Questions (one text box each)'));
  function setKind(k) {
    kind = k; $$('button', seg).forEach((b) => b.classList.toggle('on', b.dataset.k === k));
    colsLab.textContent = k === 'table' ? 'Column headings, one per line' : 'Questions or items, one per line';
    cols.placeholder = k === 'table' ? 'Action\nOwner\nDue date' : 'Who attended the visit?\nWhat was observed?';
  }
  setKind('table');
  const err = h('div', { class: 'form-err', role: 'alert' });
  const addBtn = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    err.textContent = '';
    const list = cols.value.split('\n').map((x) => x.trim()).filter(Boolean);
    addBtn.disabled = true;
    try {
      const r = await api('POST', '/api/form-sections', { title: title.value, note: note.value, kind, columns: list });
      toast(`Section ${r.no} added. Everyone sees it in new papers.`, 'ok');
      title.value = ''; note.value = ''; cols.value = ''; await load();
    } catch (e) { err.textContent = e.message; } finally { addBtn.disabled = false; }
  } }, 'Add section');

  async function load() {
    const r = await api('GET', '/api/form-sections');
    listBox.replaceChildren(r.sections.length
      ? h('table', { class: 'list people' }, h('thead', null, h('tr', null, ['Step', 'Section', 'Layout', 'Status', ''].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', null, r.sections.map((x) => h('tr', { class: x.active ? '' : 'off' },
          h('td', { dataset: { label: 'Step' } }, h('b', null, x.no)),
          h('td', { dataset: { label: 'Section' } }, h('b', null, x.title), h('div', { class: 'muted' }, x.cols.join('  ·  '))),
          h('td', { dataset: { label: 'Layout' } }, x.kind === 'table' ? 'Table' : 'Questions'),
          h('td', { dataset: { label: 'Status' } }, x.active ? 'Shown in new papers' : 'Archived'),
          h('td', { class: 'acts' }, h('button', { class: 'btn ghost sm', onclick: async () => {
            if (x.active && !(await confirmDialog({ title: `Archive “${x.title}”?`, message: 'It will no longer appear in new papers. Papers that already contain it keep their answers and still show it.', confirmText: 'Archive' }))) return;
            try { await api('POST', `/api/form-sections/${x.id}/active`, { active: !x.active }); await load(); } catch (e) { toast(e.message, 'bad'); }
          } }, x.active ? 'Archive' : 'Restore'))))))
      : h('div', { class: 'xempty' }, 'No extra sections yet. The paper has its 12 standard sections.'));
  }
  const lab = (t, el, cls) => h('label', { class: 'fld ' + (cls || '') }, typeof t === 'string' ? h('span', null, t) : t, el);
  view.replaceChildren(h('main', { class: 'page-narrow' },
    h('div', { class: 'pagehead' }, h('div', null, h('h1', { class: 'ph1' }, 'Form sections'),
      h('p', { class: 'muted' }, 'Add new standard sections to the working paper whenever you need them. No code changes.'))),
    h('div', { class: 'how-box' },
      h('div', null, h('b', null, 'Three ways to get more pages')),
      h('ol', null,
        h('li', null, h('b', null, 'Add a section here.'), ' Everyone sees it as a new step (13, 14 …) in every new paper.'),
        h('li', null, h('b', null, 'Extra pages inside a paper.'), ' Anyone can add as many as they like on the last step, “Additional pages”.'),
        h('li', null, h('b', null, 'Submit as many papers as you want.'), ' There is no limit.')),
      h('p', { class: 'muted' }, 'The 12 standard sections stay exactly as on the paper. Papers already submitted are never changed.')),
    h('section', { class: 'people-card' }, h('h2', null, 'Add a section'),
      h('div', { class: 'add-grid' }, lab('Section title', title), lab('Instruction (optional)', note)),
      h('div', { class: 'fld', style: 'margin-top:12px' }, h('span', null, 'How should people fill it in?'), seg),
      h('div', { class: 'fld', style: 'margin-top:12px' }, colsLab, cols),
      err, h('div', { class: 'add-actions' }, addBtn)),
    h('h2', { class: 'sub-h' }, 'Sections you have added'), listBox));
  await load();
}

// ---------------------------------------------------------------------------
// how-to guide (animated)
// ---------------------------------------------------------------------------
const CUR = (a, b, c, d) => `<span class="g-cursor" style="--x0:${a[0]}%;--y0:${a[1]}%;--x1:${b[0]}%;--y1:${b[1]}%;--x2:${c[0]}%;--y2:${c[1]}%;--x3:${d[0]}%;--y3:${d[1]}%"></span>`;
const SCENES = {
  steps: () => `<div class="g-win"><div class="g-top"><span>Step 1 of 12</span><i class="g-prog"><i class="g-fill"></i></i></div>
    <div class="g-hwrap"><div class="g-h g-gone1">1. Identification and control</div><div class="g-h g-in1">2. Audit objective, scope and approach</div></div>
    <div class="g-body g-gone1"><div class="g-line"><span>Entity / auditee</span><em><b class="t1">Rwanda Mining Ltd</b></em></div><div class="g-line"><span>WP reference</span><em><b class="t2">CA-PROC-01</b></em></div></div>
    <div class="g-body g-in1"><div class="g-line"><span>Audit objective</span><em>Check procurement complied…</em></div></div>
    <div class="g-foot"><span class="g-btn">Back</span><span class="g-btn pri p1">Next ›</span></div>${CUR([60, 40], [86, 86], [86, 86], [60, 40])}</div>`,
  rows: () => `<div class="g-win"><div class="g-h">3. Compliance criteria register</div>
    <div class="g-tbl"><div class="g-tr head"><b>Ref.</b><b>Source</b><b>Clause</b><b></b></div>
    <div class="g-tr"><b>CR-01</b><span>Law 62/2018</span><span>Art. 41</span><i>×</i></div>
    <div class="g-tr g-rowout"><b>CR-02</b><span>SOP-07</span><span>Sec. 3</span><i class="g-x">×</i></div>
    <div class="g-tr g-rowin"><b>CR-03</b><span></span><span></span><i>×</i></div></div>
    <div class="g-foot"><span class="g-btn ghostb p1">+ Add row</span></div>${CUR([50, 40], [19, 86], [92, 52], [60, 40])}</div>`,
  pages: () => `<div class="g-win"><div class="g-top"><span>Step 13 of 13</span><i class="g-prog"><i style="width:100%"></i></i></div>
    <div class="g-h">Additional pages</div><span class="g-btn pri p1">+ Add a page</span>
    <div class="g-page g-in1"><div class="g-line"><span>Page title</span><em><b class="t2">Annex A: Site photos</b></em></div>
    <div class="g-mini g-in2"><div class="g-tr head"><b>Photo</b><b>Location</b><b>Date</b></div><div class="g-tr"><span>IMG_01</span><span>Store room</span><span>12 Nov</span></div></div></div>${CUR([62, 50], [22, 34], [22, 34], [62, 50])}</div>`,
  submit: () => `<div class="g-win"><div class="g-ok g-in1">✓ Submitted CA-PROC-01. The form is blank for your next paper.</div>
    <div class="g-h">12. Completion checklist</div><div class="g-body g-gone1"><div class="g-line"><span>Objective, scope complete</span><em>Yes</em></div><div class="g-line"><span>Criteria verified</span><em>Yes</em></div><div class="g-line"><span>Evidence indexed</span><em>Yes</em></div></div>
    <div class="g-foot"><span class="g-btn">Back</span><span class="g-btn pri p1">Submit working paper</span></div>${CUR([40, 50], [82, 86], [82, 86], [40, 50])}</div>`,
  list: () => `<div class="g-win"><div class="g-h">Submissions</div><div class="g-split"><div class="g-tbl">
    <div class="g-row"><b>CA-FIN-02</b><span>Payroll audit</span></div><div class="g-row g-hl"><b>CA-PROC-01</b><span>Procurement audit</span></div><div class="g-row"><b>CA-HR-03</b><span>Leave records</span></div></div>
    <div class="g-paper g-in1"><b>CA-PROC-01</b><span>Read-only, exactly as submitted</span><i></i><i></i><i class="s"></i></div></div>${CUR([30, 80], [32, 52], [32, 52], [30, 80])}</div>`,
  edit: () => `<div class="g-win"><div class="g-top"><b>CA-PROC-01</b><span class="g-btn pri p1">Edit</span></div>
    <div class="g-line" style="margin-top:8px"><span>Clause / requirement</span><em>Art. 41, 15 days</em></div>
    <div class="g-line g-in1" style="margin-top:10px"><span>Reason</span><em><b class="t2">Corrected the notice period</b></em></div>
    <div class="g-hist g-in2"><i></i><div><b>Saved revision 2</b> by you<br><small>“Corrected the notice period”: Before → After</small></div></div>
    <div class="g-foot"><span class="g-btn pri p2">Save as new revision</span></div>${CUR([40, 60], [88, 14], [82, 86], [40, 60])}</div>`,
  sign: () => `<div class="g-win"><div class="g-h">11. Formal preparation and review sign-off</div>
    <div class="g-line"><span>Reviewed by 1</span><em class="g-sig"><span class="g-btn pri p1 g-signbtn">Sign</span><svg viewBox="0 0 160 40" class="g-ink"><path d="M4 30 C20 4 30 4 36 24 S52 34 60 14 S84 6 90 26 S120 32 156 12" fill="none" stroke="#0d2a4a" stroke-width="2.4" stroke-linecap="round" pathLength="1"/></svg></em></div>
    <div class="g-foot"><span class="g-btn ghostb p2">⬇ Download Word</span><span class="g-doc g-in2">CA-PROC-01_rev1.docx</span></div>${CUR([60, 30], [22, 47], [26, 86], [60, 30])}</div>`,
  admin: () => `<div class="g-win"><div class="g-h">People</div><div class="g-line"><span>Full name</span><em><b class="t1">Jean Habimana</b></em></div>
    <span class="g-btn pri p1" style="margin-top:8px;display:inline-block">Add person</span>
    <div class="g-cred g-in1"><b>Jean Habimana has been added</b><br>Username <b>jean</b> · Password <b>••••••••••</b> <u>Copy login details</u></div>
    <div class="g-cred2 g-in2">Form sections: add a new standard step for everyone</div>${CUR([60, 30], [22, 62], [22, 62], [60, 30])}</div>`,
};

function guideSlides() {
  const s = [
    { t: 'Fill it in, one step at a time', d: 'Each step is one section of the paper. Fill it in, then press Next. Your answers are kept on your device as you go, so you can leave and come back.', scene: 'steps' },
    { t: 'Add or remove rows when you need to', d: 'Tables start with a few rows. Press + Add row for more, or the × at the end of a row to remove it.', scene: 'rows' },
    { t: 'Need more pages? Add your own', d: 'On the last step, “Additional pages”, press + Add a page. Give it a title, notes and, if you like, a table. Add as many pages as the audit needs.', scene: 'pages' },
    { t: 'Submit', d: 'On the last step press Submit working paper. It is saved with its date and time, and the form is blank for your next paper.', scene: 'submit' },
    { t: 'Find earlier papers', d: 'Open Submissions to search for a paper and read it. Nothing is ever overwritten, and you can submit as many papers as you want.', scene: 'list' },
    { t: 'Edit, and say why', d: 'Open a paper and press Edit. Change what you need, give a reason, and save. The old version stays, and History and changes lists what changed.', scene: 'edit' },
    { t: 'Sign and download', d: 'Reviewers press Sign, draw or type a signature, and confirm with their password. Download Word gives you a copy of the paper.', scene: 'sign' },
  ];
  if (ME && ME.role === 'admin') s.push({ t: 'Add people and new sections', d: 'Administrators use People to add colleagues, and Form sections to add new standard steps that everyone sees in new papers.', scene: 'admin' });
  return s;
}

function openGuide(startAt = 0) {
  const slides = guideSlides();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let i = Math.min(startAt, slides.length - 1), playing = !reduce, timer = null;
  const stage = h('div', { class: 'g-stage' });
  const title = h('h4'); const desc = h('p');
  const count = h('span', { class: 'muted' });
  const dots = h('div', { class: 'g-dots' });
  const playBtn = h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { playing = !playing; sync(); } });
  const back = h('button', { class: 'btn', type: 'button', onclick: () => go(i - 1) }, 'Back');
  const next = h('button', { class: 'btn primary', type: 'button', onclick: () => { if (i === slides.length - 1) m.close(); else go(i + 1); } });
  function show() {
    const tpl = document.createElement('template'); tpl.innerHTML = SCENES[slides[i].scene]();
    stage.replaceChildren(tpl.content);
    title.textContent = slides[i].t; desc.textContent = slides[i].d;
    count.textContent = `${i + 1} of ${slides.length}`;
    dots.replaceChildren(...slides.map((_, k) => h('button', { class: 'g-dot' + (k === i ? ' on' : ''), type: 'button', 'aria-label': 'Go to step ' + (k + 1), onclick: () => go(k) })));
    back.disabled = i === 0; next.textContent = i === slides.length - 1 ? 'Got it' : 'Next';
  }
  function sync() { playBtn.textContent = playing ? 'Pause' : 'Play'; clearInterval(timer); if (playing) timer = setInterval(() => { if (i < slides.length - 1) go(i + 1); else { playing = false; sync(); } }, 8500); }
  function go(k) { i = Math.max(0, Math.min(slides.length - 1, k)); show(); if (playing) sync(); }
  const key = (e) => { if (e.key === 'ArrowRight') go(i + 1); if (e.key === 'ArrowLeft') go(i - 1); };
  document.addEventListener('keydown', key);
  const m = overlay([
    h('div', { class: 'guide-h' }, h('h3', null, 'How it works'), h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => m.close() }, '×')),
    stage, h('div', { class: 'guide-cap' }, title, desc),
    h('div', { class: 'guide-nav' }, h('div', { class: 'g-left' }, count, playBtn), dots, h('div', { class: 'g-right' }, back, next))],
  { onClose: () => { clearInterval(timer); document.removeEventListener('keydown', key); try { localStorage.setItem('darc.guide.' + ME.id, '1'); } catch (_) { /* ignore */ } } });
  m.box.classList.add('guide');
  show(); sync();
}

function maybeShowGuide() {
  try { if (!localStorage.getItem('darc.guide.' + ME.id)) setTimeout(() => openGuide(0), 600); } catch (_) { /* ignore */ }
}

// ---------------------------------------------------------------------------
// router
// ---------------------------------------------------------------------------
async function route() {
  if (!ME || ME.must_change) return;
  const view = $('#view');
  if (!view) return;
  window.onbeforeunload = null;
  window.__updateSave = null;
  const hash = location.hash || '#/new';
  let m;
  const top = $('#topslot');
  const active = /^#\/people/.test(hash) ? 'people' : /^#\/sections/.test(hash) ? 'sections' : /^#\/submissions|^#\/paper/.test(hash) ? 'subs' : 'new';
  const setTop = () => top.replaceChildren(topbar(active));
  window.scrollTo(0, 0);
  setTop();
  if (hash.startsWith('#/people')) { await pagePeople(view); }
  else if (hash.startsWith('#/sections')) { await pageFormSections(view); }
  else if (hash.startsWith('#/submissions')) { await pageSubmissions(view); }
  else if ((m = /^#\/paper\/(\d+)(?:\/(edit|audit|rev\/(\d+)))?$/.exec(hash))) {
    const sub = m[2] && m[2].startsWith('rev') ? null : m[2];
    await pagePaper(view, +m[1], sub, m[3]);
  } else { await pageNew(view); }
  setTop();
}

async function renderApp() {
  const app = $('#app');
  document.body.classList.remove('authed');
  if (!ME) { app.replaceChildren(loginScreen()); return; }
  if (ME.must_change) { app.replaceChildren(forcedPasswordScreen()); return; }
  try { await loadSchema(); } catch (e) { if (e.status === 401) return; }
  document.body.classList.add('authed');
  app.replaceChildren(h('div', { id: 'topslot' }), h('div', { id: 'view' }));
  await route();
  maybeShowGuide();
}

let rz;
window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (window.__onresize) window.__onresize(); }, 150); });
window.addEventListener('beforeprint', () => { if (window.__onresize) window.__onresize(); });
window.addEventListener('hashchange', () => { if (ME && !ME.must_change) route(); });

(async function boot() {
  try {
    const me = await api('GET', '/api/me');
    ME = me.user;
  } catch (e) { $('#app').replaceChildren(h('p', { class: 'form-err pad' }, 'Could not load the form. Refresh the page.')); return; }
  renderApp();
})();
})();
