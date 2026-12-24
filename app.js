/* מסלול פול סטאק — personal learning platform (vanilla JS, no build) */
'use strict';

// ---------- constants ----------
const MODES = {
  read:        { icon: '📖', label: 'הסבר מסודר' },
  analogy:     { icon: '🧠', label: 'אנלוגיה' },
  code:        { icon: '💻', label: 'ללמוד מקוד' },
  visual:      { icon: '🗺️', label: 'תרשים שלבים' },
  cards:       { icon: '🃏', label: 'כרטיסיות' },
  interactive: { icon: '🎮', label: 'תרגול' },
};
const LEITNER_DAYS = [0, 1, 3, 7, 14, 30];
const PASS = 70;
const STORE_KEY = 'fs-learning-v1';

// ---------- state ----------
const defaultState = () => ({
  profile: null,            // {survey, experiment, createdAt}
  units: {},                // id -> {visited, modeTime:{}, tasksDone:{}, quiz:{best,last,attempts}, interactive:{}}
  cards: {},                // "uid#i" -> {box, due}
  exams: {},                // partId -> {best,last,attempts}
  evidence: {},             // mode -> {sum, n}  (quiz results attributed to the mode used most)
  streak: { last: null, count: 0 },
  chat: [],
  settings: { bridge: 'http://127.0.0.1:8799', theme: 'auto' },
});
let state = loadState();
function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return Object.assign(defaultState(), JSON.parse(raw));
  } catch (e) { /* storage blocked */ }
  return defaultState();
}
function save() {
  state.updatedAt = Date.now();
  try { localStorage.setItem(typeof storeKey === 'function' ? storeKey() : STORE_KEY, JSON.stringify(state)); } catch (e) {}
  if (typeof pushProgress === 'function' && ME?.approved) { clearTimeout(syncTimer); syncTimer = setTimeout(() => { syncTimer = null; pushProgress(); }, 2000); }
}
function unitState(id) {
  return state.units[id] ||= { visited: false, modeTime: {}, tasksDone: {}, quiz: null, interactive: {} };
}
function touchStreak() {
  const today = new Date().toISOString().slice(0, 10);
  const s = state.streak;
  if (s.last === today) return;
  const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  s.count = s.last === y ? s.count + 1 : 1;
  s.last = today; save();
}

// ---------- data ----------
let CURR = null, CURR_ALL = null, ONB = null, sb = null, ME = null, OPEN_PARTS = null;
// several courses: each is a row of the curriculum table ({id, data:{title, icon, parts}}); CURR is the one being studied now
let COURSES = [], COURSE_ID = 1;
// trainees see only the parts opened to their group; staff see everything
const partsOpen = data => data.parts.filter(p => ME.role !== 'trainee' || OPEN_PARTS.has(p.id));
const myCourses = () => COURSES.filter(c => c.id === COURSE_ID || ME.role !== 'trainee' || partsOpen(c.data).length);
// also called after an admin edits the structure
function setCurriculum(data, id = COURSE_ID) {
  const c = COURSES.find(x => x.id === id); if (c) c.data = data; else COURSES.push({ id, data });
  if (id !== COURSE_ID) return;
  CURR_ALL = data;
  CURR = { ...data, parts: partsOpen(data) };
}
function useCourse(id) {
  if (!COURSES.some(c => c.id === id)) id = COURSES[0]?.id ?? 1;
  COURSE_ID = id;
  try { localStorage.setItem('fs-course:' + ME.id, String(id)); } catch (e) {}
  setCurriculum(COURSES.find(c => c.id === id).data);
  drawCourseBar();
}
const courseOfUnit = uid => COURSES.find(c => c.data.parts.some(p => p.units.some(u => u.id === uid)));
// a link to a lesson of another course switches to that course (if this user may see it)
function ensureCourseOf(uid) {
  if (findUnit(uid)) return true;
  const c = courseOfUnit(uid);
  if (!c || !partsOpen(c.data).some(p => p.units.some(u => u.id === uid))) return false;
  useCourse(c.id); return true;
}
const finalKey = () => COURSE_ID === 1 ? 'ALL' : 'ALL' + COURSE_ID;
function drawCourseBar() {
  const name = $('.brand span'); if (name && CURR_ALL) name.textContent = CURR_ALL.title || 'הקורס';
  document.title = CURR_ALL?.title || document.title;
  $('#courseSel')?.remove();
  const list = ME?.approved ? myCourses() : [];
  if (list.length < 2) return;
  $('.brand').insertAdjacentHTML('afterend', `<select id="courseSel" class="course-sel" title="מעבר לקורס אחר">${list.map(c => `<option value="${c.id}" ${c.id === COURSE_ID ? 'selected' : ''}>${esc(c.data.icon || '📘')} ${esc(c.data.title)}</option>`).join('')}</select>`);
  $('#courseSel').onchange = e => {
    if (typeof editorGuard === 'function' && !editorGuard()) { e.target.value = COURSE_ID; return; }
    useCourse(+e.target.value);
    if (location.hash === '#/' || location.hash === '') router(); else location.hash = '#/';
  };
}
// every finished quiz/exam is kept on the server forever (table exam_attempts); commanders see the full history
async function logAttempt(a) {
  const row = { course_id: COURSE_ID, ...a };
  const { error } = await sb.from('exam_attempts').insert(row);
  if (error) { console.warn('attempt not saved yet', error.message); (state.pendingAttempts ||= []).push(row); save(); }
}
async function flushAttempts() {
  const rows = state.pendingAttempts || []; if (!rows.length) return;
  const { error } = await sb.from('exam_attempts').insert(rows);
  if (!error) { state.pendingAttempts = []; save(); }
}
const unitCache = {};
const allUnits = () => CURR.parts.flatMap(p => p.units.map(u => ({ ...u, part: p.id })));
const findUnit = id => allUnits().find(u => u.id === id);
const partOf = id => CURR.parts.find(p => p.units.some(u => u.id === id));
async function getJSON(url) { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); return r.json(); }
// lesson content comes from the server; row level security returns only units this user may see
async function loadUnit(id) {
  if (id in unitCache) return unitCache[id];
  const { data, error } = await sb.from('units').select('data').eq('id', id).maybeSingle();
  unitCache[id] = error || !data ? null : data.data;
  return unitCache[id];
}
async function loadUnits(ids) {
  const need = [...new Set(ids)].filter(id => !(id in unitCache));
  for (let i = 0; i < need.length; i += 20) {
    const chunk = need.slice(i, i + 20);
    const { data } = await sb.from('units').select('id,data').in('id', chunk);
    chunk.forEach(id => { unitCache[id] = null; });
    (data || []).forEach(r => { unitCache[r.id] = r.data; });
  }
}
let visibleIdsCache = null;
async function visibleUnitIds() {
  if (!visibleIdsCache) { const { data } = await sb.from('units').select('id'); visibleIdsCache = new Set((data || []).map(r => r.id)); }
  return visibleIdsCache;
}

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
marked.setOptions({ gfm: true, breaks: false });
function md(text) {
  if (!text) return '';
  let html = DOMPurify.sanitize(marked.parse(String(text)));
  html = html.replace(/\(לא מהמקור\)/g, '<span class="notsrc" title="תוכן שהוסף להשלמה, לא מחומר הקורס">לא מהמקור</span>');
  return html;
}
function highlight(root) { $$('pre code', root).forEach(el => { try { hljs.highlightElement(el); } catch (e) {} }); }
function shuffle(a) { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2200); }
const norm = s => String(s ?? '').toLowerCase().replace(/[\s"'`;]/g, '');
const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
function setView(html) { const app = $('#app'); app.innerHTML = html; highlight(app); window.scrollTo(0, 0); return app; }

// ---------- Apple (iPhone) emoji everywhere ----------
// Every emoji character in the page is swapped for Apple's PNG, so Windows never shows its own emoji font.
const EMOJI_CDN = 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple@15.1.2/img/apple/64/';
const EMOJI_RE = /(?:\p{RI}\p{RI}|(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}️)\p{EMod}?(?:‍(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}️?)\p{EMod}?)*)/gu;
const EMOJI_SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'CODE', 'PRE', 'OPTION', 'TITLE']);
function emojiCode(e) { return [...e].map(c => c.codePointAt(0).toString(16)).join('-'); }
function emojiImg(e) {
  const img = document.createElement('img');
  const full = emojiCode(e), bare = full.replace(/-fe0f/g, '');
  const tries = [...new Set([full, bare, bare.includes('-') ? bare : bare + '-fe0f'])];
  img.className = 'emo'; img.alt = e; img.draggable = false; img.src = EMOJI_CDN + tries.shift() + '.png';
  img.onerror = () => { if (tries.length) img.src = EMOJI_CDN + tries.shift() + '.png'; else img.replaceWith(document.createTextNode(e)); };
  return img;
}
function appleEmoji(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      for (let p = n.parentNode; p && p !== root.parentNode; p = p.parentNode) if (EMOJI_SKIP.has(p.nodeName) || p.isContentEditable) return NodeFilter.FILTER_REJECT;
      EMOJI_RE.lastIndex = 0; return EMOJI_RE.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const frag = document.createDocumentFragment(); let last = 0; const s = n.nodeValue;
    for (const m of s.matchAll(EMOJI_RE)) {
      if (m.index > last) frag.appendChild(document.createTextNode(s.slice(last, m.index)));
      frag.appendChild(emojiImg(m[0])); last = m.index + m[0].length;
    }
    if (last < s.length) frag.appendChild(document.createTextNode(s.slice(last)));
    n.replaceWith(frag);
  }
}
let emojiQueued = false;
new MutationObserver(() => {
  if (emojiQueued) return; emojiQueued = true;
  requestAnimationFrame(() => { emojiQueued = false; appleEmoji(document.body); });
}).observe(document.body, { childList: true, subtree: true, characterData: true });

// ---------- learning style model ----------
function styleScores() {
  const modes = Object.keys(MODES);
  const sc = Object.fromEntries(modes.map(m => [m, 0]));
  const p = state.profile;
  if (!p) return sc;
  // 1) survey preference (0..100)
  const pref = Object.fromEntries(modes.map(m => [m, 0]));
  let prefTotal = 0;
  for (const q of ONB.survey) {
    const a = p.survey[q.id];
    if (q.map && a != null) {
      const m = q.map[a]; pref[m] += 1; prefTotal += 1;
      if (m === 'code') pref.interactive += .6;
      if (m === 'cards') pref.interactive += .3;
    }
  }
  const prefMax = Math.max(1, ...Object.values(pref));
  // 2) experiment: accuracy + clarity
  const exp = {};
  for (const [m, r] of Object.entries(p.experiment || {})) {
    // accuracy only on questions not known before the lesson; recall = what stayed after all lessons
    const acc = r.informative ? r.learned / r.informative : r.correct / r.total;
    const recall = r.recall ?? acc;
    exp[m] = 100 * (0.45 * acc + 0.25 * recall + 0.3 * (r.clarity / 5));
  }
  if (exp.code != null && exp.interactive == null) exp.interactive = exp.code * .9;
  // 3) ongoing evidence from unit quizzes
  for (const m of modes) {
    const s = 100 * pref[m] / prefMax;
    const e = exp[m] ?? 50;
    const ev = state.evidence[m];
    const evScore = ev && ev.n ? ev.sum / ev.n : null;
    sc[m] = Math.round(evScore == null ? 0.35 * s + 0.65 * e : 0.2 * s + 0.4 * e + 0.4 * evScore);
  }
  return sc;
}
const rankedModes = () => Object.entries(styleScores()).sort((a, b) => b[1] - a[1]).map(e => e[0]);
const bestMode = () => state.profile ? rankedModes()[0] : 'read';

