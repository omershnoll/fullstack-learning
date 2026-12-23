// Lesson assistant: answers questions from the course material itself, with no AI service and no tokens.
// Passages + meaning vectors are prepared offline (tools/embed/build_chunks.mjs) and served from Supabase with the
// same visibility as the lessons, so a trainee only gets answers from chapters opened to their group.
// Search = word match (BM25, with Hebrew prefix handling) + meaning match (small model that runs in the browser).
const KB = { chunks: null, loading: null, df: new Map(), avgdl: 1, model: null, modelState: 'idle' };
const KB_MODEL = 'Xenova/multilingual-e5-small';
const KB_MODE = { goal: 'סקירה', read: 'הסבר', analogy: 'אנלוגיה', code: 'קוד', visual: 'תרשים', flashcards: 'מושגים', quiz: 'שאלה ותשובה', task: 'משימה' };
const HE_STOP = new Set('של את על זה זו זאת מה איך אני אתה הוא היא הם לא כן יש אין עם או גם כל אם כי למה מתי אפשר צריך כמו בין עוד רק מי איפה האם היה להיות יותר פחות אבל אז שזה מהו מהי הבדל ההבדל עושים לעשות עובד עובדת עובדים משהו דבר אחד אחת שלי לי the a an is are of to in and or what how why'.split(' '));
const FINALS = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };

function kbTokens(text) {
  const words = String(text).toLowerCase().replace(/[֑-ׇ]/g, '')
    .replace(/[ךםןףץ]/g, c => FINALS[c]).match(/[a-z0-9#+]+|[א-ת]+/g) || [];
  const out = [];
  for (const w of words) {
    if (w.length < 2 || HE_STOP.has(w)) continue;
    out.push(w);
    if (/^[א-ת]+$/.test(w)) {           // Hebrew: also try without prefix letters (ו ה ב ל מ ש כ)
      if (w.length >= 4 && 'והבלמשכ'.includes(w[0])) out.push(w.slice(1));
      if (w.length >= 5 && 'והבלמשכ'.includes(w[0]) && 'הבלמשכ'.includes(w[1])) out.push(w.slice(2));
      if (w.length >= 5 && /(ימ|ות)$/.test(w)) out.push(w.slice(0, -2));   // plural -> singular-ish
    }
  }
  return out;
}

function kbDecode(b64) {
  const bin = atob(b64), v = new Float32Array(bin.length);
  for (let i = 0; i < bin.length; i++) { const x = bin.charCodeAt(i); v[i] = (x > 127 ? x - 256 : x) / 127; }
  return v;
}

async function kbLoad() {
  if (KB.chunks) return KB.chunks;
  if (KB.loading) return KB.loading;
  KB.loading = (async () => {
    const ids = [...(await visibleUnitIds())], rows = [];
    for (let i = 0; i < ids.length; i += 20) {
      const { data, error } = await sb.from('unit_chunks').select('unit_id,data').in('unit_id', ids.slice(i, i + 20));
      if (error) throw error;
      rows.push(...(data || []));
    }
    const chunks = [];
    for (const r of rows) {
      const title = findUnit(r.unit_id)?.title || r.unit_id;
      for (const c of r.data) {
        const toks = kbTokens(`${title} ${c.h} ${c.h} ${c.t}`);
        const tf = new Map(); toks.forEach(t => tf.set(t, (tf.get(t) || 0) + 1));
        chunks.push({ unit: r.unit_id, title, m: c.m, h: c.h, t: c.t, vec: c.v ? kbDecode(c.v) : null, tf, len: toks.length });
      }
    }
    KB.df = new Map();
    chunks.forEach(c => c.tf.forEach((_, t) => KB.df.set(t, (KB.df.get(t) || 0) + 1)));
    KB.avgdl = chunks.reduce((s, c) => s + c.len, 0) / Math.max(1, chunks.length);
    KB.chunks = chunks;
    return chunks;
  })();
  try { return await KB.loading; } finally { KB.loading = null; }
}

// the meaning model (~120MB, downloaded once and cached by the browser); word search works while it loads
function kbLoadModel() {
  if (KB.modelState !== 'idle') return KB.modelP;
  KB.modelState = 'loading'; kbStatus();
  KB.modelP = import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.0.2')
    .then(async ({ pipeline, env }) => {
      env.allowLocalModels = false;
      KB.model = await pipeline('feature-extraction', KB_MODEL, { dtype: 'q8' });
      KB.modelState = 'ready';
      return KB.model;
    })
    .catch(e => { console.warn('assistant model', e); KB.modelState = 'failed'; return null; })
    .finally(kbStatus);
  return KB.modelP;
}
// the model for re-indexing an edited lesson (a failed load may be retried)
function kbModelReady() { if (KB.modelState === 'failed') KB.modelState = 'idle'; return KB.modelState === 'ready' ? Promise.resolve(KB.model) : kbLoadModel(); }
function kbStatus() {
  const el = $('#kbState'); if (!el) return;
  el.textContent = { loading: 'טוען את מודל ההבנה (פעם אחת)...', ready: '', failed: 'מחפש לפי מילים בלבד' }[KB.modelState] || '';
}

async function kbSearch(q) {
  const chunks = await kbLoad();
  const qt = [...new Set(kbTokens(q))], N = chunks.length;
  const bm = chunks.map(c => {
    let s = 0;
    for (const t of qt) {
      const f = c.tf.get(t); if (!f) continue;
      const idf = Math.log(1 + (N - KB.df.get(t) + 0.5) / (KB.df.get(t) + 0.5));
      s += idf * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * c.len / KB.avgdl));
    }
    return s;
  });
  const bmMax = Math.max(0, ...bm);
  let sem = null, semMax = 0;
  if (KB.modelState === 'ready') {
    const out = await KB.model('query: ' + q, { pooling: 'mean', normalize: true });
    const qv = out.data;
    sem = chunks.map(c => { if (!c.vec) return 0; let d = 0; for (let i = 0; i < qv.length; i++) d += qv[i] * c.vec[i]; return d; });
    semMax = Math.max(...sem);
  }
  const here = currentUnit && location.hash.includes(currentUnit.id) ? currentUnit.id : null;
  // coverage = share of the question's words (any prefix/suffix variant) that appear in the passage
  const qWords = q.split(/[\s?!.,:;()]+/).map(w => kbTokens(w)).filter(v => v.length);
  const cover = c => qWords.length ? qWords.filter(vs => vs.some(t => c.tf.has(t))).length / qWords.length : 0;
  const scored = chunks.map((c, i) => {
    const b = bmMax ? bm[i] / bmMax : 0;
    const s = sem ? Math.max(0, (sem[i] - (semMax - 0.08)) / 0.08) : 0;   // closeness to the best meaning match
    let score = sem ? 0.55 * s + 0.45 * b : b;
    if (c.unit === here) score *= 1.15;
    if (c.m === 'quiz') score *= 0.92;   // prefer explanations over question lists
    return { c, score, cos: sem ? sem[i] : null, bm: bm[i] };
  }).sort((a, b) => b.score - a.score).slice(0, 60);
  scored.forEach(x => { x.cov = cover(x.c); x.score *= 0.5 + 0.5 * x.cov; });
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  // the small model alone can't tell "off-topic" well, so a hit needs the question's words in the passage or a very close meaning
  const found = !!top && top.score > 0.05 && (top.cov >= 0.67 || (top.cov >= 0.5 && sem && semMax >= 0.83) || (sem && semMax >= 0.86));
  return { found, results: scored.slice(0, 8), semUsed: !!sem };
}

