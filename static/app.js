/* DARC Standard Compliance Audit Working Paper: front end (no external libraries). */
(() => {
'use strict';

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
    if (s.type !== 'table' && s.type !== 'findings') continue;
    const cols = s.type === 'table' ? s.cols : s.fields;
    const rows = d[s.id];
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
    h('h2', { class: 'sec-h' }, `${s.no}. ${s.title}`),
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
  const builders = { grid: buildGrid, sheet: buildSheet, table: buildTable, findings: buildFindings, conclusion: buildConclusion, signoff: buildSignoff, checklist: buildChecklist };
  SCHEMA.sections.forEach((s) => root.append(builders[s.type](s, ctx)));
  const appx = buildAppendix(ctx);
  root.append(appx);
  root.appx = appx;
  return root;
}

// ---------------------------------------------------------------------------
// page: section rail
// ---------------------------------------------------------------------------
function buildRail(ctx, sheet) {
  const items = SCHEMA.sections.map((s) => {
    const bar = h('span', { class: 'bar' }, h('i'));
    const a = h('a', { href: '#sec-' + s.id, dataset: { target: s.id }, onclick: (e) => { e.preventDefault(); const t = $('#sec-' + s.id); if (t) { t.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); } } },
      h('span', { class: 'no' }, s.no), h('span', { class: 'nm' }, s.short), bar);
    return a;
  });
  const appx = h('a', { href: '#sec-appx', dataset: { target: 'appx' }, onclick: (e) => { e.preventDefault(); $('#sec-appx').scrollIntoView({ block: 'start' }); } }, h('span', { class: 'no' }, 'A'), h('span', { class: 'nm' }, 'Naming standard'));
  const nav = h('nav', { class: 'rail', 'aria-label': 'Sections' }, h('div', { class: 'rail-t' }, 'Sections'), items, appx);
  const update = () => {
    SCHEMA.sections.forEach((s, i) => {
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

function jumpSelect() {
  const sel = h('select', { class: 'inp jump', 'aria-label': 'Jump to section', onchange: (e) => { const t = $('#sec-' + e.target.value); if (t) t.scrollIntoView({ block: 'start' }); e.target.value = ''; } },
    h('option', { value: '' }, 'Jump to section…'),
    SCHEMA.sections.map((s) => h('option', { value: s.id }, `${s.no}. ${s.short}`)), h('option', { value: 'appx' }, 'Appendix'));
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
    h('button', { class: 'menu-i', onclick: () => { menu.hidden = true; passwordModal(false); } }, 'Change password'),
    ME.role === 'admin' ? h('button', { class: 'menu-i', onclick: () => { menu.hidden = true; usersModal(); } }, 'Manage users') : null,
    h('button', { class: 'menu-i', onclick: async () => { menu.hidden = true; verifyModal(); } }, 'Check record integrity'),
    h('button', { class: 'menu-i', onclick: async () => { if (GUARD && GUARD() && !confirm('You have unsaved changes. Sign out anyway?')) return; GUARD = null; await api('POST', '/api/logout'); ME = null; renderApp(); } }, 'Sign out'));
  const btn = h('button', { class: 'who', 'aria-haspopup': 'true', onclick: (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; } }, h('span', { class: 'avatar' }, initials), h('span', { class: 'who-n' }, ME.name));
  document.addEventListener('click', () => { menu.hidden = true; });
  return h('header', { class: 'top' },
    h('div', { class: 'top-in' },
      h('a', { class: 'brand', href: '#/new', onclick: nav() }, h('span', { class: 'mark' }, 'R'), h('span', { class: 'brand-t' }, h('b', null, 'RMS LTD'), h('span', null, 'Audit, Risk & Compliance'))),
      h('nav', { class: 'tabs', 'aria-label': 'Main' },
        h('a', { href: '#/new', class: active === 'new' ? 'on' : '', onclick: nav() }, 'New working paper'),
        h('a', { href: '#/submissions', class: active === 'subs' ? 'on' : '', onclick: nav() }, 'Submissions', COUNT != null ? h('span', { class: 'count' }, COUNT) : null)),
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
      h('p', { class: 'fine' }, 'Confidential. Every change you make is recorded against your name.')));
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

async function usersModal() {
  const body = h('div', { class: 'modal-body users' });
  const m = overlay([h('h3', null, 'Manage users'), body, h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: () => m.close() }, 'Close'))]);
  const note = h('div', { class: 'tempnote', hidden: true });
  const load = async () => {
    const r = await api('GET', '/api/users');
    const nu = h('input', { class: 'inp', placeholder: 'username', 'aria-label': 'Username' });
    const nn = h('input', { class: 'inp', placeholder: 'Full name', 'aria-label': 'Full name' });
    const nd = h('input', { class: 'inp', placeholder: 'Designation', 'aria-label': 'Designation' });
    const ns = h('select', { class: 'inp sel', 'aria-label': 'Signs as' }, h('option', { value: '' }, 'Signs as: none'), r.slots.map((s) => h('option', { value: s.k }, 'Signs as: ' + s.label)));
    const nr = h('select', { class: 'inp sel', 'aria-label': 'Role' }, h('option', { value: 'user' }, 'Auditor'), h('option', { value: 'admin' }, 'Administrator'));
    const show = (u, pw) => { note.hidden = false; note.replaceChildren(h('b', null, `Temporary password for ${u}: `), h('code', null, pw), h('span', { class: 'muted' }, '  Share it privately. It is shown only once and must be changed at first sign-in.')); };
    body.replaceChildren(note,
      h('table', { class: 'reg compact' }, h('thead', null, h('tr', null, ['User', 'Role', 'Signs as', 'Status', ''].map((t) => h('th', null, t)))),
        h('tbody', null, r.users.map((u) => h('tr', null,
          h('td', { class: 'cell pad' }, h('b', null, u.display_name), h('div', { class: 'muted' }, u.username)),
          h('td', { class: 'cell pad' }, u.role === 'admin' ? 'Administrator' : 'Auditor'),
          h('td', { class: 'cell pad' }, (r.slots.find((s) => s.k === u.sign_slot) || {}).label || 'No'),
          h('td', { class: 'cell pad' }, u.active ? (u.must_change ? 'Awaiting first sign-in' : 'Active') : 'Deactivated'),
          h('td', { class: 'cell pad right' },
            h('button', { class: 'btn ghost sm', onclick: async () => { const x = await api('POST', `/api/users/${u.id}/reset`); show(u.username, x.temp_password); load(); } }, 'Reset password'),
            h('button', { class: 'btn ghost sm', onclick: async () => { try { await api('POST', `/api/users/${u.id}/active`, { active: !u.active }); load(); } catch (e) { toast(e.message, 'bad'); } } }, u.active ? 'Deactivate' : 'Reactivate')))))),
      h('h4', null, 'Add a user'),
      h('div', { class: 'adduser' }, nu, nn, nd, ns, nr,
        h('button', { class: 'btn primary', onclick: async () => { try { const x = await api('POST', '/api/users', { username: nu.value, name: nn.value, designation: nd.value, slot: ns.value, role: nr.value }); show(x.username, x.temp_password); load(); } catch (e) { toast(e.message, 'bad'); } } }, 'Add user')));
  };
  load().catch((e) => toast(e.message, 'bad'));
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
  let list = [];
  try { list = (await api('GET', '/api/papers')).papers; COUNT = list.length; setCount(); } catch (e) { if (e.status === 401) return; }
  const draft = readDraft();
  const data = draft ? complete(draft.data) : blankData();
  const snapshot = () => JSON.stringify(data);
  const start = snapshot();
  let timer = null;
  const ctx = { mode: 'new', ro: false, data, touch: () => { rail.update(); sheet.appx.refresh(); wpCheck(); clearTimeout(timer); timer = setTimeout(save, 500); } };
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
        h('button', { class: 'btn', onclick: () => previousDrawer(list) }, 'Review previous submissions')]
      : h('div', { class: 'muted' }, 'No submissions yet. Yours will be the first.'));

  const submitBtn = h('button', { class: 'btn primary', onclick: submit }, 'Submit working paper');
  const bar = h('div', { class: 'actionbar' }, h('div', { class: 'ab-l' }, stamp, draft ? h('button', { class: 'link-btn', onclick: discard }, 'Discard draft') : null),
    h('div', { class: 'ab-r' }, h('button', { class: 'btn ghost', onclick: discard }, 'Clear form'), submitBtn));

  async function discard() {
    const dirty = snapshot() !== JSON.stringify(blankData());
    if (dirty && !(await confirmDialog({ title: 'Clear the whole form?', message: 'Everything you have typed on this device will be removed. Submitted papers are not affected.', confirmText: 'Clear form', danger: true }))) return;
    localStorage.removeItem(draftKey()); pageNew(view);
  }

  async function submit() {
    $$('.invalid', sheet).forEach((e) => e.classList.remove('invalid'));
    const miss = [];
    const need = [['wp_ref', 'WP reference'], ['entity', 'Entity / auditee'], ['engagement_title', 'Engagement title']];
    need.forEach(([k, l]) => { if (!(data.s1[k] || '').trim()) miss.push([k, l]); });
    if (!data._meta.form_date) miss.push(['form_date', 'Form date']);
    if (miss.length) {
      miss.forEach(([k]) => { const el = k === 'form_date' ? $('.date-big', sheet) : $(`[data-field="${k}"]`, sheet); if (el) el.classList.add('invalid'); });
      const first = miss[0][0] === 'form_date' ? $('.date-big', sheet) : $(`[data-field="${miss[0][0]}"]`, sheet);
      first.scrollIntoView({ block: 'center' }); first.focus();
      toast(`Fill in ${miss.map((m) => m[1]).join(', ')} first.`, 'bad');
      return;
    }
    const clean = tidy(data);
    const blanks = [];
    SCHEMA.sections.forEach((s) => { const st = sectionStats(s, clean); if (s.type !== 'signoff' && st.total - st.filled > 0 && st.filled > -1) blanks.push([s, st.total - st.filled]); });
    const nBlank = blanks.reduce((a, [, n]) => a + n, 0);
    if (nBlank) {
      const ok = await confirmDialog({
        title: 'Some fields are still blank',
        message: h('div', null, h('p', null, 'The paper asks you to complete all relevant fields and mark the rest N/A. You can submit now and edit later; every edit is kept in the audit trail.'),
          h('ul', { class: 'blanklist' }, blanks.map(([s, n]) => h('li', null, h('span', null, `${s.no}. ${s.short}`), h('b', null, `${n} blank`))))),
        confirmText: 'Submit anyway', cancelText: 'Keep filling in',
      });
      if (!ok) return;
    }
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
    prevBar, h('div', { class: 'jumpwrap' }, jumpSelect()), sheet, bar));
  view.replaceChildren(layout);
  sizeAll(sheet); wpCheck();
  if (!draft) save();
  window.__onresize = () => sizeAll(sheet);
}

