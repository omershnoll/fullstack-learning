/* Content editor for admins: the course structure (chapters, lessons, order) at #/edit, and everything inside a lesson
   at #/edit/<id>. The server allows these writes only to an approved admin (row level security), and keeps the
   previous version of every lesson and of the structure (content_history), so any save can be undone from here. */
'use strict';

const clone = o => JSON.parse(JSON.stringify(o));
const ED = { dirty: false, hash: null, skip: false };
function edDirty(on = true) {
  ED.dirty = on;
  const b = $('#edSave'); if (b) b.disabled = !on;
  const s = $('#edState'); if (s) s.textContent = on ? 'יש שינויים שלא נשמרו' : 'הכל שמור';
}
// leaving the editor with unsaved changes asks first (app.js router calls this before every page change)
function editorGuard() {
  if (ED.skip) { ED.skip = false; return false; }
  if (!ED.dirty || location.hash === ED.hash) return true;
  if (confirm('יש שינויים שלא נשמרו. לצאת בלי לשמור?')) { ED.dirty = false; return true; }
  ED.skip = true; location.hash = ED.hash; return false;
}
window.addEventListener('beforeunload', e => { if (ED.dirty) { e.preventDefault(); e.returnValue = ''; } });

// ---------- tiny DOM builder ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  kids.flat().forEach(c => c != null && c !== false && el.append(c.nodeType ? c : document.createTextNode(c)));
  return el;
}

// one field bound to obj[key]. t: text | area | md | lines | csv | int | idx | bool | sel
function field(obj, d) {
  const { k, label, t = 'text', help, rows, opts, ltr } = d;
  const set = v => { obj[k] = v; edDirty(); };
  let input;
  if (t === 'text' || t === 'csv') input = h('input', { type: 'text', value: t === 'csv' ? (obj[k] || []).join(', ') : obj[k] ?? '', dir: ltr ? 'ltr' : 'auto',
    oninput: e => set(t === 'csv' ? e.target.value.split(',').map(s => s.trim()).filter(Boolean) : e.target.value) });
  else if (t === 'int') input = h('input', { type: 'number', min: 0, value: obj[k] ?? '', style: 'width:110px', oninput: e => set(e.target.value === '' ? null : +e.target.value) });
  else if (t === 'idx') input = h('input', { type: 'number', min: 1, value: obj[k] == null ? '' : obj[k] + 1, style: 'width:90px', oninput: e => set(e.target.value === '' ? null : +e.target.value - 1) });
  else if (t === 'bool') input = h('select', { onchange: e => set(e.target.value === 'true') },
    h('option', { value: 'true', selected: obj[k] === true }, 'נכון'), h('option', { value: 'false', selected: obj[k] !== true }, 'לא נכון'));
  else if (t === 'sel') input = h('select', { onchange: e => set(e.target.value) }, opts.map(o => h('option', { value: o, selected: obj[k] === o }, o)));
  else if (t === 'lines') input = h('textarea', { rows: rows || 4, dir: 'auto', value: (obj[k] || []).join('\n'),
    oninput: e => set(e.target.value.split('\n').map(s => s.trim()).filter(Boolean)) });
  else input = h('textarea', { rows: rows || (t === 'md' ? 8 : 3), dir: 'auto', class: t === 'md' && (rows || 8) >= 8 ? 'ed-md' : null, value: obj[k] ?? '', oninput: e => set(e.target.value) });
  const wrap = h('label', { class: 'ed-field' }, h('span', { class: 'ed-label' }, label, help ? h('span', { class: 'muted small' }, ' · ' + help) : null), input);
  if (t === 'md') {
    const prev = h('div', { class: 'md ed-preview hidden' });
    const btn = h('button', { type: 'button', class: 'btn sm ghost', onclick: e => {
      e.preventDefault(); const on = prev.classList.toggle('hidden');
      btn.textContent = on ? '👁️ תצוגה מקדימה' : 'הסתרת התצוגה';
      if (!on) { prev.innerHTML = md(input.value); highlight(prev); appleEmoji(prev); }
    } }, '👁️ תצוגה מקדימה');
    wrap.append(h('div', { class: 'row gap-s', style: 'margin-top:6px' }, btn, h('span', { class: 'muted small' }, 'Markdown: ### כותרת · **מודגש** · `קוד` · ``` לבלוק קוד')), prev);
  }
  return wrap;
}
const fields = (obj, defs) => h('div', { class: 'ed-fields' }, defs.map(d => field(obj, d)));