// ---------- progress ----------
function unitStatus(id) {
  const u = state.units[id];
  if (!u) return 'new';
  if ((u.quiz && u.quiz.best >= PASS) || u.completed) return 'done';
  return u.visited ? 'started' : 'new';
}
function nextUnit() { return allUnits().find(u => unitStatus(u.id) !== 'done'); }
function overall() {
  const all = allUnits(); const done = all.filter(u => unitStatus(u.id) === 'done').length;
  return { done, total: all.length, pct: pct(done, all.length) };
}

// ---------- router ----------
const routes = [];
const route = (re, fn) => routes.push([re, fn]);
let leaveHook = null;
async function router() {
  if (typeof editorGuard === 'function' && !editorGuard()) return;   // unsaved edits in the content editor
  if (leaveHook) { try { leaveHook(); } catch (e) {} leaveHook = null; }
  const hash = location.hash.replace(/^#/, '') || '/';
  if (!ME?.approved) return;
  if (!CURR.parts.length && !/^\/(profile|onboarding|admin|team|edit)/.test(hash)) {
    setView(`<section class="card center" style="max-width:560px;margin:40px auto"><div class="big-emoji">🔒</div><h1>עוד לא נפתחו לך פרקים</h1>
      <p>${ME.group_id ? 'המנהל עוד לא פתח פרקים לקבוצה שלך.' : 'המנהל עוד לא צירף אותך לקבוצה.'} בינתיים אפשר לעשות את האבחון ולגלות איך אתה לומד הכי טוב.</p>
      <a class="btn accent" href="#/onboarding">לאבחון ←</a></section>`);
    return;
  }
  $$('.nav a').forEach(a => a.classList.toggle('active', ('#' + hash).startsWith(a.getAttribute('href')) && (a.getAttribute('href') !== '#/' || hash === '/')));
  for (const [re, fn] of routes) { const m = hash.match(re); if (m) { await fn(...m.slice(1)); updateChatContext(); return; } }
  location.hash = '#/';
}
window.addEventListener('hashchange', router);

// ---------- HOME ----------
const MODE_DESC = {
  read: 'הסבר מסודר מההתחלה עד הסוף',
  analogy: 'משל מהחיים שעושה קליק',
  code: 'קוד שעובד, ואז מפרקים אותו',
  visual: 'שלבים ותמונה גדולה',
  cards: 'שאלה ותשובה קצרות לזיכרון',
  interactive: 'לנחש, לסדר ולהשלים בעצמך',
};
function bitsHTML() {
  return `<section class="card bits" id="bits">
    <div class="bits-top"><span class="pill blue">💡 נסה בעצמך</span>
      <h3 style="margin:10px 0 4px">ככה המחשב שומר אות</h3>
      <div class="muted small">לחץ על הביטים. 8 ביטים = בייט אחד = מספר בין 0 ל-255.</div></div>
    <div class="bit-row">${[128, 64, 32, 16, 8, 4, 2, 1].map(v => `<button class="bit" data-v="${v}" aria-label="ביט ${v}">0</button>`).join('')}</div>
    <div class="bit-w">${[128, 64, 32, 16, 8, 4, 2, 1].map(v => `<span>${v}</span>`).join('')}</div>
    <div class="bits-out">
      <div><span class="muted small">עשרוני</span><b id="bDec">0</b></div>
      <div><span class="muted small">הקסה</span><b id="bHex">0x00</b></div>
      <div><span class="muted small">תו ASCII</span><b id="bChr">·</b></div>
    </div>
    <div class="bits-foot"><span class="muted small" style="flex:1">נסה לכתוב את האות A: זה 65.</span>
      <a class="btn sm" href="#/unit/u01">לשיעור הראשון ←</a></div>
  </section>`;
}
function bindBits(root) {
  const box = $('#bits', root); if (!box) return;
  let val = 65;
  const draw = () => {
    $$('.bit', box).forEach(b => { const on = (val & +b.dataset.v) !== 0; b.classList.toggle('on', on); b.textContent = on ? '1' : '0'; });
    $('#bDec', box).textContent = val;
    $('#bHex', box).textContent = '0x' + val.toString(16).toUpperCase().padStart(2, '0');
    $('#bChr', box).textContent = val >= 33 && val <= 126 ? String.fromCharCode(val) : val === 32 ? '␣' : '·';
  };
  $$('.bit', box).forEach(b => b.onclick = () => { val ^= +b.dataset.v; draw(); });
  draw();
}
function featuresHTML() {
  return `<h2 class="section-title">שלושה דברים שעושים את ההבדל</h2>
    <p class="muted" style="max-width:640px">מצגת והרצאה לא מספיקות כדי באמת לדעת לתכנת. המסלול בנוי סביב שלושה הרגלים שמחקר על למידה מראה שעובדים.</p>
    <div class="grid grid-3">
      <section class="card feature"><div class="ic blue">🎯</div><h3>קודם מנחשים, אחר כך לומדים</h3>
        <p class="muted">כל נושא נפתח בניחוש. המוח מתחיל לחפש את התשובה, וההסבר נתפס טוב יותר. גם כשטועים.</p></section>
      <section class="card feature"><div class="ic sun">🔁</div><h3>חזרות שמגיעות בזמן</h3>
        <p class="muted">כל כרטיסייה חוזרת אחרי 1, 3, 7, 14 ו-30 יום. בדיוק כשמתחילים לשכוח אותה.</p></section>
      <section class="card feature"><div class="ic green">🎖️</div><h3>מסבירים לטירון</h3>
        <p class="muted">בסוף כל יחידה מסבירים את הנושא לטירון שלא יודע כלום. מי שמצליח להסביר, באמת הבין.</p></section>
    </div>`;
}
function modesHTML(best) {
  return `<h2 class="section-title">שש דרכים להבין כל נושא</h2>
    <p class="muted" style="max-width:640px">לכל שיעור יש שש גרסאות. ${best ? 'השיעורים נפתחים בדרך שהכי עובדת לך (מסומנת ב-★).' : 'האבחון בודק איזו מהן הכי עובדת לך, וכל שיעור ייפתח בה.'}</p>
    <div class="grid grid-3">${Object.entries(MODES).map(([m, x]) => `
      <div class="card row gap" style="padding:16px 18px"><span style="font-size:1.7rem">${x.icon}</span>
        <div style="flex:1"><b>${x.label}${m === best ? ' <span style="color:var(--accent)">★</span>' : ''}</b><div class="muted small">${MODE_DESC[m]}</div></div></div>`).join('')}</div>`;
}
function footHTML() {
  return `<footer class="foot"><img class="mark" src="assets/mark.svg" alt="" style="width:28px;height:28px">
    <span>מסלול לימוד אישי, בנוי מחומרי הקורס.</span></footer>`;
}
route(/^\/$/, () => {
  const all = allUnits();
  if (!all.length) {
    setView(`<section class="card center" style="max-width:560px;margin:40px auto"><div class="big-emoji">${CURR.icon || '📘'}</div><h1>${esc(CURR.title)}</h1>
      <p class="muted">הקורס הזה עוד בבנייה. השיעורים יופיעו כאן ברגע שיתווספו.</p>${ME.role === 'admin' ? '<a class="btn primary" href="#/edit">✏️ לבנות את הקורס</a>' : ''}</section>`);
    return;
  }
  const nProj = all.filter(u => u.type === 'project').length;
  const statsHTML = `<section class="card stats">
      <div><div class="stat">${CURR.parts.length}</div><div class="muted">פרקים</div></div>
      <div><div class="stat">${all.length - nProj}</div><div class="muted">שיעורים קצרים</div></div>
      <div><div class="stat">${nProj}</div><div class="muted">פרויקטים</div></div>
      <div><div class="stat">6</div><div class="muted">דרכים להסביר כל נושא</div></div>
    </section>`;
  if (!state.profile && COURSE_ID === 1) {
    const app = setView(`
      <div class="hero-wrap">
        <div>
          <div class="eyebrow">● מהביט הראשון ועד Docker</div>
          <h1>לומדים לתכנת בידיים, לא רק מהמצגת</h1>
          <p class="lead">כל חומר הקורס במקום אחד: שיעורים קצרים לפי הסדר, משימות, תרגול, מבחנים ומורה שאפשר לשאול. והכל מותאם לדרך שבה <b>אתה</b> לומד.</p>
          <div class="hero-cta">
            <a class="btn accent lg" href="#/onboarding">בוא נגלה איך אתה לומד ←</a>
            <a class="btn ghost lg" href="#/map">להציץ במסלול</a>
          </div>
          <div class="muted small">האבחון לוקח בערך 7 דקות: שאלון קצר וחמישה שיעורונים, כל אחד בדרך הסבר אחרת.</div>
        </div>
        ${bitsHTML()}
      </div>
      ${statsHTML}${featuresHTML()}${modesHTML(null)}${footHTML()}`);
    bindBits(app);
    return;
  }
  const o = overall(); const nx = nextUnit(); const bm = bestMode();
  const dueCards = dueCardIds().length;
  const nxPart = nx ? partOf(nx.id) : null;
  const app = setView(`
    <div class="hero-wrap">
      <div>
        <div class="eyebrow">● ${COURSES.length > 1 ? esc(CURR.title) + ' · ' : ''}${nx ? `פרק ${nxPart.id}: ${esc(nxPart.title)}` : 'הקורס הושלם'}</div>
        <h1>${nx ? esc(nx.title) : 'סיימת את כל הקורס! 🎉'}</h1>
        <p class="lead">${nx ? (unitStatus(nx.id) === 'started' ? 'התחלת את השיעור הזה. ממשיכים מאיפה שעצרת.' : 'זה השיעור הבא שלך במסלול.') + ` הוא ייפתח ב${MODES[bm].label} ${MODES[bm].icon}${state.profile ? ', הדרך שהכי עובדת לך' : ''}.` : 'עכשיו זה הזמן למבחן המסכם.'}</p>
        <div class="hero-cta">
          ${nx ? `<a class="btn accent lg" href="#/unit/${nx.id}">${unitStatus(nx.id) === 'started' ? 'להמשיך' : 'להתחיל'} את השיעור ←</a>` : '<a class="btn accent lg" href="#/exam/ALL">למבחן המסכם ←</a>'}
          <a class="btn ghost lg" href="#/review">🃏 חזרה יומית${dueCards ? ` (${dueCards})` : ''}</a>
        </div>
      </div>
      <section class="card">
        <div class="row gap" style="justify-content:space-around;text-align:center">
          <div><div class="stat">${o.pct}%</div><div class="muted small">מהמסלול</div></div>
          <div><div class="stat">🔥 ${state.streak.count}</div><div class="muted small">ימים ברצף</div></div>
          <div><div class="stat">${o.done}/${o.total}</div><div class="muted small">יחידות</div></div>
        </div>
        <div class="progress" style="margin-top:16px"><i style="width:${o.pct}%"></i></div>
      </section>
    </div>
    <div class="grid grid-3">
      <a class="card" href="#/review"><div class="ic sun" style="width:52px;height:52px;border-radius:14px;display:grid;place-items:center;font-size:1.6rem;margin-bottom:10px">🃏</div><h3>חזרה יומית</h3><div class="muted">${dueCards} כרטיסיות מחכות לך</div></a>
      <a class="card" href="#/exams"><div class="ic blue" style="width:52px;height:52px;border-radius:14px;display:grid;place-items:center;font-size:1.6rem;margin-bottom:10px">📝</div><h3>מבחנים</h3><div class="muted">מבחן לכל פרק ומבחן מסכם</div></a>
      <a class="card" href="#/profile"><div class="ic green" style="width:52px;height:52px;border-radius:14px;display:grid;place-items:center;font-size:1.6rem;margin-bottom:10px">${MODES[bm].icon}</div><h3>איך אני לומד</h3><div class="muted">הכי עובד לך: ${MODES[bm].label}</div></a>
    </div>
    <section class="card" style="margin-top:16px">
      <h2>המסלול בקצרה</h2>
      ${CURR.parts.map(p => {
        const d = p.units.filter(u => unitStatus(u.id) === 'done').length;
        return `<a href="#/map?${p.id}" class="row gap" style="color:inherit;padding:7px 0">
          <span class="part-icon">${p.icon}</span><span style="flex:1">${esc(p.title)}</span>
          <span class="muted small">${d}/${p.units.length}</span>
          <div class="progress" style="width:120px"><i style="width:${pct(d, p.units.length)}%"></i></div></a>`;
      }).join('')}
    </section>
    ${footHTML()}`);
});

// ---------- ONBOARDING (learning-style diagnosis) ----------
// Per micro-lesson: 1) guess before learning (so prior knowledge is not credited to the mode),
// 2) learn in one mode, 3) check + clarity. At the end: a recall round without the material.
route(/^\/onboarding$/, () => {
  const ob = { survey: {}, experiment: {}, step: 0 };
  const exps = ONB.experiment;
  const totalSteps = 2 + exps.length;
  const render = () => {
    if (ob.step === 0) return renderSurvey();
    if (ob.step <= exps.length) return renderExp(exps[ob.step - 1]);
    if (ob.step === exps.length + 1) return renderRecall();
    finish();
  };
  const header = () => `<div class="row gap" style="margin-bottom:4px"><span class="muted small" style="flex:1">שלב ${Math.min(ob.step + 1, totalSteps)} מתוך ${totalSteps}</span>
      <span class="muted small">${ob.step === 0 ? 'שאלון' : ob.step <= exps.length ? 'שיעורון ' + ob.step + ' מתוך ' + exps.length : 'בדיקת זיכרון'}</span></div>
    <div class="progress" style="margin:6px 0 18px"><i style="width:${pct(ob.step, totalSteps)}%"></i></div>`;
  const optsHTML = (opts) => opts.map((o, i) => `<button class="opt" data-i="${i}">${md(o).replace(/^<p>|<\/p>\s*$/g, '')}</button>`).join('');
  function renderSurvey() {
    const app = setView(`<section class="card">${header()}
      <h1>קצת עליך</h1><p class="muted">אין תשובות נכונות. תענה מה שהכי נכון לך. אחר כך מגיעים חמישה שיעורונים קצרים, כל אחד בדרך הסבר אחרת, ונראה מה עובד לך בפועל.</p>
      ${ONB.survey.map(q => `<div class="q" data-q="${q.id}"><b>${esc(q.q)}</b>
        <div class="opts">${q.options.map((o, i) => `<button class="opt" data-i="${i}">${esc(o)}</button>`).join('')}</div></div>`).join('')}
      <button class="btn primary" id="next" disabled>לשיעורון הראשון ←</button></section>`);
    $$('.q', app).forEach(qel => $$('.opt', qel).forEach(b => b.onclick = () => {
      $$('.opt', qel).forEach(x => x.classList.remove('sel')); b.classList.add('sel');
      ob.survey[qel.dataset.q] = +b.dataset.i;
      $('#next').disabled = Object.keys(ob.survey).length < ONB.survey.length;
    }));
    $('#next').onclick = () => { ob.step++; render(); };
  }
  function renderExp(ex) {
    const phaseBar = n => `<div class="phase">${['1 · מנחשים', '2 · לומדים', '3 · בודקים'].map((t, i) => `<span class="${i === n ? 'on' : i < n ? 'ok' : ''}">${i < n ? '✓ ' : ''}${t}</span>`).join('')}</div>`;
    const top = n => `<section class="card">${header()}${phaseBar(n)}
      <span class="pill blue">${MODES[ex.mode].icon} ${esc(ex.label)}</span><h1 style="margin-top:10px">${esc(ex.topic)}</h1>`;
    const q0 = ex.questions[0];
    let pre = null; let t0;
    // phase 1: guess
    const app1 = setView(`${top(0)}
      <p class="muted">לפני ההסבר: תנחש. אל תדאג אם אין לך מושג, ככה המערכת יודעת מה ידעת עוד לפני השיעור.</p>
      <div class="q"><div class="md">${md(q0.q)}</div><div class="opts">${optsHTML(q0.options)}</div></div>
      <button class="btn ghost sm" id="noIdea">אין לי מושג</button></section>`);
    const goLearn = () => { t0 = Date.now(); learn(); };
    $$('.opt', app1).forEach(b => b.onclick = () => { pre = +b.dataset.i === q0.answer; goLearn(); });
    $('#noIdea').onclick = () => { pre = false; goLearn(); };
    // phase 2: learn
    function learn() {
      let body = '';
      if (ex.mode === 'visual') body = stepsHTML(ex.cards);
      else if (ex.mode === 'cards') body = `<p class="muted">לחץ על כרטיסייה כדי להפוך אותה. עבור על כולן.</p><div class="grid grid-2">${ex.flashcards.map(c => flashHTML(c)).join('')}</div>`;
      else body = `<div class="md">${md(ex.content)}</div>`;
      const app = setView(`${top(1)}${body}<hr class="sep"><button class="btn primary" id="ready">הבנתי, תבדוק אותי ←</button></section>`);
      bindFlash(app);
      $('#ready').onclick = check;
    }
    // phase 3: check + clarity
    function check() {
      const seconds = Math.round((Date.now() - t0) / 1000);
      const app = setView(`${top(2)}
        ${ex.questions.map((q, qi) => `<div class="q" data-qi="${qi}"><div class="md">${md(q.q)}</div><div class="opts">${optsHTML(q.options)}</div></div>`).join('')}
        <b>כמה ברורה הייתה דרך ההסבר הזאת?</b>
        <div class="row gap-s wrap" id="clar" style="margin:8px 0 16px">${[1, 2, 3, 4, 5].map(n => `<button class="btn sm" data-n="${n}">${'⭐'.repeat(n)}</button>`).join('')}</div>
        <button class="btn primary" id="next" disabled>${ob.step < exps.length ? 'לשיעורון הבא ←' : 'לבדיקת הזיכרון ←'}</button></section>`);
      const ans = {}; let clarity = 0;
      $$('.q', app).forEach(qel => $$('.opt', qel).forEach(b => b.onclick = () => {
        $$('.opt', qel).forEach(x => x.classList.remove('sel')); b.classList.add('sel'); ans[qel.dataset.qi] = +b.dataset.i; ready();
      }));
      $$('#clar .btn').forEach(b => b.onclick = () => { $$('#clar .btn').forEach(x => x.classList.remove('primary')); b.classList.add('primary'); clarity = +b.dataset.n; ready(); });
      function ready() { $('#next').disabled = !(clarity && Object.keys(ans).length === ex.questions.length); }
      $('#next').onclick = () => {
        const ok = ex.questions.map((q, i) => ans[i] === q.answer);
        // question 0 does not tell us anything about the mode if it was already known before the lesson
        const informative = ok.map((_, i) => !(i === 0 && pre === true));
        ob.experiment[ex.mode] = {
          correct: ok.filter(Boolean).length, total: ok.length, clarity, seconds, pre,
          learned: ok.filter((v, i) => v && informative[i]).length, informative: informative.filter(Boolean).length,
        };
        ob.step++; render();
      };
    }
  }
  function renderRecall() {
    const items = exps.map(ex => {
      const q = ex.questions[ex.questions.length - 1];
      const order = shuffle(q.options.map((_, i) => i));
      return { ex, q, order };
    });
    const app = setView(`<section class="card">${header()}
      <h1>מה נשאר בראש?</h1><p class="muted">בלי להציץ: שאלה אחת מכל שיעורון. ככה רואים איזו דרך הסבר נשארת בזיכרון, לא רק מובנת ברגע.</p>
      ${items.map((it, k) => `<div class="q" data-k="${k}"><span class="pill">${MODES[it.ex.mode].icon} ${esc(it.ex.topic)}</span><div class="md" style="margin-top:6px">${md(it.q.q)}</div>
        <div class="opts">${it.order.map(i => `<button class="opt" data-i="${i}">${md(it.q.options[i]).replace(/^<p>|<\/p>\s*$/g, '')}</button>`).join('')}</div></div>`).join('')}
      <button class="btn accent" id="next" disabled>לתוצאות שלי ←</button></section>`);
    const ans = {};
    $$('.q', app).forEach(qel => $$('.opt', qel).forEach(b => b.onclick = () => {
      $$('.opt', qel).forEach(x => x.classList.remove('sel')); b.classList.add('sel'); ans[qel.dataset.k] = +b.dataset.i;
      $('#next').disabled = Object.keys(ans).length < items.length;
    }));
    $('#next').onclick = () => {
      items.forEach((it, k) => { const r = ob.experiment[it.ex.mode]; if (r) r.recall = ans[k] === it.q.answer ? 1 : 0; });
      ob.step++; render();
    };
  }
  function finish() {
    state.profile = { survey: ob.survey, experiment: ob.experiment, createdAt: new Date().toISOString(), v: 2 };
    touchStreak(); save();
    location.hash = '#/profile?new';
  }
  render();
});

// ---------- MAP ----------
route(/^\/map(?:\?(\w+))?$/, async (focus) => {
  const nx = nextUnit();
  const vis = await visibleUnitIds();
  const has = Object.fromEntries(allUnits().map(u => [u.id, vis.has(u.id)]));
  const locked = CURR_ALL.parts.filter(p => !CURR.parts.some(x => x.id === p.id));
  const app = setView(`${ME.role === 'admin' ? '<a class="btn sm" href="#/edit" style="float:left">✏️ עריכת פרקים ושיעורים</a>' : ''}<h1>${COURSES.length > 1 ? esc(CURR.title) : 'המסלול המלא'}</h1>
    <p class="muted">הנושאים בסדר שבו לומדים אותם. ✓ = סיימת את השיעור (או עברת את מבחן היחידה ב-${PASS}%+). 🛠 = פרויקט. בסוף כל פרק יש מבחן פרק.</p>
    ${CURR.parts.map(p => {
      const d = p.units.filter(u => unitStatus(u.id) === 'done').length;
      return `<section class="card part" id="part-${p.id}">
        <div class="part-head"><span class="part-icon">${p.icon}</span>
          <h2 style="margin:0;flex:1">פרק ${p.id}: ${esc(p.title)}</h2>
          <span class="muted small">${d}/${p.units.length}</span>
          <a class="btn sm" href="#/exam/${p.id}">📝 מבחן פרק</a></div>
        <ol class="unit-list">${p.units.map((u, i) => {
          const st = unitStatus(u.id);
          return `<li><a class="unit-item ${st} ${nx && nx.id === u.id ? 'next' : ''} ${has[u.id] ? '' : 'missing'}" href="#/unit/${u.id}">
            <span class="unit-num">${st === 'done' ? '✓' : u.type === 'project' ? '🛠' : /^u\d+$/.test(u.id) ? u.id.slice(1).replace(/^0/, '') : i + 1}</span>
            <span style="flex:1">${esc(u.title)}</span>
            ${has[u.id] ? (state.units[u.id]?.quiz ? `<span class="pill ${state.units[u.id].quiz.best >= PASS ? 'good' : 'warn'}">${state.units[u.id].quiz.best}%</span>` : '') : '<span class="pill">בהכנה</span>'}
            ${nx && nx.id === u.id ? '<span class="pill blue">הבא בתור</span>' : ''}
          </a></li>`;
        }).join('')}</ol></section>`;
    }).join('')}`);
  if (locked.length) app.insertAdjacentHTML('beforeend', `<section class="card part" style="opacity:.7"><h2 style="margin:0 0 8px">🔒 פרקים שעוד לא נפתחו לך</h2>
    ${locked.map(p => `<div class="row gap" style="padding:6px 0"><span class="part-icon">${p.icon}</span><span style="flex:1">פרק ${p.id}: ${esc(p.title)}</span><span class="muted small">${p.units.length} יחידות</span></div>`).join('')}
    <p class="muted small" style="margin:8px 0 0">המנהל פותח פרקים לכל קבוצה.</p></section>`);
  if (focus) $('#part-' + focus, app)?.scrollIntoView({ behavior: 'smooth' });
});

// ---------- UNIT ----------
let currentUnit = null, currentMode = null;
route(/^\/unit\/(\w+)(?:\/(\w+))?$/, async (id, tab) => {
  if (!ensureCourseOf(id)) return (location.hash = '#/map');
  const meta = findUnit(id);
  const data = await loadUnit(id);
  currentUnit = meta;
  if (!data) {
    setView(`<section class="card center"><div class="big-emoji">🛠️</div><h2>${esc(meta.title)}</h2><p class="muted">השיעור הזה עוד בהכנה. בינתיים אפשר לשאול עליו את המורה בצ'אט 💬</p><a class="btn" href="#/map">חזרה למסלול</a>${ME.role === 'admin' ? ` <a class="btn primary" href="#/edit/${id}">✏️ למלא את השיעור</a>` : ''}</section>`);
    return;
  }
  const us = unitState(id); us.visited = true; us.firstAt ||= Date.now(); us.lastAt = Date.now(); touchStreak(); save();
  const order = rankedModes().filter(m => hasMode(data, m));
  const mode = tab && MODES[tab] ? tab : order[0] || 'read';
  currentMode = mode;
  const all = allUnits(); const idx = all.findIndex(u => u.id === id);
  const prev = all[idx - 1], next = all[idx + 1];
  const part = partOf(id);
  const doneTasks = Object.values(us.tasksDone).filter(Boolean).length;
  const app = setView(`
    <div class="row gap wrap"><div class="muted small" style="flex:1"><a href="#/map?${part.id}">${part.icon} ${esc(part.title)}</a> · ${data.minutes || 40} דק׳</div>${ME.role === 'admin' ? `<a class="btn sm" href="#/edit/${id}">✏️ עריכת השיעור</a>` : ''}</div>
    <h1>${meta.type === 'project' ? '🛠 ' : ''}${esc(data.title || meta.title)}</h1>
    <p><b>🎯 המטרה:</b> ${esc(data.goal || '')}</p>
    ${data.prereq?.length ? `<p class="small muted">בונה על: ${data.prereq.map(p => { const u = findUnit(p); return u ? `<a href="#/unit/${p}">${esc(u.title)}</a>` : p; }).join(' · ')}</p>` : ''}
    <section class="card"><h3>מה נלמד, לפי הסדר</h3><ol class="points">${(data.points || []).map(p => `<li>${esc(p)}</li>`).join('')}</ol></section>
    <section class="card">
      <div class="tabs">${Object.keys(MODES).filter(m => hasMode(data, m)).map(m => `<button class="tab ${m === mode ? 'active' : ''}" data-m="${m}">${MODES[m].icon} ${MODES[m].label}${m === order[0] ? ' <span class="star" title="הדרך שהכי עובדת לך">★</span>' : ''}</button>`).join('')}</div>
      <div id="modeBody"></div>
      <div class="row gap wrap" style="margin-top:16px">
        <span class="muted small">לא הבנת? נסה דרך אחרת למעלה, או</span>
        <button class="btn sm" id="askBot">💬 תסביר לי אחרת</button>
      </div>
    </section>
    <section class="card"><div class="row wrap gap"><h2 style="margin:0;flex:1">🛠 משימות</h2><span class="muted small">${doneTasks}/${(data.tasks || []).length} הושלמו</span></div>
      <div id="tasks" style="margin-top:12px"></div></section>
    <section class="card" id="teach"></section>
    ${(data.quiz || []).length ? `<section class="card row wrap gap">
      <div style="flex:1;min-width:200px"><h2 style="margin:0">📝 מבחן יחידה</h2>
      <div class="muted small">${data.quiz.length} שאלות · ציון מעבר ${PASS}% ${us.quiz ? `· הציון הכי טוב שלך: <b>${us.quiz.best}%</b>` : ''}</div></div>
      <a class="btn primary" href="#/quiz/${id}">${us.quiz ? 'לנסות שוב' : 'להיבחן'} ←</a>
    </section>` : `<section class="card row wrap gap" id="doneBox">
      <div style="flex:1;min-width:200px"><h2 style="margin:0">${us.completed ? '✅ סיימת את השיעור' : '🏁 סיימת לעבור על השיעור?'}</h2>
      <div class="muted small">${us.completed ? 'השיעור מסומן אצלך כגמור.' : 'סמן כשסיימת, וזה יירשם בהתקדמות שלך.'} המבחן נמצא בסוף הפרק.</div></div>
      <button class="btn ${us.completed ? '' : 'primary'}" id="markDone">${us.completed ? 'לבטל סימון' : 'סיימתי את השיעור ✓'}</button>
    </section>`}
    <div class="row gap" style="margin-top:16px">
      ${prev ? `<a class="btn ghost" href="#/unit/${prev.id}">→ ${esc(prev.title)}</a>` : ''}<span class="spacer"></span>
      ${next ? `<a class="btn ghost" href="#/unit/${next.id}">${esc(next.title)} ←</a>` : ''}
    </div>
    ${data.sources?.length ? `<p class="muted small" style="margin-top:20px">מקורות מחומר הקורס: ${data.sources.map(esc).join(' · ')}</p>` : ''}`);
  renderMode(data, mode);
  renderTasks(data, us);
  renderTeach(data, us);
  $$('.tab', app).forEach(b => b.onclick = () => { $$('.tab', app).forEach(x => x.classList.toggle('active', x === b)); renderMode(data, b.dataset.m); });
  if ($('#markDone')) $('#markDone').onclick = () => { us.completed = us.completed ? undefined : Date.now(); save(); router(); };
  $('#askBot').onclick = () => openChat(`לא הבנתי עד הסוף את "${data.title}". תסביר לי את זה בדרך אחרת, בצורה הכי פשוטה.`);
  // time tracking per mode
  let t = Date.now();
  const tick = () => { const now = Date.now(); if (!document.hidden) us.modeTime[currentMode] = (us.modeTime[currentMode] || 0) + (now - t) / 1000; t = now; save(); };
  const iv = setInterval(tick, 10000);
  const vis = () => { tick(); };
  document.addEventListener('visibilitychange', vis);
  window.__modeSwitch = () => { tick(); };
  leaveHook = () => { tick(); clearInterval(iv); document.removeEventListener('visibilitychange', vis); };
});
function hasMode(d, m) {
  const x = d.modes || {};
  if (m === 'cards') return x.flashcards?.length > 0;
  if (m === 'interactive') return d.interactive?.length > 0;
  if (m === 'visual') return x.visual?.length > 0;
  return !!x[m];
}
function renderMode(data, mode) {
  if (window.__modeSwitch) window.__modeSwitch();
  currentMode = mode; updateChatContext();
  const el = $('#modeBody'); const x = data.modes;
  if (mode === 'visual') el.innerHTML = stepsHTML(x.visual);
  else if (mode === 'cards') { el.innerHTML = `<p class="muted small">לחץ כדי להפוך. הכרטיסיות של היחידה נכנסות אוטומטית לחזרה היומית.</p><div class="grid grid-2">${x.flashcards.map(c => flashHTML(c)).join('')}</div>`; bindFlash(el); }
  else if (mode === 'interactive') { el.innerHTML = data.interactive.map((it, i) => `<div class="card" data-ii="${i}" style="box-shadow:none"></div>`).join(''); $$('[data-ii]', el).forEach(c => renderInteractive(c, data.interactive[+c.dataset.ii], data.id + '#' + c.dataset.ii)); }
  else el.innerHTML = `<div class="md">${md(x[mode])}</div>`;
  highlight(el);
  ttsAttach(el);
}
function stepsHTML(steps) {
  return `<div class="steps">${steps.map((s, i) => `<div class="step"><div class="bubble">${esc(s.icon || (i + 1))}</div><div><h4>${i + 1}. ${esc(s.title)}</h4><div class="md">${md(s.text)}</div></div></div>`).join('')}</div>`;
}
function flashHTML(c) {
  return `<div class="flash"><div class="flash-inner"><div class="flash-face"><div class="md">${md(c.q)}</div></div><div class="flash-face flash-back"><div class="md">${md(c.a)}</div></div></div></div>`;
}
function bindFlash(root) { $$('.flash', root).forEach(f => f.onclick = () => f.classList.toggle('flipped')); }

function renderInteractive(el, it, key) {
  const us = currentUnit ? unitState(currentUnit.id) : null;
  const mark = ok => { if (us) { us.interactive[key] = ok; save(); } };
  if (it.type === 'predict' || it.type === 'mcq') {
    el.innerHTML = `<span class="pill">🔮 מה יקרה?</span><div class="md">${md(it.prompt || it.q)}</div><div class="opts">${it.options.map((o, i) => `<button class="opt" data-i="${i}">${inlineMd(o)}</button>`).join('')}</div><div class="exp"></div>`;
    $$('.opt', el).forEach(b => b.onclick = () => {
      const ok = +b.dataset.i === it.answer;
      $$('.opt', el).forEach((x, i) => { x.disabled = true; if (i === it.answer) x.classList.add('right'); });
      if (!ok) b.classList.add('wrong');
      $('.exp', el).innerHTML = `<div class="explain">${ok ? '✅ נכון!' : '❌ לא בדיוק.'} <div class="md">${md(it.explain)}</div></div>`; highlight(el); mark(ok);
    });
  } else if (it.type === 'order') {
    let items = shuffle(it.items.map((t, i) => ({ t, i })));
    if (items.every((x, k) => x.i === k) && items.length > 1) items.reverse();
    const draw = () => {
      el.innerHTML = `<span class="pill">🔢 סדר נכון</span><div class="md">${md(it.prompt)}</div><ol class="order-list">${items.map((x, k) => `<li data-k="${k}"><span style="flex:1">${inlineMd(x.t)}</span><button class="icon-btn up" title="למעלה">▲</button><button class="icon-btn down" title="למטה">▼</button></li>`).join('')}</ol><button class="btn sm primary chk">בדוק</button><div class="exp"></div>`;
      $$('.up', el).forEach(b => b.onclick = () => { const k = +b.closest('li').dataset.k; if (k > 0) { [items[k - 1], items[k]] = [items[k], items[k - 1]]; draw(); } });
      $$('.down', el).forEach(b => b.onclick = () => { const k = +b.closest('li').dataset.k; if (k < items.length - 1) { [items[k + 1], items[k]] = [items[k], items[k + 1]]; draw(); } });
      $('.chk', el).onclick = () => {
        let ok = true; $$('li', el).forEach((li, k) => { const r = items[k].i === k; ok &&= r; li.classList.add(r ? 'right' : 'wrong'); });
        $('.exp', el).innerHTML = `<div class="explain">${ok ? '✅ מושלם!' : '❌ עוד לא. הסדר הנכון: ' + it.items.map((t, i) => `${i + 1}. ${esc(t)}`).join(' ← ')}<div class="md">${md(it.explain)}</div></div>`; mark(ok);
      };
    };
    draw();
  } else if (it.type === 'fill') {
    el.innerHTML = `<span class="pill">✍️ השלם</span><div class="md">${md(it.prompt)}</div><div class="row gap" style="margin-top:8px"><input type="text" dir="ltr" placeholder="התשובה שלך"><button class="btn sm primary">בדוק</button></div><div class="exp"></div>`;
    const go = () => {
      const v = norm($('input', el).value); const ok = [it.answer, ...(it.accept || [])].some(a => norm(a) === v);
      $('.exp', el).innerHTML = `<div class="explain">${ok ? '✅ נכון!' : `❌ התשובה: <code>${esc(it.answer)}</code>`}<div class="md">${md(it.explain)}</div></div>`; highlight(el); mark(ok);
    };
    $('button', el).onclick = go; $('input', el).onkeydown = e => { if (e.key === 'Enter') go(); };
  }
  highlight(el);
}
const inlineMd = s => md(s).replace(/^\s*<p>/, '').replace(/<\/p>\s*$/, '');

function renderTasks(data, us) {
  const el = $('#tasks');
  el.innerHTML = (data.tasks || []).map((t, i) => `
    <details class="task" data-i="${i}">
      <summary><input type="checkbox" class="done" ${us.tasksDone[i] ? 'checked' : ''} onclick="event.stopPropagation()" title="סיימתי">
        <span style="flex:1">${esc(t.title)}</span><span class="pill ${t.level === 'קל' ? 'good' : t.level === 'קשה' ? 'bad' : 'warn'}">${esc(t.level || '')}</span></summary>
      <div class="md">${md(t.desc)}</div>
      <div class="hints"></div>
      <div class="row gap wrap" style="margin-top:10px">
        ${(t.hints || []).length ? '<button class="btn sm hint">💡 רמז</button>' : ''}
        <button class="btn sm sol">👀 פתרון</button>
        <button class="btn sm submit">🧑‍🏫 שלח למורה לבדיקה</button>
      </div>
      <div class="subbox hidden" style="margin-top:10px"><textarea rows="6" dir="ltr" placeholder="הדבק כאן את הפתרון / הקוד שלך"></textarea>
        <button class="btn sm primary send" style="margin-top:6px">בדוק לי</button><div class="fb"></div></div>
      <div class="solution hidden" style="margin-top:10px"></div>
      ${t.source ? `<div class="muted small" style="margin-top:8px">מקור: ${esc(t.source)}</div>` : ''}
    </details>`).join('');
  $$('details.task', el).forEach(d => {
    const t = data.tasks[+d.dataset.i]; let h = 0;
    $('.done', d).onchange = e => { us.tasksDone[d.dataset.i] = e.target.checked; save(); toast(e.target.checked ? 'כל הכבוד! 💪' : 'סומן כלא גמור'); };
    $('.hint', d) && ($('.hint', d).onclick = e => {
      if (h < t.hints.length) { $('.hints', d).insertAdjacentHTML('beforeend', `<div class="explain">💡 ${md(t.hints[h])}</div>`); h++; }
      if (h >= t.hints.length) e.target.disabled = true;
    });
    $('.sol', d).onclick = () => {
      const s = $('.solution', d);
      if (s.classList.contains('hidden') && !confirm('בטוח? הכי טוב לנסות לבד קודם 🙂')) return;
      s.innerHTML = `<div class="explain"><b>פתרון:</b><div class="md">${md(t.solution)}</div></div>`; s.classList.toggle('hidden'); highlight(s);
    };
    $('.submit', d).onclick = () => $('.subbox', d).classList.toggle('hidden');
    $('.send', d).onclick = async () => {
      const ans = $('textarea', d).value.trim(); if (!ans) return;
      const fb = $('.fb', d); fb.innerHTML = '<div class="explain typing">המורה בודק</div>';
      const r = await bridgeGrade({ kind: 'task', unit: data.title, question: t.desc, model: t.solution, answer: ans });
      fb.innerHTML = r ? `<div class="explain"><b>ציון: ${r.score}/100</b><div class="md">${md(r.feedback)}</div></div>` : bridgeOfflineHTML();
      highlight(fb);
      if (r && r.score >= 80) { $('.done', d).checked = true; us.tasksDone[d.dataset.i] = true; save(); }
    };
  });
}

// ---------- TEACH-BACK ("explain it to a recruit") ----------
function renderTeach(data, us) {
  const el = $('#teach'); const pts = data.points || [];
  el.innerHTML = `<div class="row wrap gap"><div class="ic green" style="width:52px;height:52px;border-radius:14px;display:grid;place-items:center;font-size:1.6rem">🎖️</div>
      <div style="flex:1;min-width:200px"><h2 style="margin:0">תסביר לטירון</h2>
      <div class="muted small">טירון חדש שלא יודע כלום על תכנות שואל אותך: "${esc(data.title)}, מה זה בכלל?" תסביר לו במילים שלך, בלי להעתיק.</div></div>
      ${us.teach ? `<span class="pill ${us.teach.score >= PASS ? 'good' : 'warn'}">ההסבר הכי טוב שלך: ${us.teach.score}</span>` : ''}</div>
    <textarea id="teachText" rows="5" placeholder="תכתוב כאילו אתה מדבר אליו..." style="margin-top:14px"></textarea>
    <div class="row gap wrap" style="margin-top:10px"><button class="btn primary sm" id="teachSend">בדוק את ההסבר שלי</button>
      <span class="muted small">המורה בודק אם ההסבר נכון ומכסה את הנקודות של היחידה. כשהמורה לא מחובר, בודקים לבד.</span></div>
    <div id="teachFb"></div>`;
  const done = score => {
    us.teach = { score: Math.max(us.teach?.score || 0, score), last: score, at: Date.now() };
    const mt = Object.entries(us.modeTime || {}).sort((a, b) => b[1] - a[1])[0];
    if (mt && mt[1] > 30) { const ev = state.evidence[mt[0]] ||= { sum: 0, n: 0 }; ev.sum += score; ev.n += 1; }
    save();
  };
  $('#teachSend').onclick = async () => {
    const ans = $('#teachText').value.trim(); if (ans.length < 30) return toast('תכתוב קצת יותר, משפט או שניים');
    const fb = $('#teachFb'); fb.innerHTML = '<div class="explain typing">הטירון מקשיב</div>';
    const r = await bridgeGrade({ kind: 'teach', unit: data.title,
      question: `התלמיד מסביר לטירון שלא יודע כלום את הנושא "${data.title}". תבדוק שההסבר נכון, פשוט ומכסה את הנקודות. משוב קצר, ובסוף שאלה אחת שטירון היה שואל.`,
      model: pts.join('\n'), answer: ans });
    if (r) { done(r.score); fb.innerHTML = `<div class="explain"><b>ציון: ${r.score}/100</b><div class="md">${md(r.feedback)}</div></div>`; return; }
    if (!pts.length) { fb.innerHTML = bridgeOfflineHTML(); return; }
    fb.innerHTML = `<div class="explain"><b>המורה לא מחובר, אז בודקים לבד.</b> סמן כל נקודה שההסבר שלך באמת מכסה:
      <ul class="check-list">${pts.map(p => `<li><label><input type="checkbox"><span>${esc(p)}</span></label></li>`).join('')}</ul>
      <button class="btn sm primary" id="selfDone">סיימתי לבדוק</button></div>`;
    $('#selfDone').onclick = () => {
      const n = $$('#teachFb input:checked').length; const s = pct(n, pts.length); done(s);
      fb.innerHTML = `<div class="explain"><b>כיסית ${n} מתוך ${pts.length} נקודות (${s}).</b> ${s >= PASS ? 'הטירון הבין 💪' : 'תוסיף את מה שחסר ותנסה שוב.'}</div>`;
    };
  };
}

// ---------- QUIZ ENGINE (unit quiz + exams) ----------
function runQuiz({ title, subtitle, items, onDone, timed }) {
  let i = 0; const results = []; const t0 = Date.now();
  const app = setView(`<div class="muted small">${subtitle || ''}</div><h1>${esc(title)}</h1>
    <div class="row gap"><div class="progress" style="flex:1"><i id="qbar" style="width:0"></i></div><span id="qcount" class="muted small"></span>${timed ? '<span id="qtime" class="pill">00:00</span>' : ''}</div>
    <section class="card" id="qcard" style="margin-top:14px"></section>`);
  let timer = null;
  if (timed) { timer = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); const e = $('#qtime'); if (e) e.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }, 1000); leaveHook = () => clearInterval(timer); }
  const show = () => {
    $('#qbar').style.width = pct(i, items.length) + '%'; $('#qcount').textContent = `${i + 1}/${items.length}`;
    const q = items[i]; const card = $('#qcard');
    const nextBtn = `<button class="btn primary hidden" id="qnext">${i + 1 < items.length ? 'הבא ←' : 'לסיום ←'}</button>`;
    const record = (score, extra = {}) => { results.push({ q, score, ...extra }); $('#qnext').classList.remove('hidden'); };
    if (q.type === 'open') {
      card.innerHTML = `<span class="pill">✍️ שאלה פתוחה</span>${q._unit ? ` <span class="pill">${esc(q._unit)}</span>` : ''}<div class="md">${md(q.q)}</div>
        <textarea rows="5" placeholder="תענה במילים שלך..."></textarea>
        <div class="row gap wrap" style="margin-top:8px"><button class="btn sm primary" id="selfchk">הצג תשובה לדוגמה</button><button class="btn sm" id="aichk">🧑‍🏫 שהמורה יבדוק</button></div>
        <div id="fb"></div>${nextBtn}`;
      const ta = $('textarea', card);
      $('#selfchk').onclick = () => {
        const ans = ta.value; const kws = q.keywords || [];
        const hit = kws.filter(k => norm(ans).includes(norm(k)));
        $('#fb').innerHTML = `<div class="explain"><b>תשובה לדוגמה:</b><div class="md">${md(q.model)}</div>
          ${kws.length ? `<div class="small">מושגי מפתח: ${kws.map(k => `<span class="kw ${hit.includes(k) ? 'hit' : 'miss'}">${esc(k)}</span>`).join('')}</div>` : ''}
          <div style="margin-top:8px"><b>איך ענית?</b> <button class="btn sm" data-s="100">צדקתי ✅</button> <button class="btn sm" data-s="50">חלקית 🟡</button> <button class="btn sm" data-s="0">פספסתי ❌</button></div></div>`;
        highlight(card);
        $$('#fb [data-s]').forEach(b => b.onclick = () => { $$('#fb [data-s]').forEach(x => x.disabled = true); b.classList.add('primary'); record(+b.dataset.s, { answer: ans }); });
      };
      $('#aichk').onclick = async () => {
        const ans = ta.value.trim(); if (!ans) return;
        $('#fb').innerHTML = '<div class="explain typing">המורה בודק</div>';
        const r = await bridgeGrade({ kind: 'open', question: q.q, model: q.model, keywords: q.keywords, answer: ans });
        if (!r) { $('#fb').innerHTML = bridgeOfflineHTML() ; return; }
        $('#fb').innerHTML = `<div class="explain"><b>ציון: ${r.score}/100</b><div class="md">${md(r.feedback)}</div><hr class="sep"><b>תשובה לדוגמה:</b><div class="md">${md(q.model)}</div></div>`;
        highlight(card); $('#aichk').disabled = $('#selfchk').disabled = true; record(r.score, { answer: ans });
      };
    } else {
      const isTF = q.type === 'tf';
      const options = isTF ? ['נכון', 'לא נכון'] : q.options;
      const answer = isTF ? (q.answer ? 0 : 1) : q.answer;
      card.innerHTML = `<span class="pill">${isTF ? '⚖️ נכון / לא נכון' : '🔘 אמריקאית'}</span>${q._unit ? ` <span class="pill">${esc(q._unit)}</span>` : ''}<div class="md">${md(q.q)}</div>
        <div class="opts">${options.map((o, k) => `<button class="opt" data-k="${k}">${inlineMd(o)}</button>`).join('')}</div><div id="fb"></div>${nextBtn}`;
      $$('.opt', card).forEach(b => b.onclick = () => {
        const ok = +b.dataset.k === answer;
        $$('.opt', card).forEach((x, k) => { x.disabled = true; if (k === answer) x.classList.add('right'); });
        if (!ok) b.classList.add('wrong');
        $('#fb').innerHTML = `<div class="explain">${ok ? '✅ נכון!' : '❌ לא נכון.'}<div class="md">${md(q.explain)}</div></div>`; highlight(card);
        record(ok ? 100 : 0);
      });
    }
    highlight(card);
    $('#qnext').onclick = () => { i++; if (i < items.length) show(); else end(); };
  };
  const end = () => {
    if (timer) clearInterval(timer);
    const score = Math.round(results.reduce((s, r) => s + r.score, 0) / Math.max(1, results.length));
    const wrong = results.filter(r => r.score < 100);
    const secs = Math.round((Date.now() - t0) / 1000);
    touchStreak();
    const extraHTML = onDone(score, results, secs) || '';
    setView(`<section class="card center"><div class="big-emoji">${score >= 90 ? '🏆' : score >= PASS ? '🎉' : '💪'}</div>
      <h1>${score}%</h1><p class="muted">${score >= PASS ? 'עברת!' : `ציון המעבר הוא ${PASS}%. עוד סיבוב קטן ואתה שם.`} · ${Math.floor(secs / 60)} דק׳ ${secs % 60} שנ׳</p>${extraHTML}</section>
      ${wrong.length ? `<section class="card"><h2>מה כדאי לחזור עליו</h2>${wrong.map(r => `<div class="q"><div class="md">${md(r.q.q)}</div>${r.q._unitId ? `<a class="small" href="#/unit/${r.q._unitId}">← חזרה ליחידה: ${esc(r.q._unit)}</a>` : ''}<div class="explain small"><div class="md">${md(r.q.explain || r.q.model || '')}</div></div></div>`).join('')}</section>` : ''}`);
  };
  show();
}

