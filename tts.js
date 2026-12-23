// Read aloud: a "השמע" bar on every learning mode, using the Hebrew voice built into the browser / OS (free, offline).
const TTS = { queue: [], i: 0, playing: false, paused: false, voice: null };

function ttsVoice() {
  const vs = speechSynthesis.getVoices().filter(v => /^(he|iw)/i.test(v.lang));
  if (!vs.length) return null;
  return vs.find(v => /online|natural/i.test(v.name)) || vs.find(v => /google/i.test(v.name)) || vs[0];
}
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => { TTS.voice = ttsVoice(); };

// readable text of a rendered lesson block: code blocks are announced instead of spelled out
function ttsTextOf(el) {
  const c = el.cloneNode(true);
  c.querySelectorAll('.tts-bar, button.opt, input, textarea, .notsrc').forEach(x => x.remove());
  c.querySelectorAll('pre').forEach(p => p.replaceWith(document.createTextNode(' (כאן מופיע קטע קוד, כדאי להסתכל עליו במסך.) ')));
  c.querySelectorAll('table').forEach(t => t.replaceWith(document.createTextNode(' (כאן מופיעה טבלה, כדאי להסתכל עליה במסך.) ')));
  c.querySelectorAll('img.emo').forEach(i => i.remove());
  c.querySelectorAll('h1,h2,h3,h4,li,p,tr,.flash-face').forEach(x => x.append(document.createTextNode('. ')));
  const box = document.createElement('div'); box.style.cssText = 'position:absolute;left:-9999px;white-space:pre-wrap'; box.append(c);
  document.body.append(box); const t = box.innerText; box.remove();
  return t.replace(/[|*_#>`]/g, ' ').replace(/\s*\.\s*(\.\s*)+/g, '. ').replace(/\s+/g, ' ').trim();
}
function ttsSplit(text) {
  const parts = text.match(/[^.!?\n]+[.!?]?/g) || [], out = [];
  let cur = '';
  for (const p of parts) { if ((cur + p).length > 220 && cur) { out.push(cur); cur = ''; } cur += p; }
  if (cur.trim()) out.push(cur);
  return out.map(s => s.trim()).filter(s => /[\p{L}\d]/u.test(s));
}
function ttsStop() {
  TTS.playing = false; TTS.paused = false; TTS.queue = []; TTS.i = 0;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  ttsDraw();
}
function ttsNext() {
  if (!TTS.playing) return;
  if (TTS.i >= TTS.queue.length) { ttsStop(); return; }
  const u = new SpeechSynthesisUtterance(TTS.queue[TTS.i]);
  u.lang = 'he-IL'; if (TTS.voice) u.voice = TTS.voice;
  u.rate = state.settings.ttsRate || 1;
  let started = false; const t0 = Date.now();
  u.onstart = () => { started = true; TTS.works = true; };
  u.onend = () => {
    // some browsers (e.g. embedded ones) have no speech engine: the line "ends" at once without ever starting
    if (!started && !TTS.works && Date.now() - t0 < 400) { ttsStop(); toast('הדפדפן הזה לא יודע להקריא. נסה בכרום, באדג׳ או בטלפון.'); return; }
    if (TTS.playing && !TTS.paused) { TTS.i++; ttsNext(); }
  };
  u.onerror = e => { if (e.error !== 'interrupted' && e.error !== 'canceled') { TTS.i++; ttsNext(); } };
  speechSynthesis.speak(u); ttsDraw();
}
function ttsPlay(el) {
  TTS.voice = TTS.voice || ttsVoice();
  if (!TTS.voice) { toast('לא נמצא קול בעברית במכשיר הזה. בווינדוס: הגדרות ← זמן ושפה ← דיבור ← הוספת קול עברית'); }
  speechSynthesis.cancel();
  TTS.queue = ttsSplit(ttsTextOf(el)); TTS.i = 0; TTS.playing = true; TTS.paused = false;
  ttsNext();
}
function ttsDraw() {
  const bar = document.querySelector('.tts-bar'); if (!bar) return;
  const on = TTS.playing;
  bar.querySelector('[data-tts=play]').innerHTML = !on ? '🔊 השמע' : TTS.paused ? '▶️ המשך' : '⏸️ השהה';
  bar.querySelector('[data-tts=stop]').classList.toggle('hidden', !on);
  const pr = bar.querySelector('.tts-prog');
  pr.textContent = on && TTS.queue.length ? `${Math.min(TTS.i + 1, TTS.queue.length)}/${TTS.queue.length}` : '';
}
function ttsBarHTML() {
  if (!('speechSynthesis' in window)) return '';
  const r = state.settings.ttsRate || 1;
  return `<div class="tts-bar row gap-s">
    <button class="btn sm" data-tts="play">🔊 השמע</button>
    <button class="btn sm ghost hidden" data-tts="stop">⏹️ עצור</button>
    <label class="small muted">מהירות <select data-tts="rate">${[0.8, 1, 1.2, 1.4].map(v => `<option value="${v}" ${v === r ? 'selected' : ''}>×${v}</option>`).join('')}</select></label>
    <span class="tts-prog small muted"></span></div>`;
}
// add the bar on top of a rendered block; reads everything in the block below the bar
function ttsAttach(el) {
  ttsStop();
  const html = ttsBarHTML(); if (!html) return;
  el.insertAdjacentHTML('afterbegin', html);
  const bar = el.querySelector('.tts-bar');
  bar.querySelector('[data-tts=play]').onclick = () => {
    if (!TTS.playing) ttsPlay(el);
    else if (TTS.paused) { TTS.paused = false; speechSynthesis.cancel(); ttsNext(); }
    else { TTS.paused = true; speechSynthesis.cancel(); ttsDraw(); }
  };
  bar.querySelector('[data-tts=stop]').onclick = ttsStop;
  bar.querySelector('[data-tts=rate]').onchange = e => { state.settings.ttsRate = +e.target.value; save(); };
}
window.addEventListener('hashchange', ttsStop);