function previousDrawer(list) {
  const q = h('input', { class: 'inp', type: 'search', placeholder: 'Search by WP reference, title, entity or person', 'aria-label': 'Search submissions' });
  const holder = h('div', { class: 'drawer-list' });
  const draw = () => {
    const t = q.value.trim().toLowerCase();
    const rows = list.filter((p) => !t || [p.wp_ref, p.title, p.entity, p.created_by, p.form_date].join(' ').toLowerCase().includes(t)).slice(0, 60);
    holder.replaceChildren(...(rows.length ? rows.map((p) => h('a', { class: 'drow', href: '#/paper/' + p.id, onclick: () => d.close() },
      h('div', { class: 'drow-t' }, h('b', null, p.wp_ref || 'No reference'), h('span', { class: 'muted' }, ` #${p.id}`)),
      h('div', { class: 'drow-s' }, p.title || p.entity || 'Untitled'),
      h('div', { class: 'drow-m muted' }, `Form date ${fmtDate(p.form_date)}  ·  submitted ${fmtDay(p.created_at)} by ${p.created_by}  ·  rev ${p.rev_no}`),
      sigDots(p))) : [h('p', { class: 'muted pad' }, 'Nothing matches that search.')]));
  };
  q.addEventListener('input', draw);
  const d = overlay([
    h('div', { class: 'drawer-h' }, h('h3', null, 'Previous submissions'), h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => d.close() }, '×')),
    h('p', { class: 'muted pad' }, 'Open one to read it. Your unfinished draft stays saved on this device.'),
    h('div', { class: 'pad' }, q), holder,
    h('div', { class: 'drawer-f' }, h('a', { class: 'btn', href: '#/submissions', onclick: () => d.close() }, 'Open the full list'))], { side: true });
  draw();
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
// page: one submission (view / edit / audit)
// ---------------------------------------------------------------------------
async function pagePaper(view, pid, sub, revParam) {
  view.replaceChildren(h('div', { class: 'loading' }, 'Loading…'));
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
    h('div', { class: 'tabs2', role: 'tablist' },
      h('a', { class: !sub || editing ? 'on' : '', href: `#/paper/${pid}`, onclick: nav() }, 'Working paper'),
      h('a', { class: sub === 'audit' ? 'on' : '', href: `#/paper/${pid}/audit`, onclick: nav() }, 'Audit trail')));

  if (sub === 'audit') {
    GUARD = null;
    const holder = h('div', { class: 'loading' }, 'Loading…');
    view.replaceChildren(h('main', { class: 'page-narrow' }, head, holder));
    try {
      const a = await api('GET', `/api/papers/${pid}/audit`);
      holder.replaceWith(auditView(a.entries, p));
    } catch (e) { holder.textContent = e.message; }
    return;
  }

  const ctx = { mode: editing ? 'edit' : 'view', ro: !editing, data, paper: p, rev: p.rev_no, isLatest, sigs: p.signatures, contentHash: p.content_hash, touch: () => { if (!ctx.ro) { rail.update(); sheet.appx.refresh(); updateSave(); } } };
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
    h('div', { class: 'jumpwrap' }, jumpSelect()), sheet,
    h('p', { class: 'printmeta' }, `Printed ${fmtStamp(new Date().toISOString())} by ${ME.name}. Submission #${pid}, revision ${p.rev_no}, fingerprint ${p.content_hash.slice(0, 12)}.`), bar));
  view.replaceChildren(layout);
  sizeAll(sheet);
  window.__onresize = () => sizeAll(sheet);
}