route(/^\/quiz\/(\w+)$/, async (id) => {
  if (!ensureCourseOf(id)) return (location.hash = '#/map');
  const data = await loadUnit(id); if (!data) return (location.hash = '#/unit/' + id);
  currentUnit = findUnit(id);
  const items = shuffle(data.quiz || []);
  if (!items.length) { setView(`<section class="card center"><h2>אין עדיין שאלות במבחן של השיעור הזה</h2><a class="btn" href="#/unit/${id}">חזרה לשיעור</a></section>`); return; }
  runQuiz({
    title: 'מבחן: ' + data.title, subtitle: 'מבחן יחידה', items,
    onDone(score, results, secs) {
      logAttempt({ kind: 'unit', ref: id, title: data.title, score, total: results.length, secs });
      const us = unitState(id); const prevBest = us.quiz?.best ?? 0;
      us.quiz = { best: Math.max(prevBest, score), last: score, attempts: (us.quiz?.attempts || 0) + 1, at: Date.now() };
      // attribute to the mode used most in this unit
      const mt = Object.entries(us.modeTime || {}).sort((a, b) => b[1] - a[1])[0];
      if (mt && mt[1] > 30) { const ev = state.evidence[mt[0]] ||= { sum: 0, n: 0 }; ev.sum += score; ev.n += 1; }
      // seed review cards
      (data.modes?.flashcards || []).forEach((c, i) => { const k = id + '#' + i; state.cards[k] ||= { box: 0, due: Date.now() }; });
      save();
      const nx = nextUnit();
      return `<div class="row gap wrap" style="justify-content:center">
        <a class="btn" href="#/unit/${id}">חזרה ליחידה</a><button class="btn" onclick="router()">לנסות שוב</button>
        ${score >= PASS && nx ? `<a class="btn primary" href="#/unit/${nx.id}">ליחידה הבאה ←</a>` : ''}</div>
        ${mt ? `<p class="muted small" style="margin-top:12px">למדת בעיקר דרך ${MODES[mt[0]].icon} ${MODES[mt[0]].label}. התוצאה נכנסת לפרופיל הלמידה שלך.</p>` : ''}`;
    },
  });
});