// a list of items: open/close each, reorder, delete, add
function listEditor(arr, { title, label, defs, blank, types }) {
  const box = h('div', { class: 'ed-list' });
  const draw = (openIdx = -1) => {
    box.innerHTML = '';
    arr.forEach((it, i) => {
      const body = h('div', { class: 'ed-item-body' });
      const fill = () => {
        body.innerHTML = '';
        if (types) body.append(h('label', { class: 'ed-field' }, h('span', { class: 'ed-label' }, 'סוג שאלה'),
          h('select', { onchange: e => { const t = e.target.value; arr[i] = { ...types[t].blank(), ...pickCommon(it), type: t }; edDirty(); draw(i); } },
            Object.entries(types).map(([v, d]) => h('option', { value: v, selected: it.type === v }, d.label)))));
        body.append(fields(it, types ? (types[it.type] || types[Object.keys(types)[0]]).defs : defs));
      };
      const move = (e, to) => { e.preventDefault(); if (to < 0 || to >= arr.length) return; [arr[i], arr[to]] = [arr[to], arr[i]]; edDirty(); draw(to); };
      const det = h('details', { class: 'ed-item', open: i === openIdx, ontoggle: e => { if (e.target.open && !body.childNodes.length) fill(); } },
        h('summary', {}, h('span', { class: 'ed-num' }, i + 1), h('span', { class: 'ed-sum' }, label(it) || '(ריק)'),
          h('button', { class: 'btn sm ghost', title: 'למעלה', onclick: e => move(e, i - 1) }, '↑'),
          h('button', { class: 'btn sm ghost', title: 'למטה', onclick: e => move(e, i + 1) }, '↓'),
          h('button', { class: 'btn sm ghost', title: 'מחיקה', onclick: e => { e.preventDefault(); if (confirm('למחוק את הפריט הזה?')) { arr.splice(i, 1); edDirty(); draw(); } } }, '🗑️')),
        body);
      if (i === openIdx) fill();
      box.append(det);
    });
    box.append(h('button', { class: 'btn sm', onclick: e => { e.preventDefault(); arr.push(types ? types[Object.keys(types)[0]].blank() : blank()); edDirty(); draw(arr.length - 1); } }, '+ הוספה'));
    appleEmoji(box);
  };
  draw();
  return h('div', {}, title ? h('p', { class: 'muted small' }, title) : null, box);
}
const pickCommon = it => { const o = {}; ['q', 'prompt', 'explain'].forEach(k => { if (it[k]) o[k] = it[k]; }); if (it.prompt && !it.q) o.q = it.prompt; if (it.q && !it.prompt) o.prompt = it.q; return o; };

