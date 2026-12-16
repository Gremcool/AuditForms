/* Paper-type editor: reword, remove, reorder and add the sections of a form. Loaded after app.js. */
(() => {
'use strict';
const D = window.DARC;
if (!D) return;
const { h, $, $$, api, toast, confirmDialog, uid } = D;

const TYPE_LABEL = {
  grid: 'Document details', sheet: 'Details (line and answer)', table: 'Table', findings: 'Write-up (can repeat)',
  conclusion: 'Questions with answer choices', checklist: 'Checklist', signoff: 'Sign-off', extra: 'Free pages',
};
const LOCKED_FIELDS = ['entity', 'engagement_title', 'wp_ref'];
const clone = (o) => JSON.parse(JSON.stringify(o));
const nid = () => 'n' + uid().slice(0, 9);
const csv = (a) => (a || []).join(', ');
const unCsv = (s) => [...new Set(String(s || '').split(',').map((x) => x.trim()).filter(Boolean))];
const NEW = {
  table: () => ({ id: nid(), no: '', title: 'NEW TABLE', short: 'New table', type: 'table', seed: 3, prefix: '',
    cols: [1, 2, 3].map((i) => ({ k: 'c' + i, label: 'Column ' + i, ph: '', area: true })) }),
  sheet: () => ({ id: nid(), no: '', title: 'NEW DETAILS SECTION', short: 'New details', type: 'sheet', head: ['Item', 'Response'],
    fields: [1, 2, 3].map((i) => ({ k: 'f' + i, label: 'Line ' + i, ph: '' })) }),
  conclusion: () => ({ id: nid(), no: '', title: 'NEW QUESTIONS', short: 'New questions', type: 'conclusion', head: ['Question', 'Answer'],
    items: [1, 2, 3].map((i) => ({ k: 'q' + i, label: 'Question ' + i, ph: 'Explain', options: ['Yes', 'No', 'N/A'] })) }),
  checklist: () => ({ id: nid(), no: '', title: 'NEW CHECKLIST', short: 'New checklist', type: 'checklist', head: ['Item', 'Yes / No / N/A', 'Note'],
    options: ['Yes', 'No', 'N/A'], items: [1, 2, 3].map((i) => ({ k: 'c' + i, label: 'Item ' + i })) }),
};

D.pageTemplateEdit = async function pageTemplateEdit(view, tid) {
  D.setGuard(null);
  if (!D.me() || D.me().role !== 'admin') { location.hash = '#/new'; return; }
  view.replaceChildren(h('div', { class: 'loading' }, 'Loading…'));
  let g;
  try { g = await api('GET', `/api/templates/${encodeURIComponent(tid)}/definition`); } catch (e) {
    if (e.status === 401) return;
    view.replaceChildren(h('main', { class: 'page-narrow' }, h('div', { class: 'empty' }, h('p', null, e.message), h('a', { class: 'btn', href: '#/templates' }, 'Back to paper types')))); return;
  }
  const st = { name: g.name, description: g.description, def: clone(g.definition) };
  const base = JSON.stringify(st);
  const open = new Set();
  const dirty = () => JSON.stringify(st) !== base;
  const status = h('span', { class: 'muted' });
  const saveBtn = h('button', { class: 'btn primary', type: 'button', disabled: true, onclick: () => save() }, 'Save changes');
  const discardBtn = h('button', { class: 'btn', type: 'button', disabled: true, onclick: () => discard() }, 'Discard changes');
  function touch() {
    const d = dirty();
    saveBtn.disabled = !d; discardBtn.disabled = !d;
    status.textContent = d ? 'You have changes that are not saved yet.' : 'No changes yet.';
    status.classList.toggle('warn', d);
  }
  D.setGuard(dirty);
  window.onbeforeunload = (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } };

  // ----- small building blocks
  const txt = (obj, key, o = {}) => {
    const el = h(o.area ? 'textarea' : 'input', { class: 'inp box ' + (o.cls || ''), placeholder: o.ph || '', 'aria-label': o.label || key, rows: o.area ? 2 : null, maxlength: o.max || null });
    el.value = obj[key] || '';
    el.addEventListener('input', () => { obj[key] = el.value; if (o.after) o.after(); touch(); });
    return el;
  };
  const fld = (label, el, hint) => h('label', { class: 'fld' }, h('span', null, label), el, hint ? h('small', { class: 'muted' }, hint) : null);
  const mv = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; };
  const mini = (label, onclick, o = {}) => h('button', { class: 'mini' + (o.danger ? ' danger' : ''), type: 'button', title: o.title || label, 'aria-label': o.title || label, disabled: !!o.disabled, onclick }, label);

  // ----- editors for each kind of section
  function listEditor(s, key, rowFn, addLabel, mkNew, o = {}) {
    const box = h('div', { class: 'blist' });
    const draw = () => {
      const arr = s[key];
      box.replaceChildren(...arr.map((it, i) => h('div', { class: 'brow' },
        h('div', { class: 'brow-main' }, rowFn(it, i, draw)),
        h('div', { class: 'brow-ctl' },
          mini('↑', () => { mv(arr, i, -1); draw(); touch(); }, { disabled: i === 0, title: 'Move up' }),
          mini('↓', () => { mv(arr, i, 1); draw(); touch(); }, { disabled: i === arr.length - 1, title: 'Move down' }),
          mini('×', () => { arr.splice(i, 1); draw(); touch(); }, { danger: true, disabled: arr.length <= 1 || (o.locked && o.locked(it)), title: 'Remove' }))),
      ), h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { arr.push(mkNew(arr.length)); draw(); touch(); } }, addLabel));
    };
    draw();
    return box;
  }

  function colKind(c) { return c.options && c.options.length ? 'dropdown' : (c.type === 'date' ? 'date' : (c.type === 'number' ? 'number' : 'text')); }
  function setColKind(c, kind) {
    delete c.type; delete c.tone;
    if (kind === 'dropdown') { c.options = c.options && c.options.length ? c.options : ['Yes', 'No']; c.area = false; }
    else { delete c.options; if (kind === 'date' || kind === 'number') { c.type = kind; c.area = false; } else c.area = true; }
  }
  function tableEditor(s) {
    const cols = listEditor(s, 'cols', (c, i, redraw) => {
      if (c.k === 'ref') return [h('b', { class: 'tag' }, 'Numbered column'), txt(c, 'label', { label: 'Column heading', ph: 'Heading' })];
      const kind = h('select', { class: 'inp box sel sm', 'aria-label': 'Type of answer', onchange: (e) => { setColKind(c, e.target.value); redraw(); touch(); } },
        [['text', 'Text'], ['dropdown', 'Choose from a list'], ['date', 'Date'], ['number', 'Number / amount']].map(([v, l]) => h('option', { value: v, selected: colKind(c) === v }, l)));
      const opts = colKind(c) === 'dropdown' ? h('input', { class: 'inp box', value: csv(c.options), placeholder: 'Choices, separated by commas', 'aria-label': 'Choices', oninput: (e) => { c.options = unCsv(e.target.value); touch(); } }) : null;
      return [txt(c, 'label', { label: 'Column heading', ph: 'Heading' }), kind, opts];
    }, '+ Add a column', () => ({ k: 'c' + nid().slice(1), label: 'New column', ph: '', area: true }));
    const seed = h('input', { class: 'inp box short', type: 'number', min: 1, max: 20, value: s.seed || 3, 'aria-label': 'Starting rows', oninput: (e) => { s.seed = Math.max(1, Math.min(20, +e.target.value || 1)); touch(); } });
    const hasRef = s.cols.some((c) => c.k === 'ref');
    return [cols, h('div', { class: 'add-grid' },
      fld('Rows when a paper is started', seed, 'People can always add or remove rows.'),
      hasRef ? fld('Row labels start with', txt(s, 'prefix', { label: 'Row label prefix', ph: 'e.g. CR-', max: 8, cls: 'short' }), 'The numbered column labels each row automatically, e.g. CR-01, CR-02.') : null)];
  }

  const heads = (s, labels) => h('div', { class: 'add-grid' }, labels.map((l, i) => fld(l, (() => { const el = h('input', { class: 'inp box', value: (s.head || [])[i] || '', 'aria-label': l, oninput: (e) => { s.head = s.head || []; s.head[i] = e.target.value; touch(); } }); return el; })())));

  function sheetEditor(s) {
    return [heads(s, ['Left column heading', 'Right column heading']),
      listEditor(s, 'fields', (f) => [txt(f, 'label', { label: 'Line', ph: 'Line label' }), txt(f, 'ph', { label: 'Hint', ph: 'Hint shown inside the box (optional)' })], '+ Add a line', (n) => ({ k: 'f' + nid().slice(1), label: 'New line', ph: '' }))];
  }

  function gridEditor(s) {
    return listEditor(s, 'fields', (f, i, redraw) => {
      const locked = LOCKED_FIELDS.includes(f.k);
      const kindOf = f.type === 'checks' ? 'checks' : (f.type === 'daterange' ? 'daterange' : 'text');
      const kind = h('select', { class: 'inp box sel sm', 'aria-label': 'Type of answer', disabled: locked, onchange: (e) => {
        const v = e.target.value; delete f.type; delete f.options;
        if (v === 'checks') { f.type = 'checks'; f.options = ['Option 1', 'Option 2']; } else if (v === 'daterange') f.type = 'daterange';
        redraw(); touch();
      } }, [['text', 'Text'], ['daterange', 'Date range'], ['checks', 'Tick boxes']].map(([v, l]) => h('option', { value: v, selected: kindOf === v }, l)));
      const opts = kindOf === 'checks' ? h('input', { class: 'inp box', value: csv(f.options), placeholder: 'Tick-box options, separated by commas', 'aria-label': 'Options', oninput: (e) => { f.options = unCsv(e.target.value); touch(); } }) : null;
      return [txt(f, 'label', { label: 'Field name', ph: 'Field name' }), kind, opts, locked ? h('small', { class: 'muted' }, 'Required: every paper is identified by this field.') : null];
    }, '+ Add a field', () => ({ k: 'f' + nid().slice(1), label: 'New field', ph: '' }), { locked: (f) => LOCKED_FIELDS.includes(f.k) });
  }

  function conclusionEditor(s) {
    const choices = h('input', { class: 'inp box', value: csv((s.items[0] || {}).options), placeholder: 'e.g. Yes, No, N/A', 'aria-label': 'Answer choices', oninput: (e) => { const o = unCsv(e.target.value); s.items.forEach((it) => { it.options = o; }); touch(); } });
    return [heads(s, ['Left column heading', 'Right column heading']), fld('Answer choices (separated by commas)', choices),
      listEditor(s, 'items', (it) => [txt(it, 'label', { label: 'Question', ph: 'Question', area: true }), txt(it, 'ph', { label: 'Hint', ph: 'Hint shown in the answer box (optional)' })], '+ Add a question', () => ({ k: 'q' + nid().slice(1), label: 'New question', ph: '', options: (s.items[0] || {}).options || ['Yes', 'No', 'N/A'] }))];
  }

  function checklistEditor(s) {
    const choices = h('input', { class: 'inp box', value: csv(s.options), placeholder: 'e.g. Yes, No, N/A', 'aria-label': 'Answer choices', oninput: (e) => { s.options = unCsv(e.target.value); touch(); } });
    return [heads(s, ['Heading of the first column', 'Heading of the answer column', 'Heading of the note column']), fld('Answer choices (separated by commas)', choices),
      listEditor(s, 'items', (it) => [txt(it, 'label', { label: 'Item', ph: 'Checklist item', area: true })], '+ Add an item', () => ({ k: 'c' + nid().slice(1), label: 'New item' }))];
  }

  function signoffEditor(s) {
    return h('div', { class: 'add-grid' }, s.slots.map((sl, i) => fld(['First sign-off line', 'Second sign-off line', 'Third sign-off line'][i], txt(sl, 'label', { label: 'Sign-off label', ph: 'e.g. Prepared by' }))));
  }

  function editBody(s, rebuildAll) {
    const parts = [];
    if (s.show_if) {
      const f = ((st.def.sections.find((x) => x.id === s.show_if.path[0]) || {}).fields || []).find((x) => x.k === s.show_if.path[1]);
      parts.push(h('div', { class: 'cond' }, h('span', null, `Shown only when “${f ? f.label : s.show_if.path[1]}” includes ${s.show_if.any.map((x) => '“' + x + '”').join(' or ')}.`),
        h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { delete s.show_if; rebuildAll(); touch(); } }, 'Always show')));
    }
    parts.push(h('div', { class: 'add-grid' }, fld('Name in the progress panel', txt(s, 'short', { label: 'Short name', max: 60, ph: 'Short name' }), 'The short name people see on the left while filling in.'), fld('Instruction above the section (optional)', txt(s, 'note', { label: 'Instruction', area: true, ph: 'Shown in italics above the section' }))));
    const body = { table: tableEditor, sheet: sheetEditor, findings: sheetEditor, grid: gridEditor, conclusion: conclusionEditor, checklist: checklistEditor, signoff: signoffEditor }[s.type];
    if (body) parts.push(body(s));
    if (s.type !== 'signoff') parts.push(fld('Note below the section (optional)', txt(s, 'foot', { label: 'Footnote', area: true, ph: 'Shown in italics below the section' })));
    return parts;
  }

  // ----- the list of sections
  const secBox = h('div', { class: 'bsections' });
  function drawSections() {
    const secs = st.def.sections;
    secBox.replaceChildren(...secs.map((s, i) => {
      const pinned = s.id === 's1';
      const keep = pinned || s.type === 'signoff';
      const isOpen = open.has(s.id);
      const card = h('section', { class: 'bsec' + (isOpen ? ' open' : '') });
      const head = h('div', { class: 'bsec-h' },
        h('input', { class: 'inp box bt-no', value: s.no || '', placeholder: 'No.', maxlength: 8, 'aria-label': 'Section number', oninput: (e) => { s.no = e.target.value; touch(); } }),
        h('input', { class: 'inp box bt-title', value: s.title, placeholder: 'Section title', 'aria-label': 'Section title', oninput: (e) => { s.title = e.target.value; touch(); } }),
        h('span', { class: 'tag' }, TYPE_LABEL[s.type] || s.type),
        h('div', { class: 'brow-ctl' },
          mini('↑', () => { if (i > 1) { mv(secs, i, -1); drawSections(); touch(); } }, { disabled: pinned || i <= 1, title: 'Move up' }),
          mini('↓', () => { if (!pinned) { mv(secs, i, 1); drawSections(); touch(); } }, { disabled: pinned || i === secs.length - 1, title: 'Move down' }),
          h('button', { class: 'btn sm', type: 'button', 'aria-expanded': String(isOpen), onclick: () => { isOpen ? open.delete(s.id) : open.add(s.id); drawSections(); } }, isOpen ? 'Close' : 'Edit details'),
          keep ? h('span', { class: 'lock', title: pinned ? 'This section holds the WP reference, entity and title of every paper, so it stays.' : 'Signatures depend on this section, so it stays.' }, 'Required')
            : h('button', { class: 'btn sm danger-ghost', type: 'button', onclick: async () => {
              if (!(await confirmDialog({ title: `Remove “${s.short || s.title}”?`, message: 'New papers will not include this section. Papers that are already submitted keep it, exactly as they were filled in. You can add it back later.', confirmText: 'Remove section', danger: true }))) return;
              secs.splice(i, 1); open.delete(s.id); drawSections(); touch();
            } }, 'Remove')));
      card.append(head);
      if (isOpen) card.append(h('div', { class: 'bsec-body' }, editBody(s, drawSections)));
      return card;
    }));
    drawRestore();
  }

  // ----- add / add back
  const addBox = h('div', { class: 'baddbox' });
  const restoreBox = h('div');
  function addSection(type) {
    const s = NEW[type](); const nums = st.def.sections.map((x) => parseInt(x.no, 10)).filter((n) => !isNaN(n));
    s.no = nums.length ? String(Math.max(...nums) + 1) : '';
    const at = st.def.sections.findIndex((x) => x.type === 'signoff');
    st.def.sections.splice(at < 0 ? st.def.sections.length : at, 0, s);
    open.add(s.id); drawSections(); touch();
    setTimeout(() => { const f = $$('.bsec.open', secBox).find((x) => x.querySelector('.bt-title') && x.querySelector('.bt-title').value === s.title); if (f) { f.scrollIntoView({ block: 'center' }); f.querySelector('.bt-title').select(); } }, 50);
  }
  addBox.append(h('div', { class: 'bhead' }, h('b', null, 'Add a section'), h('span', { class: 'muted' }, 'Pick the layout. You can change every word afterwards.')),
    h('div', { class: 'bchoices' }, [
      ['table', 'Table', 'Rows of answers in columns, such as tests or evidence. People can add rows.'],
      ['sheet', 'Details', 'A list of lines, each with one answer box.'],
      ['conclusion', 'Questions with answer choices', 'Questions answered with Yes / No / N/A and an explanation.'],
      ['checklist', 'Checklist', 'A list of items to tick Yes / No / N/A.'],
    ].map(([t, n, d]) => h('button', { class: 'bchoice', type: 'button', onclick: () => addSection(t) }, h('b', null, n), h('span', null, d)))));
  function drawRestore() {
    if (!g.original) { restoreBox.replaceChildren(); return; }
    const have = new Set(st.def.sections.map((x) => x.id));
    const gone = g.original.sections.filter((x) => !have.has(x.id) && x.type !== 'extra' || (x.type === 'extra' && !st.def.sections.some((y) => y.type === 'extra')));
    if (!gone.length) { restoreBox.replaceChildren(); return; }
    const sel = h('select', { class: 'inp box sel', 'aria-label': 'Add back a section' }, h('option', { value: '' }, 'Choose a section to add back…'), gone.map((x) => h('option', { value: x.id }, (x.no ? x.no + '. ' : '') + x.short)));
    restoreBox.replaceChildren(h('div', { class: 'baddbox' }, h('div', { class: 'bhead' }, h('b', null, 'Add back a removed section'), h('span', { class: 'muted' }, 'These sections are part of the original form.')),
      h('div', { class: 'add-actions' }, sel, h('button', { class: 'btn', type: 'button', onclick: () => {
        const o = g.original.sections.find((x) => x.id === sel.value); if (!o) return;
        const oi = g.original.sections.indexOf(o); let at = st.def.sections.length;
        for (let k = oi - 1; k >= 0; k--) { const j = st.def.sections.findIndex((x) => x.id === g.original.sections[k].id); if (j >= 0) { at = j + 1; break; } }
        st.def.sections.splice(at, 0, clone(o)); drawSections(); touch(); toast('Section added back', 'ok');
      } }, 'Add back'))));
  }

  // ----- save / discard / reset
  async function save() {
    if ((st.name || '').trim().length < 3) { toast('Give the paper type a name first.', 'bad'); return; }
    const note = h('textarea', { class: 'inp box', rows: 2, placeholder: 'Optional, for example: removed the sampling section', 'aria-label': 'What did you change?' });
    const ok = await confirmDialog({ title: 'Save these changes?', confirmText: 'Save changes', cancelText: 'Keep editing',
      message: h('div', null, h('p', null, 'New papers will use the updated form. Papers that are already submitted keep the wording they were filled in with, so nothing in them changes.'), h('label', { class: 'fld' }, h('span', null, 'What did you change? (optional)'), note)) });
    if (!ok) return;
    saveBtn.disabled = true;
    try {
      const r = await api('PUT', `/api/templates/${encodeURIComponent(tid)}/definition`, { definition: st.def, name: st.name, description: st.description, note: note.value, base_version: g.version });
      toast(r.changed ? `Saved as version ${r.version}. New papers will use it.` : 'Nothing had changed.', r.changed ? 'ok' : '');
      D.setGuard(null); window.onbeforeunload = null; D.rebuild();
    } catch (e) { toast(e.message, 'bad'); touch(); if (e.status === 409) { D.setGuard(null); window.onbeforeunload = null; setTimeout(() => D.rebuild(), 1500); } }
  }
  async function discard() {
    if (!(await confirmDialog({ title: 'Discard your changes?', message: 'The form goes back to the last saved version.', confirmText: 'Discard changes', danger: true }))) return;
    D.setGuard(null); window.onbeforeunload = null; D.rebuild();
  }
  async function reset() {
    if (!(await confirmDialog({ title: 'Go back to the original wording?', message: 'This puts back every section and every word exactly as the form was supplied. It is saved as a new version; earlier versions are kept and papers already submitted are not changed.', confirmText: 'Go back to the original', danger: true }))) return;
    try { await api('POST', `/api/templates/${encodeURIComponent(tid)}/reset`, {}); toast('Original wording restored', 'ok'); D.setGuard(null); window.onbeforeunload = null; D.rebuild(); } catch (e) { toast(e.message, 'bad'); }
  }

  // ----- page
  const hd = st.def.header;
  const last = g.versions[0];
  view.replaceChildren(h('main', { class: 'page-narrow builder' },
    h('a', { class: 'crumb', href: '#/templates', onclick: (e) => { if (dirty() && !confirm('You have unsaved changes. Leave without saving?')) e.preventDefault(); } }, '‹ Paper types'),
    h('div', { class: 'pagehead tight' }, h('div', null, h('h1', { class: 'ph1' }, 'Edit: ', g.name),
      h('p', { class: 'muted' }, g.version > 1 ? `Version ${g.version}, saved by ${last.created_by} on ${D.fmtStamp(last.created_at)}.` : 'This is the original version.'))),
    h('div', { class: 'how-box' }, h('b', null, 'How this works'), h('ol', null,
      h('li', null, 'Change any wording, remove what you do not need, move sections up or down, or add new ones.'),
      h('li', null, 'Nothing changes until you press ', h('b', null, 'Save changes'), ' at the bottom.'),
      h('li', null, 'New papers use the updated form. Papers already submitted keep their original wording.'))),
    h('section', { class: 'people-card' }, h('h2', null, 'Name and heading'),
      h('div', { class: 'add-grid' }, fld('Name of this paper type', txt(st, 'name', { label: 'Name', max: 80, ph: 'Name' }), 'Shown on the “New working paper” screen.'), fld('Short description', txt(st, 'description', { label: 'Description', max: 300, ph: 'One line' }))),
      h('div', { class: 'add-grid', style: 'margin-top:12px' }, fld('Heading at the top of the paper', txt(hd, 'title', { label: 'Heading', max: 160, ph: 'Title' })), fld('Line under the heading', txt(hd, 'subtitle', { label: 'Subtitle', max: 160, ph: 'Subtitle' })),
        fld('Organisation line (top right)', txt(hd, 'orgline', { label: 'Organisation line', max: 120, ph: 'Organisation' })), fld('Footer line', txt(hd, 'footer', { label: 'Footer', max: 200, ph: 'Footer' }))),
      h('div', { style: 'margin-top:12px' }, fld('Purpose text (shown in italics at the top)', txt(hd, 'purpose', { label: 'Purpose', area: true, max: 900, ph: 'Purpose' })))),
    h('h2', { class: 'sub-h' }, 'Sections'),
    h('p', { class: 'muted small' }, 'Use ↑ ↓ to reorder, “Edit details” to reword columns and lines, and “Remove” for anything you do not need.'),
    secBox, restoreBox, addBox,
    h('details', { class: 'history' }, h('summary', null, g.builtin ? `Versions and original wording (${g.versions.length})` : `Versions (${g.versions.length})`),
      h('div', { class: 'hist-body' }, h('table', { class: 'list people' }, h('thead', null, h('tr', null, ['Version', 'Saved by', 'When', 'Note'].map((x) => h('th', null, x)))),
        h('tbody', null, g.versions.map((v) => h('tr', null, h('td', null, h('b', null, v.version)), h('td', null, v.created_by), h('td', null, D.fmtStamp(v.created_at)), h('td', null, v.note || '')))))),
      g.builtin ? h('p', null, h('button', { class: 'btn ghost sm danger-text', type: 'button', onclick: reset }, 'Go back to the original wording')) : null),
    h('div', { class: 'actionbar' }, h('div', { class: 'ab-l' }, status), h('div', { class: 'ab-r' }, discardBtn, saveBtn))));
  drawSections(); touch();
};
})();