// ---------- EXAMS ----------
const fmtWhen = t => new Date(t).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtSecs = s => s == null ? '' : s >= 60 ? `${Math.round(s / 60)} דק׳` : `${s} שנ׳`;
const KIND_LABEL = { unit: 'מבחן יחידה', part: 'מבחן פרק', final: 'מבחן מסכם' };
function attemptsTable(rows, withCourse) {
  if (!rows.length) return '<p class="muted">עוד אין ניסיונות.</p>';
  const cName = id => COURSES.find(c => c.id === id)?.data.title || '';
  return `<div class="table-wrap"><table class="data"><thead><tr><th>מתי</th>${withCourse ? '<th>קורס</th>' : ''}<th>מבחן</th><th>ציון</th><th>זמן</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td class="small">${fmtWhen(r.taken_at)}</td>${withCourse ? `<td class="small">${esc(cName(r.course_id))}</td>` : ''}<td>${KIND_LABEL[r.kind] || ''}: ${esc(r.title)}</td>
      <td><span class="pill ${r.score >= PASS ? 'good' : 'warn'}">${r.score}%</span></td><td class="small muted">${fmtSecs(r.secs)}</td></tr>`).join('')}</tbody></table></div>`;
}
route(/^\/exams$/, async () => {
  const fe = state.exams[finalKey()];
  setView(`<h1>מבחנים</h1><p class="muted">בסוף כל פרק יש מבחן פרק עם שעון, ובסוף הקורס מבחן מסכם. אפשר לגשת לכל מבחן כמה פעמים שרוצים, וכל הציונים נשמרים ומגיעים למפקד. אחרי המבחן תקבל רשימה של שיעורים לחזור עליהם.</p>
    <div class="grid grid-2">${CURR.parts.map(p => { const e = state.exams[p.id]; return `<a class="card" href="#/exam/${p.id}"><div class="row gap"><span class="part-icon">${p.icon}</span><h3 style="margin:0;flex:1">פרק ${p.id}: ${esc(p.title)}</h3>${e ? `<span class="pill ${e.best >= PASS ? 'good' : 'warn'}">${e.best}%</span>` : ''}</div>${e ? `<div class="muted small">${e.attempts} ניסיונות · אחרון ${e.last}%</div>` : ''}</a>`; }).join('')}
    <a class="card hero" href="#/exam/ALL"><div class="row gap"><h3 style="margin:0;flex:1">🏁 מבחן מסכם: כל הקורס</h3>${fe ? `<span class="pill ${fe.best >= PASS ? 'good' : 'warn'}">${fe.best}%</span>` : ''}</div><div class="muted">30 שאלות מכל הפרקים</div></a></div>
    <section class="card" style="margin-top:16px"><h2>📜 כל הציונים שלי בקורס</h2><div id="myAtt" class="muted">טוען...</div></section>`);
  const { data, error } = await sb.from('exam_attempts').select('*').eq('user_id', ME.id).eq('course_id', COURSE_ID).order('taken_at', { ascending: false }).limit(200);
  const box = $('#myAtt'); if (box) { box.classList.remove('muted'); box.innerHTML = error ? 'לא הצלחתי לטעון.' : attemptsTable(data || []); }
});
route(/^\/exam\/(\w+)$/, async (pid) => {
  const parts = pid === 'ALL' ? CURR.parts : CURR.parts.filter(p => p.id === pid);
  if (!parts.length) return (location.hash = '#/exams');
  setView('<p class="muted">טוען שאלות...</p>');
  const pool = [];
  await loadUnits(parts.flatMap(p => p.units.map(u => u.id)));
  for (const p of parts) for (const u of p.units) {
    const d = await loadUnit(u.id); if (!d) continue;
    const tag = q => ({ ...q, _unit: u.title, _unitId: u.id });
    pool.push(...(d.exam || []).map(q => ({ ...tag(q), _w: 2 })), ...(d.quiz || []).filter(q => q.type !== 'open').map(q => ({ ...tag(q), _w: 1 })));
  }
  if (!pool.length) { setView('<section class="card center"><h2>אין עדיין שאלות לפרק הזה</h2><a class="btn" href="#/exams">חזרה</a></section>'); return; }
  const n = pid === 'ALL' ? 30 : 15;
  const items = shuffle(pool).sort((a, b) => b._w - a._w + (Math.random() - .5)).slice(0, n);
  const title = pid === 'ALL' ? `מבחן מסכם: ${CURR.title}` : `מבחן פרק ${pid}: ${parts[0].title}`;
  runQuiz({
    title, subtitle: 'מבחן', items: shuffle(items), timed: true,
    onDone(score, results, secs) {
      const key = pid === 'ALL' ? finalKey() : pid;
      logAttempt(pid === 'ALL' ? { kind: 'final', ref: String(COURSE_ID), title: CURR.title, score, total: results.length, secs }
        : { kind: 'part', ref: pid, title: parts[0].title, score, total: results.length, secs });
      const e = state.exams[key] || { best: 0, attempts: 0 };
      state.exams[key] = { best: Math.max(e.best, score), last: score, attempts: e.attempts + 1, at: Date.now() }; save();
      const byUnit = {};
      results.forEach(r => { const k = r.q._unitId; (byUnit[k] ||= { t: r.q._unit, s: 0, n: 0 }); byUnit[k].s += r.score; byUnit[k].n++; });
      const weak = Object.entries(byUnit).map(([id, v]) => ({ id, t: v.t, p: Math.round(v.s / v.n) })).filter(x => x.p < PASS).sort((a, b) => a.p - b.p);
      const again = `<div class="row gap wrap" style="justify-content:center;margin:10px 0"><button class="btn primary" onclick="router()">לנסות שוב</button><a class="btn" href="#/exams">לכל המבחנים</a></div>`;
      return again + (weak.length ? `<h3>יחידות לחיזוק</h3><div class="grid">${weak.map(w => `<a href="#/unit/${w.id}" class="row gap"><span style="flex:1">${esc(w.t)}</span><span class="pill bad">${w.p}%</span></a>`).join('')}</div>` : '<p>אין אף יחידה חלשה. מעולה! 🔥</p>');
    },
  });
});

// ---------- REVIEW (Leitner flashcards) ----------
function dueCardIds() { const now = Date.now(); return Object.entries(state.cards).filter(([, c]) => c.due <= now).map(([k]) => k); }
route(/^\/review$/, async () => {
  // also seed cards from units visited
  await loadUnits(Object.keys(state.units).filter(id => findUnit(id)));
  for (const [id, u] of Object.entries(state.units)) if (u.visited) {
    const d = await loadUnit(id); (d?.modes?.flashcards || []).forEach((c, i) => { state.cards[id + '#' + i] ||= { box: 0, due: Date.now() }; });
  }
  save();
  const due = shuffle(dueCardIds()).slice(0, 20);
  if (!due.length) {
    setView(`<section class="card center"><div class="big-emoji">✨</div><h2>אין כרטיסיות לחזרה כרגע</h2><p class="muted">${Object.keys(state.cards).length ? 'חזרת על הכל. תחזור מחר.' : 'כרטיסיות נכנסות לכאן מכל יחידה שאתה לומד.'}</p><a class="btn primary" href="#/">לדף הבית</a></section>`);
    return;
  }
  let i = 0, known = 0;
  const show = async () => {
    if (i >= due.length) { touchStreak(); setView(`<section class="card center"><div class="big-emoji">🧠</div><h2>סיימת חזרה!</h2><p>ידעת ${known} מתוך ${due.length}</p><a class="btn primary" href="#/">לדף הבית</a></section>`); return; }
    const k = due[i]; const [uid, ci] = k.split('#'); const d = await loadUnit(uid); const c = d?.modes?.flashcards?.[+ci];
    if (!c) { delete state.cards[k]; i++; return show(); }
    const app = setView(`<div class="muted small">חזרה יומית · ${i + 1}/${due.length} · ${esc(findUnit(uid)?.title || '')}</div>
      <div class="progress" style="margin:8px 0 16px"><i style="width:${pct(i, due.length)}%"></i></div>
      ${flashHTML(c)}<div class="row gap hidden" id="rate" style="justify-content:center;margin-top:16px">
      <button class="btn" id="no">❌ לא ידעתי</button><button class="btn primary" id="yes">✅ ידעתי</button></div>
      <p class="muted small center" id="tip">לחץ על הכרטיסייה כדי לראות את התשובה</p>`);
    const f = $('.flash', app); f.style.height = '260px';
    f.onclick = () => { f.classList.toggle('flipped'); $('#rate').classList.remove('hidden'); $('#tip').classList.add('hidden'); };
    const rate = ok => { const s = state.cards[k]; s.box = ok ? Math.min(s.box + 1, LEITNER_DAYS.length - 1) : 0; s.due = Date.now() + LEITNER_DAYS[s.box] * 864e5 + (ok ? 0 : 60e3); if (ok) known++; save(); i++; show(); };
    $('#yes').onclick = () => rate(true); $('#no').onclick = () => rate(false);
  };
  show();
});

// ---------- PROFILE ----------
route(/^\/profile(?:\?(\w+))?$/, (flag) => {
  if (!state.profile) return (location.hash = '#/onboarding');
  const sc = styleScores(); const ranked = rankedModes(); const p = state.profile;
  const o = overall();
  const sv = q => ONB.survey.find(x => x.id === q)?.options[p.survey[q]] ?? '';
  const exp = p.experiment || {};
  setView(`
    ${flag === 'new' ? `<section class="card hero"><div class="big-emoji">🎯</div><h1>הפרופיל שלך מוכן</h1><p>הדרך שהכי עובדת לך כרגע: <b>${MODES[ranked[0]].icon} ${MODES[ranked[0]].label}</b>, ואחריה ${MODES[ranked[1]].icon} ${MODES[ranked[1]].label}. כל שיעור ייפתח אוטומטית בדרך הזאת (מסומנת ב-★), ואתה תמיד יכול לעבור לדרך אחרת. הפרופיל מתעדכן לבד: אחרי כל מבחן יחידה המערכת בודקת באיזו דרך למדת ואיך הצלחת.</p><a class="btn accent" href="#/unit/${nextUnit()?.id || 'u01'}">להתחיל את השיעור הראשון ←</a></section>` : '<h1>הפרופיל שלי</h1>'}
    <div class="grid grid-2" style="margin-top:16px">
      <section class="card"><h2>איך אני לומד</h2><div class="bar-chart">${ranked.map(m => `<div class="bar-row"><span>${MODES[m].icon} ${MODES[m].label}</span><div class="bar"><i style="width:${sc[m]}%"></i></div><b>${sc[m]}</b></div>`).join('')}</div>
        <p class="muted small">משקלל: מה ענית בשאלון, כמה למדת בכל שיעורון (בלי מה שידעת מראש), מה נשאר בזיכרון בסוף, ואיך אתה מצליח במבחני יחידה ובהסברים לטירון לפי הדרך שבה למדת.</p></section>
      <section class="card"><h2>ניסוי הלמידה</h2>${Object.entries(exp).map(([m, r]) => `<div class="row gap" style="margin:4px 0"><span style="flex:1">${MODES[m].icon} ${MODES[m].label}</span><span class="pill ${r.correct === r.total ? 'good' : 'warn'}">${r.correct}/${r.total}</span><span>${'⭐'.repeat(r.clarity)}</span>${r.pre ? '<span class="pill" title="ענית נכון כבר בניחוש">ידעת מראש</span>' : ''}${r.recall != null ? `<span class="pill ${r.recall ? 'good' : 'bad'}" title="בדיקת הזיכרון בסוף">זיכרון ${r.recall ? '✓' : '✗'}</span>` : ''}</div>`).join('')}
        <p class="small"><b>ניסיון:</b> ${esc(sv('level'))}<br><b>מטרה:</b> ${esc(sv('goal'))}<br><b>זמן ביום:</b> ${esc(sv('time'))}</p>
        <a class="btn sm" href="#/onboarding">לעשות את האבחון מחדש</a></section>
      <section class="card"><h2>התקדמות</h2><p><b>${o.done}</b> מתוך ${o.total} יחידות הושלמו · 🔥 ${state.streak.count} ימים ברצף</p>
        <div class="progress"><i style="width:${o.pct}%"></i></div>
        <p class="small">${Object.entries(state.exams).map(([k, e]) => `מבחן ${k.startsWith('ALL') ? 'מסכם' : 'פרק ' + k}: ${e.best}%`).join(' · ') || 'עוד לא עשית מבחני פרק'}</p></section>
      <section class="card"><h2>החשבון שלי</h2>
        <p class="small"><b>שם:</b> ${esc(ME.full_name || '')}<br><b>מייל:</b> <span dir="ltr">${esc(ME.email || '')}</span><br><b>תפקיד:</b> ${ROLE_LABEL[ME.role]}<br><b>קבוצה:</b> <span id="myGroup">${ME.group_id ? '...' : 'עוד לא שויכת'}</span></p>
        <p class="muted small">ההתקדמות נשמרת בשרת, אז אפשר להמשיך מכל מחשב או טלפון.</p></section>
      <section class="card"><h2>הגדרות</h2>
        <label class="small">ערכת צבעים</label>
        <div class="row gap-s" style="margin:6px 0 12px">${[['dark', 'כהה (חלל)'], ['light', 'בהיר']].map(([v, l]) => `<button class="btn sm ${(state.settings.theme === 'light' ? 'light' : 'dark') === v ? 'primary' : ''}" data-theme="${v}">${l}</button>`).join('')}</div>
        <label class="small">כתובת המורה (גשר Claude Code במחשב שלך)</label>
        <div class="row gap-s" style="margin:6px 0 12px"><input type="text" id="bridgeUrl" dir="ltr" value="${esc(state.settings.bridge)}"><button class="btn sm" id="bridgeSave">שמור</button></div>
        <label class="small">גיבוי והעברת התקדמות בין מכשירים</label>
        <div class="row gap-s wrap" style="margin-top:6px"><button class="btn sm" id="exp">⬇️ ייצוא</button><label class="btn sm">⬆️ ייבוא<input type="file" id="imp" accept=".json" hidden></label><button class="btn sm" id="reset" style="color:var(--bad)">איפוס</button></div>
      </section>
    </div>`);
  if (ME.group_id) sb.from('groups').select('name').eq('id', ME.group_id).maybeSingle().then(({ data }) => { const g = $('#myGroup'); if (g) g.textContent = data?.name || '—'; });
  $$('button[data-theme]').forEach(b => b.onclick = () => { state.settings.theme = b.dataset.theme; save(); applyTheme(); router(); });
  $('#bridgeSave').onclick = () => { state.settings.bridge = $('#bridgeUrl').value.trim().replace(/\/$/, ''); save(); checkBridge(); toast('נשמר'); };
  $('#exp').onclick = () => {
    const blob = new Blob([JSON.stringify(state, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `fullstack-progress-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  };
  $('#imp').onchange = async e => { try { const s = JSON.parse(await e.target.files[0].text()); state = Object.assign(defaultState(), s); save(); toast('ההתקדמות יובאה ✅'); router(); } catch (err) { toast('קובץ לא תקין'); } };
  $('#reset').onclick = () => { if (confirm('למחוק את כל ההתקדמות? אי אפשר לבטל.')) { state = defaultState(); save(); location.hash = '#/'; } };
});