// ---------- question types (matching what the quiz engine and practice renderer understand) ----------
const Q = {
  mcq: { label: 'אמריקאית', blank: () => ({ type: 'mcq', q: '', options: ['', '', '', ''], answer: 0, explain: '' }),
    defs: [{ k: 'q', label: 'השאלה', t: 'md', rows: 3 }, { k: 'options', label: 'התשובות', t: 'lines', help: 'שורה לכל תשובה' },
      { k: 'answer', label: 'מספר התשובה הנכונה', t: 'idx', help: '1 = הראשונה' }, { k: 'explain', label: 'הסבר אחרי שעונים', t: 'md', rows: 3 }] },
  tf: { label: 'נכון / לא נכון', blank: () => ({ type: 'tf', q: '', answer: true, explain: '' }),
    defs: [{ k: 'q', label: 'הטענה', t: 'md', rows: 3 }, { k: 'answer', label: 'התשובה', t: 'bool' }, { k: 'explain', label: 'הסבר', t: 'md', rows: 3 }] },
  open: { label: 'פתוחה', blank: () => ({ type: 'open', q: '', model: '', keywords: [] }),
    defs: [{ k: 'q', label: 'השאלה', t: 'md', rows: 3 }, { k: 'model', label: 'תשובה לדוגמה', t: 'md', rows: 4 },
      { k: 'keywords', label: 'מילות מפתח שחייבות להופיע', t: 'lines', help: 'לבדיקה כשהמורה לא מחובר' }] },
  predict: { label: 'מה התוצאה?', blank: () => ({ type: 'predict', prompt: '', options: ['', '', '', ''], answer: 0, explain: '' }),
    defs: [{ k: 'prompt', label: 'השאלה (אפשר עם קוד)', t: 'md', rows: 5 }, { k: 'options', label: 'התשובות', t: 'lines', help: 'שורה לכל תשובה' },
      { k: 'answer', label: 'מספר התשובה הנכונה', t: 'idx', help: '1 = הראשונה' }, { k: 'explain', label: 'הסבר', t: 'md', rows: 3 }] },
  fill: { label: 'השלמה', blank: () => ({ type: 'fill', prompt: '', answer: '', accept: [], explain: '' }),
    defs: [{ k: 'prompt', label: 'הטקסט, עם ____ במקום החסר', t: 'md', rows: 5 }, { k: 'answer', label: 'התשובה', t: 'text', ltr: true },
      { k: 'accept', label: 'עוד תשובות שנחשבות נכונות', t: 'lines', rows: 2 }, { k: 'explain', label: 'הסבר', t: 'md', rows: 3 }] },
  order: { label: 'סידור לפי הסדר', blank: () => ({ type: 'order', prompt: '', items: [], explain: '' }),
    defs: [{ k: 'prompt', label: 'ההוראה', t: 'md', rows: 2 }, { k: 'items', label: 'השלבים בסדר הנכון', t: 'lines', rows: 6, help: 'האתר מערבב אותם לבד' },
      { k: 'explain', label: 'הסבר', t: 'md', rows: 3 }] },
};
const QUIZ_T = { mcq: Q.mcq, tf: Q.tf, open: Q.open };
const PRACTICE_T = { predict: Q.predict, fill: Q.fill, order: Q.order, mcq: Q.mcq };
const qLabel = q => String(q.q || q.prompt || '').replace(/```[\s\S]*?```/g, '[קוד]').replace(/[#*`>]/g, '').trim().slice(0, 90);

function checkQuestions(list, where, errs) {
  (list || []).forEach((q, i) => {
    const n = `${where} ${i + 1}`;
    if (!String(q.q || q.prompt || '').trim()) errs.push(`${n}: חסר נוסח לשאלה`);
    if (q.type === 'mcq' || q.type === 'predict') {
      if ((q.options || []).length < 2) errs.push(`${n}: צריך לפחות 2 תשובות`);
      else if (!(q.answer >= 0 && q.answer < q.options.length)) errs.push(`${n}: מספר התשובה הנכונה צריך להיות בין 1 ל-${q.options.length}`);
    }
    if (q.type === 'fill' && !String(q.answer || '').trim()) errs.push(`${n}: חסרה התשובה`);
    if (q.type === 'order' && (q.items || []).length < 2) errs.push(`${n}: צריך לפחות 2 שלבים`);
    if (q.type === 'mcq' || q.type === 'tf' || q.type === 'open') { if (q.prompt && q.q) delete q.prompt; }
    else if (q.q && q.prompt) delete q.q;
  });
}
function checkUnit(u) {
  const errs = [];
  if (!String(u.title || '').trim()) errs.push('לשיעור אין שם');
  (u.modes.visual || []).forEach((s, i) => { if (!String(s.title || '').trim()) errs.push(`תרשים, שלב ${i + 1}: חסרה כותרת`); });
  (u.modes.flashcards || []).forEach((c, i) => { if (!String(c.q || '').trim() || !String(c.a || '').trim()) errs.push(`כרטיסייה ${i + 1}: צריך גם צד קדמי וגם גב`); });
  (u.tasks || []).forEach((t, i) => { if (!String(t.title || '').trim()) errs.push(`משימה ${i + 1}: חסרה כותרת`); });
  checkQuestions(u.interactive, 'תרגול, שאלה', errs);
  checkQuestions(u.quiz, 'מבחן יחידה, שאלה', errs);
  checkQuestions(u.exam, 'שאלות מבחן פרק, שאלה', errs);
  return errs;
}

function blankUnit(id, title) {
  return { id, title, minutes: 40, goal: '', points: [], prereq: [],
    modes: { read: '', analogy: '', code: '', visual: [], flashcards: [] },
    interactive: [], tasks: [], quiz: [], exam: [], style_probe: { q: [] }, sources: [] };
}
function normUnit(u, id) {
  const b = blankUnit(id, u.title || '');
  const out = { ...b, ...u, id, modes: { ...b.modes, ...(u.modes || {}) } };
  for (const k of ['points', 'prereq', 'interactive', 'tasks', 'quiz', 'exam', 'sources']) if (!Array.isArray(out[k])) out[k] = [];
  for (const k of ['visual', 'flashcards']) if (!Array.isArray(out.modes[k])) out.modes[k] = [];
  return out;
}
const fmtTime = s => new Date(s).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit', hour: '2-digit', minute: '2-digit' });

// ---------- chatbot passages for an edited lesson (same model the chatbot uses, runs in this browser) ----------
async function reindexUnit(u, partId) {
  const say = t => { const x = $('#edIndex'); if (x) x.innerHTML = t; };
  say('🔄 מעדכן את הצ׳טבוט לשיעור הזה... (בפעם הראשונה יורד מודל של בערך 120MB)');
  try {
    const model = await kbModelReady();
    if (!model) throw new Error('model');
    const data = await buildChunks(u, model);
    const { error } = await sb.from('unit_chunks').upsert({ unit_id: u.id, part_id: partId, data });
    if (error) throw error;
    KB.chunks = null;
    say('✅ הצ׳טבוט מעודכן לשיעור הזה.');
    return true;
  } catch (e) {
    console.warn('reindex', e);
    say('⚠️ השיעור נשמר, אבל הצ׳טבוט לא עודכן. ');
    const x = $('#edIndex'); if (x) x.append(h('button', { class: 'btn sm', onclick: () => reindexUnit(u, partId) }, 'לנסות שוב'));
    return false;
  }
}

// keep the curriculum (titles, order, project flag) and the in-memory copies in sync after a save
async function saveCurriculum(data) {
  const { error } = await sb.from('curriculum').upsert({ id: COURSE_ID, data });
  if (error) throw error;
  setCurriculum(clone(data));
}
// part ids are unique across all courses (groups open parts by id, exams are kept per part id)
function freePartId(extra = []) {
  const used = new Set([...COURSES.flatMap(c => c.data.parts.map(p => p.id)), ...extra.map(p => p.id)]);
  for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') if (!used.has(c)) return c;
  let n = 1; while (used.has('P' + n)) n++; return 'P' + n;
}
const metaOf = id => { for (const p of CURR_ALL.parts) { const u = p.units.find(x => x.id === id); if (u) return { p, u }; } return null; };

// ---------- #/edit : the course structure ----------
route(/^\/edit$/, async () => {
  if (ME?.role !== 'admin') return (location.hash = '#/');
  ED.hash = location.hash; ED.dirty = false;
  const orig = clone(CURR_ALL);
  const draft = clone(CURR_ALL);
  const vis = await visibleUnitIds();
  const app = setView(`<div class="ed-top"><div style="flex:1"><h1 style="margin:0">עריכת תוכן</h1>
      <p class="muted" style="margin:4px 0 0">שמות הפרקים והשיעורים, הסדר שלהם, והוספה או מחיקה. לעריכת מה שבתוך שיעור לוחצים על ✏️ ליד השיעור.</p></div>
      <div class="row gap-s"><span id="edState" class="muted small">הכל שמור</span><button class="btn primary" id="edSave" disabled>💾 שמירה</button></div></div>
    <section class="card"><div class="row gap-s wrap" style="margin-bottom:10px"><b style="flex:1">הקורסים</b>${COURSES.map(c => `<button class="btn sm ${c.id === COURSE_ID ? 'primary' : ''}" data-ecourse="${c.id}">${esc(c.data.icon || '📘')} ${esc(c.data.title)}</button>`).join('')}
      <button class="btn sm" id="edNewCourse">+ קורס חדש</button></div><div id="edCourse"></div>
      ${COURSE_ID !== 1 ? '<button class="btn sm ghost" id="edDelCourse" style="margin-top:8px">🗑️ מחיקת הקורס</button>' : ''}</section>
    <div id="edParts"></div>
    <button class="btn" id="edAddPart">+ פרק חדש</button>
    <section class="card" style="margin-top:20px"><h2>🕓 גרסאות קודמות ושיעורים שנמחקו</h2><div id="edHist" class="muted small">טוען...</div></section>`);
  $('#edCourse').append(fields(draft, [{ k: 'icon', label: 'אימוג׳י של הקורס' }, { k: 'title', label: 'שם הקורס' }]));
  $$('[data-ecourse]', app).forEach(b => b.onclick = () => { if (+b.dataset.ecourse === COURSE_ID) return; if (!editorGuard()) return; ED.dirty = false; useCourse(+b.dataset.ecourse); router(); });
  $('#edNewCourse').onclick = async () => {
    if (!editorGuard()) return; ED.dirty = false;
    const title = (prompt('שם הקורס החדש:', 'קורס חדש') || '').trim(); if (!title) return;
    const id = Math.max(0, ...COURSES.map(c => c.id)) + 1;
    const data = { title, icon: '📘', parts: [{ id: freePartId(), title: 'פרק 1', icon: '📘', units: [] }] };
    const { error } = await sb.from('curriculum').insert({ id, data });
    if (error) return toast('שגיאה: ' + error.message);
    COURSES.push({ id, data }); useCourse(id); toast('הקורס נוצר. הוא סגור לכל הקבוצות עד שתפתח אותו בדף הניהול.'); router();
  };
  if ($('#edDelCourse')) $('#edDelCourse').onclick = async () => {
    if (CURR_ALL.parts.some(p => p.units.length)) return toast('אפשר למחוק רק קורס בלי שיעורים. קודם תמחק או תעביר את השיעורים.');
    if (!confirm(`למחוק את הקורס "${CURR_ALL.title}"?`)) return;
    const pids = CURR_ALL.parts.map(p => p.id);
    const { error } = await sb.from('curriculum').delete().eq('id', COURSE_ID);
    if (error) return toast('שגיאה: ' + error.message);
    if (pids.length) await sb.from('group_parts').delete().in('part_id', pids);
    COURSES = COURSES.filter(c => c.id !== COURSE_ID); ED.dirty = false; useCourse(1); toast('הקורס נמחק'); router();
  };

  const newId = () => { let id; do { id = 'n' + Date.now().toString(36).slice(-5) + Math.floor(Math.random() * 36).toString(36); } while (metaInDraft(id)); return id; };
  const metaInDraft = id => draft.parts.some(p => p.units.some(u => u.id === id));
  const newPartId = () => freePartId(draft.parts);

  const drawParts = () => {
    const box = $('#edParts'); box.innerHTML = '';
    draft.parts.forEach((p, pi) => {
      const mvP = (e, to) => { e.preventDefault(); if (to < 0 || to >= draft.parts.length) return; [draft.parts[pi], draft.parts[to]] = [draft.parts[to], draft.parts[pi]]; edDirty(); drawParts(); };
      const units = h('ol', { class: 'ed-units' });
      p.units.forEach((u, ui) => {
        const mvU = (e, to) => { e.preventDefault(); if (to < 0 || to >= p.units.length) return; [p.units[ui], p.units[to]] = [p.units[to], p.units[ui]]; edDirty(); drawParts(); };
        const isNew = !orig.parts.some(op => op.units.some(x => x.id === u.id));
        units.append(h('li', { class: 'ed-unit' },
          h('input', { type: 'text', value: u.title, dir: 'auto', oninput: e => { u.title = e.target.value; edDirty(); } }),
          h('label', { class: 'small row gap-s', title: 'פרויקט מקבל 🛠 במסלול' }, h('input', { type: 'checkbox', checked: u.type === 'project', onchange: e => { if (e.target.checked) u.type = 'project'; else delete u.type; edDirty(); } }), 'פרויקט'),
          h('select', { title: 'העברה לפרק אחר', onchange: e => { const to = draft.parts.find(x => x.id === e.target.value); p.units.splice(ui, 1); to.units.push(u); edDirty(); drawParts(); } },
            draft.parts.map(x => h('option', { value: x.id, selected: x.id === p.id }, `פרק ${x.id}`))),
          h('button', { class: 'btn sm ghost', title: 'למעלה', onclick: e => mvU(e, ui - 1) }, '↑'),
          h('button', { class: 'btn sm ghost', title: 'למטה', onclick: e => mvU(e, ui + 1) }, '↓'),
          isNew ? h('span', { class: 'pill', title: 'נוצר אחרי השמירה' }, 'חדש')
            : h('a', { class: 'btn sm', href: '#/edit/' + u.id, title: 'עריכת התוכן של השיעור' }, vis.has(u.id) ? '✏️ תוכן' : '✏️ תוכן (ריק)'),
          h('button', { class: 'btn sm ghost', title: 'מחיקת השיעור', onclick: e => { e.preventDefault(); if (!confirm(`למחוק את השיעור "${u.title}"? אפשר לשחזר אותו אחר כך מהרשימה למטה.`)) return; p.units.splice(ui, 1); edDirty(); drawParts(); } }, '🗑️')));
      });
      box.append(h('section', { class: 'card' },
        h('div', { class: 'row gap wrap' },
          h('input', { type: 'text', value: p.icon || '', class: 'ed-icon', title: 'אימוג׳י של הפרק', oninput: e => { p.icon = e.target.value.trim(); edDirty(); } }),
          h('b', {}, `פרק ${p.id}`),
          h('input', { type: 'text', value: p.title, dir: 'auto', style: 'flex:1;min-width:180px;font-weight:700', oninput: e => { p.title = e.target.value; edDirty(); } }),
          h('span', { class: 'muted small' }, `${p.units.length} שיעורים`),
          h('button', { class: 'btn sm ghost', title: 'למעלה', onclick: e => mvP(e, pi - 1) }, '↑'),
          h('button', { class: 'btn sm ghost', title: 'למטה', onclick: e => mvP(e, pi + 1) }, '↓'),
          h('button', { class: 'btn sm ghost', title: 'מחיקת הפרק', onclick: e => {
            e.preventDefault();
            if (p.units.length) return toast('קודם תעביר או תמחק את השיעורים שבפרק');
            if (!confirm(`למחוק את פרק ${p.id}?`)) return; draft.parts.splice(pi, 1); edDirty(); drawParts();
          } }, '🗑️')),
        units,
        h('button', { class: 'btn sm', onclick: e => { e.preventDefault(); p.units.push({ id: newId(), title: 'שיעור חדש' }); edDirty(); drawParts(); } }, '+ שיעור חדש בפרק')));
    });
    appleEmoji(box);
  };
  drawParts();
  $('#edAddPart').onclick = () => { draft.parts.push({ id: newPartId(), title: 'פרק חדש', icon: '📘', units: [] }); edDirty(); drawParts(); };

  $('#edSave').onclick = async () => {
    const errs = [];
    if (!String(draft.title || '').trim()) errs.push('לקורס אין שם');
    draft.parts.forEach(p => { if (!p.title.trim()) errs.push(`לפרק ${p.id} אין שם`); p.units.forEach(u => { if (!u.title.trim()) errs.push(`בפרק ${p.id} יש שיעור בלי שם`); }); });
    if (errs.length) return alert('אי אפשר לשמור עדיין:\n• ' + errs.join('\n• '));
    const before = new Map(orig.parts.flatMap(p => p.units.map(u => [u.id, { part: p.id, u }])));
    const after = new Map(draft.parts.flatMap(p => p.units.map(u => [u.id, { part: p.id, u }])));
    const added = [...after.keys()].filter(id => !before.has(id));
    const removed = [...before.keys()].filter(id => !after.has(id));
    const moved = [...after.keys()].filter(id => before.has(id) && before.get(id).part !== after.get(id).part);
    const renamed = [...after.keys()].filter(id => before.has(id) && (before.get(id).u.title !== after.get(id).u.title || (before.get(id).u.type || '') !== (after.get(id).u.type || '')));
    const goneParts = orig.parts.filter(p => !draft.parts.some(x => x.id === p.id)).map(p => p.id);
    if (removed.length && !confirm(`יימחקו ${removed.length} שיעורים: ${removed.map(id => before.get(id).u.title).join(', ')}.\nאפשר לשחזר אותם אחר כך. להמשיך?`)) return;
    const btn = $('#edSave'); btn.disabled = true; btn.textContent = 'שומר...';
    try {
      if (added.length) {
        const { error } = await sb.from('units').insert(added.map(id => ({ id, part_id: after.get(id).part, data: blankUnit(id, after.get(id).u.title) })));
        if (error) throw error;
      }
      for (const id of moved) {
        const part_id = after.get(id).part;
        const r1 = await sb.from('units').update({ part_id }).eq('id', id); if (r1.error) throw r1.error;
        const r2 = await sb.from('unit_chunks').update({ part_id }).eq('unit_id', id); if (r2.error) throw r2.error;
      }
      // the lesson's own title and project flag live inside its content too
      if (renamed.length) {
        await loadUnits(renamed);
        for (const id of renamed) {
          const d = unitCache[id]; if (!d) continue;
          const m = after.get(id).u; const nd = { ...d, title: m.title };
          if (m.type) nd.type = m.type; else delete nd.type;
          const { error } = await sb.from('units').update({ data: nd }).eq('id', id); if (error) throw error;
          unitCache[id] = nd;
        }
      }
      await saveCurriculum(draft);
      if (removed.length) {
        const r1 = await sb.from('unit_chunks').delete().in('unit_id', removed); if (r1.error) throw r1.error;
        const r2 = await sb.from('units').delete().in('id', removed); if (r2.error) throw r2.error;
        removed.forEach(id => delete unitCache[id]);
      }
      if (goneParts.length) await sb.from('group_parts').delete().in('part_id', goneParts);
      visibleIdsCache = null; KB.chunks = null;
      edDirty(false); toast('נשמר ✅');
      if (added.length) toast('שיעורים חדשים נוצרו ריקים. לוחצים ✏️ כדי למלא אותם.');
      router();
    } catch (e) {
      console.warn(e); alert('השמירה נכשלה: ' + (e.message || e) + '\nחלק מהשינויים אולי נשמרו. רענן את הדף ובדוק.');
      btn.disabled = false; btn.textContent = '💾 שמירה';
    }
  };

  // previous versions of the structure + deleted lessons
  const [{ data: cv }, { data: del }] = await Promise.all([
    sb.from('content_history').select('id,saved_at,data').eq('kind', 'curriculum').eq('ref', COURSE_ID === 1 ? 'main' : String(COURSE_ID)).order('id', { ascending: false }).limit(10),
    sb.from('content_history').select('id,ref,part_id,saved_at,data').eq('kind', 'unit').eq('op', 'delete').order('id', { ascending: false }).limit(60),
  ]);
  const hist = $('#edHist'); if (!hist) return;
  hist.innerHTML = '';
  const seen = new Set();
  const anyPart = pid => COURSES.some(c => c.data.parts.some(p => p.id === pid));
  const deleted = (del || []).filter(r => !seen.has(r.ref) && seen.add(r.ref) && !courseOfUnit(r.ref)
    && (CURR_ALL.parts.some(p => p.id === r.part_id) || (COURSE_ID === 1 && !anyPart(r.part_id))));
  hist.append(h('h3', {}, 'שיעורים שנמחקו'), deleted.length ? h('div', {}, deleted.map(r => h('div', { class: 'row gap wrap ed-hrow' },
    h('span', { style: 'flex:1' }, `${r.data.title || r.ref} · נמחק ${fmtTime(r.saved_at)}`),
    h('button', { class: 'btn sm', onclick: async () => {
      if (ED.dirty) return toast('קודם תשמור או תבטל את השינויים בדף');
      const part = CURR_ALL.parts.find(p => p.id === r.part_id) || CURR_ALL.parts[0];
      const { error } = await sb.from('units').insert({ id: r.ref, part_id: part.id, data: r.data });
      if (error) return toast('שגיאה: ' + error.message);
      const c = clone(CURR_ALL); c.parts.find(p => p.id === part.id).units.push({ id: r.ref, title: r.data.title || r.ref, ...(r.data.type ? { type: r.data.type } : {}) });
      try { await saveCurriculum(c); } catch (e) { return toast('שגיאה: ' + e.message); }
      visibleIdsCache = null; toast(`השיעור שוחזר לפרק ${part.id}`);
      reindexUnit(normUnit(r.data, r.ref), part.id); router();
    } }, 'שחזור')))) : h('p', {}, 'אין.'));
  hist.append(h('h3', {}, 'גרסאות קודמות של המבנה'), (cv || []).length ? h('div', {}, cv.map(r => h('div', { class: 'row gap wrap ed-hrow' },
    h('span', { style: 'flex:1' }, `${fmtTime(r.saved_at)} · ${r.data.parts.length} פרקים, ${r.data.parts.reduce((n, p) => n + p.units.length, 0)} שיעורים`),
    h('button', { class: 'btn sm', onclick: () => {
      if (!confirm('לטעון את הגרסה הזאת לעורך? שום דבר לא משתנה עד שלוחצים שמירה.')) return;
      const ids = new Set(draft.parts.flatMap(p => p.units.map(u => u.id)));
      const c = clone(r.data);
      c.parts.forEach(p => { p.units = p.units.filter(u => ids.has(u.id)); });   // lessons deleted since then come back from "deleted lessons"
      draft.title = c.title; draft.icon = c.icon; draft.parts = c.parts; edDirty(); drawParts(); toast('נטען. בדוק ולחץ שמירה.');
    } }, 'טעינה לעורך')))) : h('p', {}, 'עוד אין. כל שמירה תשאיר כאן את הגרסה שלפניה.'));
});

// ---------- #/edit/<id> : everything inside one lesson ----------
route(/^\/edit\/(\w+)$/, async (id) => {
  if (!metaOf(id) && courseOfUnit(id)) useCourse(courseOfUnit(id).id);
  if (ME?.role !== 'admin') return (location.hash = '#/');
  const meta = metaOf(id); if (!meta) return (location.hash = '#/edit');
  ED.hash = location.hash; ED.dirty = false;
  setView('<p class="muted">טוען...</p>');
  delete unitCache[id];
  const loaded = await loadUnit(id);
  let draft = normUnit(clone(loaded || blankUnit(id, meta.u.title)), id);
  if (!draft.title) draft.title = meta.u.title;
  const app = setView(`<div class="ed-top"><div style="flex:1">
      <div class="muted small"><a href="#/edit">עריכת תוכן</a> · ${meta.p.icon} פרק ${meta.p.id}: ${esc(meta.p.title)}</div>
      <h1 style="margin:4px 0 0" id="edTitle"></h1></div>
      <div class="row gap-s"><span id="edState" class="muted small">הכל שמור</span>
        <a class="btn ghost" href="#/unit/${id}">לצפייה בשיעור</a><button class="btn primary" id="edSave" disabled>💾 שמירה</button></div></div>
    <div id="edIndex" class="muted small"></div>
    <div id="edBody"></div>
    <section class="card"><h2>🕓 גרסאות קודמות של השיעור</h2><div id="edHist" class="muted small">טוען...</div></section>`);
  $('#edTitle').textContent = draft.title;

  const sec = (title, sub, el, open) => h('details', { class: 'card ed-sec', open }, h('summary', {}, h('h2', { style: 'margin:0;display:inline' }, title), sub ? h('span', { class: 'muted small' }, '  ' + sub) : null), h('div', { style: 'margin-top:12px' }, el));
  const drawAll = () => {
    const body = $('#edBody'); body.innerHTML = '';
    const isProj = { v: draft.type === 'project' };
    body.append(
      sec('📋 פרטי השיעור', 'שם, מטרה ומה לומדים', h('div', {},
        fields(draft, [
          { k: 'title', label: 'שם השיעור' },
          { k: 'minutes', label: 'זמן משוער בדקות', t: 'int' },
          { k: 'goal', label: '🎯 המטרה', t: 'area', rows: 2 },
          { k: 'points', label: 'מה נלמד, לפי הסדר', t: 'lines', rows: 6, help: 'שורה לכל נקודה. משמש גם לבדיקת "תסביר לטירון"' },
          { k: 'prereq', label: 'בונה על שיעורים', t: 'csv', ltr: true, help: 'מזהים מופרדים בפסיק, למשל u02, u03' },
          { k: 'sources', label: 'מקורות', t: 'lines', rows: 2, ltr: true }]),
        h('label', { class: 'row gap-s small' }, h('input', { type: 'checkbox', checked: isProj.v, onchange: e => { if (e.target.checked) draft.type = 'project'; else delete draft.type; edDirty(); } }), 'זה פרויקט (מקבל 🛠 במסלול)')), true),
      sec('📖 הסבר', 'הטקסט של שיטת "הסבר"', fields(draft.modes, [{ k: 'read', label: 'הטקסט', t: 'md', rows: 16 }])),
      sec('💡 אנלוגיה', 'משל מהחיים', fields(draft.modes, [{ k: 'analogy', label: 'הטקסט', t: 'md', rows: 12 }])),
      sec('💻 קוד', 'דוגמאות קוד והסבר עליהן', fields(draft.modes, [{ k: 'code', label: 'הטקסט', t: 'md', rows: 16, help: 'קוד בתוך ```csharp ... ```' }])),
      sec('🗺️ תרשים', `${draft.modes.visual.length} שלבים`, listEditor(draft.modes.visual, { label: s => `${s.icon || ''} ${s.title || ''}`,
        blank: () => ({ icon: '🔹', title: '', text: '' }),
        defs: [{ k: 'icon', label: 'אימוג׳י' }, { k: 'title', label: 'כותרת' }, { k: 'text', label: 'הסבר', t: 'md', rows: 3 }] })),
      sec('🃏 כרטיסיות', `${draft.modes.flashcards.length} כרטיסיות`, listEditor(draft.modes.flashcards, { label: c => c.q,
        blank: () => ({ q: '', a: '' }), defs: [{ k: 'q', label: 'צד קדמי (מושג או שאלה)' }, { k: 'a', label: 'גב (ההסבר)', t: 'md', rows: 3 }] })),
      sec('🎮 תרגול', `${draft.interactive.length} שאלות`, listEditor(draft.interactive, { label: qLabel, types: PRACTICE_T })),
      sec('🛠 משימות', `${draft.tasks.length} משימות`, listEditor(draft.tasks, { label: t => `${t.title || ''} · ${t.level || ''}`,
        blank: () => ({ title: '', level: 'קל', desc: '', hints: [], solution: '' }),
        defs: [{ k: 'title', label: 'כותרת' }, { k: 'level', label: 'רמה', t: 'sel', opts: ['קל', 'בינוני', 'קשה'] },
          { k: 'desc', label: 'המשימה', t: 'md', rows: 6 }, { k: 'hints', label: 'רמזים', t: 'lines', rows: 3, help: 'שורה לכל רמז, נחשפים אחד אחד' },
          { k: 'solution', label: 'פתרון', t: 'md', rows: 8 }, { k: 'source', label: 'מקור', ltr: true }] })),
      sec('📝 מבחן יחידה', `${draft.quiz.length} שאלות`, listEditor(draft.quiz, { label: qLabel, types: QUIZ_T })),
      sec('🏁 שאלות למבחן הפרק', `${draft.exam.length} שאלות · קשות יותר, נכנסות למבחן הפרק ולמבחן המסכם`, listEditor(draft.exam, { label: qLabel, types: QUIZ_T })),
      sec('⚙️ מתקדם: כל השיעור כ-JSON', 'לשינויים גדולים או העתקה בין שיעורים', (() => {
        const ta = h('textarea', { rows: 14, dir: 'ltr', class: 'ed-json', value: JSON.stringify(draft, null, 2) });
        return h('div', {}, ta, h('div', { class: 'row gap-s', style: 'margin-top:8px' },
          h('button', { class: 'btn sm', onclick: () => { ta.value = JSON.stringify(draft, null, 2); } }, 'לרענן מהעורך'),
          h('button', { class: 'btn sm primary', onclick: () => {
            try { draft = normUnit(JSON.parse(ta.value), id); } catch (e) { return alert('ה-JSON לא תקין: ' + e.message); }
            edDirty(); drawAll(); toast('הוחל על העורך. לוחצים שמירה כדי לשמור.');
          } }, 'להחיל על העורך')));
      })()));
    $$('input,textarea,select', body).forEach(x => x.addEventListener('input', () => { $('#edTitle').textContent = draft.title || '(בלי שם)'; }));
    appleEmoji(body);
  };
  drawAll();

  $('#edSave').onclick = async () => {
    const errs = checkUnit(draft);
    if (errs.length) return alert('אי אפשר לשמור עדיין:\n• ' + errs.slice(0, 15).join('\n• ') + (errs.length > 15 ? `\n...ועוד ${errs.length - 15}` : ''));
    const btn = $('#edSave'); btn.disabled = true; btn.textContent = 'שומר...';
    const m = metaOf(id);
    const data = clone(draft);
    try {
      const { error } = await sb.from('units').upsert({ id, part_id: m.p.id, data });
      if (error) throw error;
      if (m.u.title !== data.title || (m.u.type || '') !== (data.type || '')) {
        const c = clone(CURR_ALL); const cu = c.parts.find(p => p.id === m.p.id).units.find(u => u.id === id);
        cu.title = data.title; if (data.type) cu.type = data.type; else delete cu.type;
        await saveCurriculum(c);
      }
      unitCache[id] = data; visibleIdsCache = null;
      edDirty(false); btn.textContent = '💾 שמירה'; toast('השיעור נשמר ✅');
      loadHist();
      reindexUnit(data, m.p.id);
    } catch (e) {
      console.warn(e); alert('השמירה נכשלה: ' + (e.message || e)); btn.disabled = false; btn.textContent = '💾 שמירה';
    }
  };

  async function loadHist() {
    const { data: rows } = await sb.from('content_history').select('id,op,saved_at,data').eq('kind', 'unit').eq('ref', id).order('id', { ascending: false }).limit(15);
    const el = $('#edHist'); if (!el) return;
    el.innerHTML = '';
    if (!rows?.length) { el.textContent = 'עוד אין. כל שמירה תשאיר כאן את הגרסה שלפניה.'; return; }
    rows.forEach(r => el.append(h('div', { class: 'row gap wrap ed-hrow' },
      h('span', { style: 'flex:1' }, `${fmtTime(r.saved_at)} · ${r.data.title || ''}`),
      h('button', { class: 'btn sm', onclick: () => {
        if (!confirm('לטעון את הגרסה הזאת לעורך? שום דבר לא משתנה עד שלוחצים שמירה.')) return;
        draft = normUnit(clone(r.data), id); edDirty(); drawAll(); window.scrollTo(0, 0); toast('נטען. בדוק ולחץ שמירה.');
      } }, 'טעינה לעורך'))));
  }
  loadHist();
});