function dupe(data) {
  // Copy for "start a new form from this": fresh row ids, today's date, results kept, sign-offs not carried.
  const d = clone(data);
  d._meta.form_date = todayStr();
  d.s11.review_status = '';
  SCHEMA.sections.forEach((s) => { if (s.type === 'table' || s.type === 'findings') d[s.id].forEach((r) => { r._id = uid(); }); });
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
  const active = /^#\/submissions|^#\/paper/.test(hash) ? 'subs' : 'new';
  const setTop = () => top.replaceChildren(topbar(active));
  window.scrollTo(0, 0);
  setTop();
  if (hash.startsWith('#/submissions')) { await pageSubmissions(view); }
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
  document.body.classList.add('authed');
  app.replaceChildren(h('div', { id: 'topslot' }), h('div', { id: 'view' }));
  await route();
}

let rz;
window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (window.__onresize) window.__onresize(); }, 150); });
window.addEventListener('beforeprint', () => { if (window.__onresize) window.__onresize(); });
window.addEventListener('hashchange', () => { if (ME && !ME.must_change) route(); });

(async function boot() {
  try {
    const [s, me] = await Promise.all([fetch('/api/schema').then((r) => r.json()), api('GET', '/api/me')]);
    SCHEMA = s; ME = me.user;
  } catch (e) { $('#app').replaceChildren(h('p', { class: 'form-err pad' }, 'Could not load the form. Refresh the page.')); return; }
  renderApp();
})();
})();