function applyTheme() { document.documentElement.setAttribute('data-theme', state.settings.theme === 'light' ? 'light' : 'dark'); }

// ---------- CHAT (bridge to local Claude Code) ----------
let bridgeOnline = false, chatBusy = false;
async function checkBridge() {
  try {
    const r = await fetch(state.settings.bridge + '/health', { signal: AbortSignal.timeout(2500) });
    bridgeOnline = r.ok;
  } catch (e) { bridgeOnline = false; }
  const d = $('#chatStatus'); d.className = 'dot ' + (bridgeOnline ? 'on' : 'off'); d.title = bridgeOnline ? 'המורה מחובר' : 'המורה לא מחובר';
  return bridgeOnline;
}
function bridgeOfflineHTML() {
  return `<div class="explain small">🔌 <b>המורה לא מחובר.</b> הצ'אט והבדיקה האוטומטית רצים דרך Claude Code במחשב שלך. כדי להפעיל: לחיצה כפולה על <code>start-teacher.bat</code> בתיקייה <code>learning-platform/bridge</code>. מהטלפון זה לא יעבוד, רק מהמחשב.</div>`;
}
async function bridgeGrade(payload) {
  if (!(await checkBridge())) return null;
  try {
    const r = await fetch(state.settings.bridge + '/grade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (!r.ok) return null; return await r.json();
  } catch (e) { return null; }
}
function updateChatContext() {
  const c = $('#chatCtx'); if (!c) return;
  c.textContent = currentUnit && location.hash.includes(currentUnit.id) ? `· ${currentUnit.title}` : '';
}
// Claude (through the bridge on Omer's PC) only for the admin when the bridge runs; everyone else gets the lesson assistant
const useClaude = () => ME?.role === 'admin' && bridgeOnline;
function drawChat() {
  const log = $('#chatLog');
  const intro = useClaude()
    ? 'שאל אותי כל שאלה על החומר. אני רואה באיזו יחידה אתה נמצא ומכיר את כל חומר הקורס.'
    : 'שאל אותי כל שאלה על החומר, ואמצא לך את התשובה מתוך השיעורים שפתוחים לך. <span id="kbState" class="muted"></span>';
  if (!state.chat.length) log.innerHTML = `<div class="msg sys">${intro}</div>`;
  else log.innerHTML = state.chat.map(m => `<div class="msg ${m.role === 'user' ? 'me' : 'bot'}">${m.role === 'user' ? esc(m.content).replace(/\n/g, '<br>') : `<div class="md">${md(m.content)}</div>`}</div>`).join('') +
    (useClaude() ? '' : `<div class="msg sys small"><span id="kbState" class="muted"></span></div>`);
  kbStatus();
  highlight(log); log.scrollTop = log.scrollHeight;
}
async function openChat(prefill) {
  $('#chat').classList.remove('hidden'); if (ME?.role === 'admin') await checkBridge();
  const d = $('#chatStatus');
  if (!useClaude()) { d.className = 'dot on'; d.title = 'עונה מתוך השיעורים'; kbLoadModel(); kbLoad().catch(() => {}); }
  drawChat();
  if (prefill) { $('#chatInput').value = prefill; $('#chatInput').focus(); }
}
async function sendChat(text) {
  if (chatBusy || !text.trim()) return;
  if (ME?.role === 'admin') await checkBridge();
  if (!useClaude()) {
    chatBusy = true;
    state.chat.push({ role: 'user', content: text }); save(); drawChat();
    $('#chatLog').insertAdjacentHTML('beforeend', '<div class="msg bot typing" id="typing">מחפש בחומר</div>'); $('#chatLog').scrollTop = 1e9;
    state.chat.push({ role: 'assistant', content: await assistantAnswer(text) });
    chatBusy = false; save(); drawChat();
    return;
  }
  chatBusy = true;
  state.chat.push({ role: 'user', content: text }); save(); drawChat();
  $('#chatLog').insertAdjacentHTML('beforeend', '<div class="msg bot typing" id="typing">חושב</div>'); $('#chatLog').scrollTop = 1e9;
  const unit = currentUnit && location.hash.includes(currentUnit.id) ? currentUnit : null;
  try {
    const r = await fetch(state.settings.bridge + '/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: state.chat.slice(-12),
        unit: unit ? { id: unit.id, title: unit.title, sources: unit.sources, mode: currentMode && MODES[currentMode]?.label } : null,
        style: state.profile ? rankedModes().slice(0, 2).map(m => MODES[m].label) : [],
      }),
    });
    const j = await r.json();
    state.chat.push({ role: 'assistant', content: j.reply || ('שגיאה: ' + (j.error || r.status)) });
  } catch (e) { state.chat.push({ role: 'assistant', content: 'לא הצלחתי להגיע למורה. בדוק שהגשר רץ.' }); }
  chatBusy = false; save(); drawChat();
}
$('#chatFab').onclick = () => $('#chat').classList.contains('hidden') ? openChat() : $('#chat').classList.add('hidden');
$('#chatClose').onclick = () => $('#chat').classList.add('hidden');
$('#chatClear').onclick = () => { state.chat = []; save(); drawChat(); };
$('#chatForm').onsubmit = e => { e.preventDefault(); const v = $('#chatInput').value; $('#chatInput').value = ''; sendChat(v); };
$('#chatInput').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chatForm').requestSubmit(); } };