function kbAnswerMD(r) {
  if (!r.found) {
    return 'לא מצאתי בחומר של הקורס תשובה לשאלה הזאת. 🤔\n\nכדאי לנסח מחדש עם מילת מפתח מהשיעור (למשל שם של פעולה, פקודה או מושג), או לשאול את המדריך.';
  }
  const [best, ...rest] = r.results;
  const c = best.c;
  const more = [], seen = new Set([c.unit + '|' + c.h]);
  for (const x of rest) {
    const k = x.c.unit + '|' + x.c.h;
    if (seen.has(k) || x.score < best.score * 0.55) continue;
    seen.add(k); more.push(x.c);
    if (more.length === 3) break;
  }
  return `**${c.h}**\n\n${c.t}\n\n---\n📘 מתוך [${c.title}](#/unit/${c.unit}) · ${KB_MODE[c.m] || ''}` +
    (more.length ? `\n\n**עוד מקומות בחומר שמדברים על זה:**\n${more.map(m => `- [${m.title}](#/unit/${m.unit}): ${m.h}`).join('\n')}` : '');
}

async function assistantAnswer(q) {
  try { return kbAnswerMD(await kbSearch(q)); }
  catch (e) { console.warn(e); return 'לא הצלחתי לטעון את החומר. בדוק את החיבור ונסה שוב.'; }
}
