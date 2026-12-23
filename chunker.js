// Splits a lesson into short passages for the chatbot. Shared by the site (re-index after an admin edits a lesson)
// and tools/embed/build_chunks.mjs (re-index everything on this computer), so both always cut the same way.
'use strict';
const CHUNK_MAX = 1100;

// split markdown into pieces of at most CHUNK_MAX chars, never inside a ``` block
function chunkSplitLong(text) {
  if (text.length <= CHUNK_MAX) return [text];
  const paras = text.split(/\n{2,}/), out = [];
  let cur = '', fence = false;
  for (const p of paras) {
    const fences = (p.match(/```/g) || []).length;
    if (cur && !fence && cur.length + p.length > CHUNK_MAX) { out.push(cur.trim()); cur = ''; }
    cur += (cur ? '\n\n' : '') + p;
    if (fences % 2) fence = !fence;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// split by markdown headings; each section keeps its heading
function chunkSections(md, fallback) {
  const out = []; let h = fallback, buf = [], fence = false;
  const flush = () => { const t = buf.join('\n').trim(); if (t) out.push({ h, t }); buf = []; };
  for (const line of md.split('\n')) {
    if (line.trim().startsWith('```')) fence = !fence;
    const m = !fence && line.match(/^#{1,4}\s+(.+)/);
    if (m) { flush(); h = m[1].replace(/^\d+\.\s*/, '').replace(/[*`]/g, '').trim(); continue; }
    buf.push(line);
  }
  flush();
  return out.flatMap(s => chunkSplitLong(s.t).map((t, i) => ({ h: s.h + (i ? ' (המשך)' : ''), t })));
}

function chunksOf(u) {
  const c = [];
  c.push({ m: 'goal', h: u.title, t: `**מטרה:** ${u.goal || ''}\n\n${(u.points || []).map(p => '- ' + p).join('\n')}` });
  const modes = u.modes || {};
  for (const m of ['read', 'analogy', 'code']) if (typeof modes[m] === 'string') chunkSections(modes[m], u.title).forEach(s => c.push({ m, ...s }));
  if (Array.isArray(modes.visual) && modes.visual.length) c.push({ m: 'visual', h: u.title + ': בתמונה אחת', t: modes.visual.map(s => `- **${s.title}:** ${s.text}`).join('\n') });
  if (Array.isArray(modes.flashcards)) {
    for (let i = 0; i < modes.flashcards.length; i += 6)
      c.push({ m: 'flashcards', h: u.title + ': מושגים', t: modes.flashcards.slice(i, i + 6).map(f => `- **${f.q}:** ${f.a}`).join('\n') });
  }
  for (const q of [...(u.quiz || []), ...(u.exam || [])]) {
    let ans = '';
    if (q.type === 'mcq' && q.options) ans = q.options[q.answer];
    else if (q.type === 'tf') ans = q.answer ? 'נכון' : 'לא נכון';
    else if (q.model) ans = q.model;
    else if (q.answer != null) ans = String(q.answer);
    if (!q.explain && !ans) continue;
    c.push({ m: 'quiz', h: String(q.q).replace(/\n[\s\S]*/, '').slice(0, 90), t: `${q.q}\n\n**תשובה:** ${ans}${q.explain ? `\n\n${q.explain}` : ''}` });
  }
  for (const t of u.tasks || []) chunkSplitLong(`${t.desc}\n\n**פתרון:**\n${t.solution || ''}`).forEach((x, i) => c.push({ m: 'task', h: t.title + (i ? ' (המשך)' : ''), t: x }));
  return c.filter(x => x.t.trim().length > 20);
}

// the text that gets embedded for one passage
const chunkPlain = s => s.replace(/```[a-z]*\n?/g, ' ').replace(/[*_#>|`]/g, ' ').replace(/\s+/g, ' ').trim();
const chunkPassage = (u, x) => 'passage: ' + chunkPlain(`${u.title}. ${x.h}. ${x.t}`);

// float vector -> int8 -> base64 (the browser decodes it in assistant.js)
function chunkVecB64(vec) {
  let s = '';
  for (let i = 0; i < vec.length; i++) s += String.fromCharCode(Math.max(-127, Math.min(127, Math.round(vec[i] * 127))) & 255);
  return btoa(s);
}

// embed = the feature-extraction pipeline of Xenova/multilingual-e5-small (q8)
async function buildChunks(u, embed) {
  const cs = chunksOf(u);
  for (let i = 0; i < cs.length; i += 16) {
    const batch = cs.slice(i, i + 16);
    const out = await embed(batch.map(x => chunkPassage(u, x)), { pooling: 'mean', normalize: true });
    const dim = out.dims[1];
    batch.forEach((x, k) => { x.v = chunkVecB64(out.data.slice(k * dim, (k + 1) * dim)); });
  }
  return cs;
}