// ---------- ACCOUNT: Supabase auth, profile, server progress ----------
const ROLE_LABEL = { admin: 'מנהל', instructor: 'מפקד', trainee: 'חניך' };
function drawUserBar() {
  const nav = $('.nav'); if (!nav) return;
  $$('.nav [data-extra]').forEach(a => a.remove());
  if (ME?.approved && ME.role === 'admin') nav.insertAdjacentHTML('beforeend', '<a href="#/admin" data-extra>ניהול</a><a href="#/edit" data-extra>עריכת תוכן</a>');
  if (ME?.approved && (ME.role === 'instructor' || ME.role === 'admin')) nav.insertAdjacentHTML('beforeend', '<a href="#/team" data-extra>החניכים</a>');
  $$('.nav a').forEach(a => a.classList.toggle('hidden', !ME?.approved && !a.dataset.extra));
  let ub = $('#userBar');
  if (!ub) { $('.topbar').insertAdjacentHTML('beforeend', '<div id="userBar" class="row gap-s"></div>'); ub = $('#userBar'); }
  ub.innerHTML = ME ? `<span class="pill ${ME.role === 'admin' ? 'green' : 'blue'}" title="${esc(ME.email || '')}">${esc(ME.full_name || ME.email || '')} · ${ROLE_LABEL[ME.role] || ''}</span>
    <button class="btn sm ghost" id="logout">יציאה</button>` : '';
  if ($('#logout')) $('#logout').onclick = async () => { await sb.auth.signOut(); location.hash = '#/'; location.reload(); };
}

function renderLogin(mode = 'in', msg = '') {
  $('#chatFab').classList.add('hidden');
  const app = setView(`
    <div class="hero-wrap">
      <div>
        <div class="eyebrow">● מהביט הראשון ועד Docker</div>
        <h1>לומדים לתכנת בידיים, לא רק מהמצגת</h1>
        <p class="lead">שיעורים קצרים לפי הסדר של הקורס, משימות, תרגול ומבחנים, מותאמים לדרך שבה אתה לומד. הגישה לחניכים ולסגל בלבד.</p>
      </div>
      <section class="card">
        <div class="tabs"><button class="tab ${mode === 'in' ? 'active' : ''}" data-mode="in">כניסה</button><button class="tab ${mode === 'up' ? 'active' : ''}" data-mode="up">הרשמה</button></div>
        <form id="authForm" class="grid" style="gap:12px">
          ${mode === 'up' ? '<label class="small">שם מלא<input type="text" name="name" autocomplete="name" required maxlength="80"></label>' : ''}
          <label class="small">מייל<input type="text" name="email" dir="ltr" autocomplete="email" inputmode="email" required></label>
          <label class="small">סיסמה<input type="password" name="password" dir="ltr" autocomplete="${mode === 'up' ? 'new-password' : 'current-password'}" required minlength="8"></label>
          <button class="btn primary lg" type="submit">${mode === 'up' ? 'להירשם' : 'להיכנס'}</button>
          <div id="authMsg" class="small ${msg ? '' : 'hidden'}">${esc(msg)}</div>
          ${mode === 'up' ? '<p class="muted small" style="margin:0">אחרי ההרשמה מנהל צריך לאשר אותך ולצרף אותך לקבוצה. רק אז נפתחים השיעורים.</p>' : '<p class="muted small" style="margin:0">שכחת סיסמה? תבקש מהמנהל לאפס לך.</p>'}
        </form>
      </section>
    </div>`);
  $$('[data-mode]', app).forEach(b => b.onclick = () => renderLogin(b.dataset.mode));
  $('#authForm').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target); const email = String(f.get('email')).trim(); const password = String(f.get('password'));
    const out = $('#authMsg'); const btn = $('#authForm button[type=submit]');
    const show = t => { out.textContent = t; out.classList.remove('hidden'); };
    btn.disabled = true; show('רגע...');
    const r = mode === 'up'
      ? await sb.auth.signUp({ email, password, options: { data: { full_name: String(f.get('name')).trim() } } })
      : await sb.auth.signInWithPassword({ email, password });
    btn.disabled = false;
    if (r.error) {
      const m = r.error.message || '';
      show(/invalid login/i.test(m) ? 'מייל או סיסמה לא נכונים.' : /already registered/i.test(m) ? 'המייל הזה כבר רשום. תיכנס במקום להירשם.' : /password/i.test(m) ? 'הסיסמה חלשה מדי. לפחות 8 תווים.' : 'שגיאה: ' + m);
      return;
    }
    if (!r.data.session) { show('נשלח אליך מייל לאישור. אחרי האישור תחזור לכאן ותיכנס.'); return; }
    await enter(r.data.session.user);
  };
}

function renderPending() {
  $('#chatFab').classList.add('hidden');
  const app = setView(`<section class="card center" style="max-width:560px;margin:40px auto">
    <div class="big-emoji">⏳</div><h1>${ME ? 'החשבון נוצר' : 'משהו לא הסתדר'}</h1>
    <p>${ME ? 'מחכים שמנהל יאשר אותך ויצרף אותך לקבוצה. אחרי זה השיעורים שלך ייפתחו כאן.' : 'לא מצאתי את הפרופיל שלך. נסה לצאת ולהיכנס שוב.'}</p>
    <button class="btn primary" id="recheck">לבדוק שוב</button></section>`);
  $('#recheck', app).onclick = () => location.reload();
}

// progress lives in the browser and is mirrored to the server (table progress)
let syncTimer = null;
function storeKey() { return ME ? `${STORE_KEY}:${ME.id}` : STORE_KEY; }
function serverState() { const { chat, ...rest } = state; return rest; }
async function pushProgress() {
  if (!sb || !ME?.approved) return;
  const { error } = await sb.from('progress').upsert({ user_id: ME.id, state: serverState(), updated_at: new Date().toISOString() });
  if (error) console.warn('progress sync failed', error.message);
  flushAttempts();
}
async function pullProgress() {
  let local = null;
  try { local = JSON.parse(localStorage.getItem(storeKey()) || 'null'); } catch (e) {}
  // first login on this browser: adopt the progress made before accounts existed
  if (!local) { try { local = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (e) {} }
  const { data } = await sb.from('progress').select('state').eq('user_id', ME.id).maybeSingle();
  const remote = data?.state || null;
  const pick = remote && (!local || (remote.updatedAt || 0) >= (local.updatedAt || 0)) ? { ...remote, chat: local?.chat || [] } : local;
  state = Object.assign(defaultState(), pick || {});
  try { localStorage.setItem(storeKey(), JSON.stringify(state)); } catch (e) {}
  if (!remote || pick === local) pushProgress();
}
window.addEventListener('pagehide', () => { if (syncTimer) { clearTimeout(syncTimer); pushProgress(); } });

async function enter(user) {
  const { data: prof } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
  ME = prof || null;
  drawUserBar();
  if (!ME || !ME.approved) return renderPending();
  const [{ data: cs, error: ce }, { data: gp }] = await Promise.all([
    sb.from('curriculum').select('id,data').order('id'),
    ME.group_id ? sb.from('group_parts').select('part_id').eq('group_id', ME.group_id) : Promise.resolve({ data: [] }),
  ]);
  if (ce || !cs?.length) { setView('<section class="card">לא הצלחתי לטעון את המסלול מהשרת. רענן את הדף.</section>'); return; }
  OPEN_PARTS = new Set((gp || []).map(x => x.part_id));
  COURSES = cs.map(r => ({ id: r.id, data: r.data }));
  let saved = null; try { saved = +localStorage.getItem('fs-course:' + ME.id) || null; } catch (e) {}
  const mine = myCourses().filter(c => partsOpen(c.data).length);
  COURSE_ID = mine.some(c => c.id === saved) ? saved : (mine[0]?.id ?? COURSES[0].id);
  useCourse(COURSE_ID);
  await pullProgress();
  applyTheme();
  $('#chatFab').classList.remove('hidden');
  checkBridge();
  router();
}

// ---------- boot ----------
(async function boot() {
  applyTheme(); appleEmoji(document.body);
  const cfg = window.APP_CONFIG || {};
  if (!cfg.supabaseUrl || !window.supabase) { setView('<section class="card">האתר עוד לא מחובר לשרת. (חסר config.js)</section>'); return; }
  sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true } });
  try { ONB = await getJSON('data/onboarding.json'); }
  catch (e) { setView('<section class="card">שגיאה בטעינת הנתונים. רענן את הדף.</section>'); return; }
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { drawUserBar(); return renderLogin(); }
  await enter(session.user);
})();
