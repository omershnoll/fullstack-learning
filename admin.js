/* Admin (users, roles, groups, open parts) and commander (role 'instructor' = מפקד: trainee progress + exam history) pages.
   Every write is enforced again on the server by row level security; these pages are only the UI. */
'use strict';

const unitDone = u => !!u && ((u.quiz && u.quiz.best >= PASS) || !!u.completed);
// progress of one trainee in one course (default: the course chosen at the top)
function progressSummary(st, course = CURR_ALL) {
  st = st || {};
  const ids = (course?.parts || []).flatMap(p => p.units.map(u => u.id));
  const units = ids.map(id => st.units?.[id]).filter(Boolean);
  const done = units.filter(unitDone).length;
  const seen = units.filter(u => u.visited).length;
  const quizzes = units.filter(u => u.quiz).map(u => u.quiz.best);
  const avg = quizzes.length ? Math.round(quizzes.reduce((a, b) => a + b, 0) / quizzes.length) : null;
  const last = st.updatedAt ? new Date(st.updatedAt) : null;
  const days = last ? Math.floor((Date.now() - last) / 864e5) : null;
  const total = ids.length;
  return { done, seen, total, avg, days, onboarded: !!st.profile, streak: st.streak?.count || 0,
    lastTxt: days == null ? 'עוד לא התחיל' : days === 0 ? 'היום' : days === 1 ? 'אתמול' : `לפני ${days} ימים` };
}
const roleOpts = r => Object.entries(ROLE_LABEL).map(([v, l]) => `<option value="${v}" ${r === v ? 'selected' : ''}>${l}</option>`).join('');
const groupOpts = (groups, gid) => `<option value="">בלי קבוצה</option>` + groups.map(g => `<option value="${g.id}" ${gid === g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('');

// ---------- ADMIN ----------
route(/^\/admin$/, async () => {
  if (ME?.role !== 'admin') return (location.hash = '#/');
  setView('<p class="muted">טוען...</p>');
  const [pr, gr, gp, pg] = await Promise.all([
    sb.from('profiles').select('*').order('created_at'),
    sb.from('groups').select('*').order('created_at'),
    sb.from('group_parts').select('*'),
    sb.from('progress').select('user_id,state'),
  ]);
  if (pr.error || gr.error) { setView(`<section class="card">שגיאה: ${esc((pr.error || gr.error).message)}</section>`); return; }
  const users = pr.data, groups = gr.data, gparts = gp.data || [];
  const prog = Object.fromEntries((pg.data || []).map(r => [r.user_id, r.state]));
  const pending = users.filter(u => !u.approved);
  const staff = users.filter(u => u.approved && u.role !== 'trainee');
  const gName = id => groups.find(g => g.id === id)?.name || '—';

  const userRow = u => {
    const s = progressSummary(prog[u.id]); const me = u.id === ME.id;
    return `<tr data-uid="${u.id}">
      <td><b>${esc(u.full_name || '(בלי שם)')}</b><div class="muted small" dir="ltr" style="text-align:right">${esc(u.email || '')}</div></td>
      <td><select class="f-role" ${me ? 'disabled' : ''}>${roleOpts(u.role)}</select></td>
      <td><select class="f-group">${groupOpts(groups, u.group_id)}</select></td>
      <td class="small">${s.done}/${s.total} יחידות${s.avg != null ? ` · ממוצע ${s.avg}%` : ''}<div class="muted">${s.lastTxt}</div></td>
      <td>${me ? '<span class="pill green">זה אתה</span>' : `<label class="row gap-s small"><input type="checkbox" class="f-ok" ${u.approved ? 'checked' : ''}> פעיל</label>`}</td>
    </tr>`;
  };
  const app = setView(`
    <h1>ניהול</h1>
    <p class="muted">מי נכנס, באיזה תפקיד, ובאיזו קבוצה. כל קבוצה רואה רק את הפרקים שפתחת לה. מפקד ומנהל רואים את כל התוכן.</p>
    ${pending.length ? `<section class="card" style="border-color:var(--accent)">
      <h2>⏳ מחכים לאישור (${pending.length})</h2>
      ${pending.map(u => `<div class="row gap wrap" data-uid="${u.id}" style="padding:10px 0;border-top:1px solid var(--line)">
        <div style="flex:1;min-width:180px"><b>${esc(u.full_name || '(בלי שם)')}</b><div class="muted small" dir="ltr" style="text-align:right">${esc(u.email || '')}</div></div>
        <select class="f-role">${roleOpts('trainee')}</select>
        <select class="f-group">${groupOpts(groups, groups[0]?.id)}</select>
        <button class="btn sm green f-approve">לאשר</button></div>`).join('')}
    </section>` : ''}

    <section class="card">
      <div class="row wrap gap"><h2 style="margin:0;flex:1">👥 קבוצות</h2>
        <form id="newGroup" class="row gap-s"><input type="text" name="name" placeholder="שם קבוצה חדשה" maxlength="60" required style="width:200px"><button class="btn sm primary">הוסף</button></form></div>
      <p class="muted small">סמן אילו פרקים פתוחים לכל קבוצה. השינוי נכנס לתוקף בכניסה הבאה של החניך.</p>
      ${groups.length ? groups.map(g => {
        const open = new Set(gparts.filter(x => x.group_id === g.id).map(x => x.part_id));
        const members = users.filter(u => u.group_id === g.id && u.approved);
        return `<div class="card group" data-gid="${g.id}" style="box-shadow:none;margin-top:12px;background:var(--surface-2)">
          <div class="row wrap gap"><input type="text" class="f-gname" value="${esc(g.name)}" maxlength="60" style="flex:1;min-width:160px;font-weight:700">
            <label class="small row gap-s">מפקד <select class="f-instr"><option value="">—</option>${staff.map(u => `<option value="${u.id}" ${g.instructor_id === u.id ? 'selected' : ''}>${esc(u.full_name || u.email)}</option>`).join('')}</select></label>
            <span class="pill">${members.length} משתמשים</span>
            <button class="btn sm ghost f-gdel" title="מחיקת הקבוצה">מחיקה</button></div>
          ${COURSES.map(c => `<div class="course-parts" data-course="${c.id}">
            <div class="row wrap gap-s" style="margin-top:12px"><b style="flex:1">${esc(c.data.icon || '📘')} ${esc(c.data.title)}</b>
              <button class="btn sm f-all">לפתוח הכל</button><button class="btn sm f-none">לסגור הכל</button></div>
            <div class="parts-grid">${c.data.parts.map(p => `<label class="part-check"><input type="checkbox" data-part="${p.id}" ${open.has(p.id) ? 'checked' : ''}><span>${p.icon} ${p.id}. ${esc(p.title)}</span></label>`).join('') || '<span class="muted small">אין עדיין פרקים בקורס הזה.</span>'}</div></div>`).join('')}
        </div>`;
      }).join('') : '<p class="muted">עוד אין קבוצות. תוסיף קבוצה ראשונה, למשל "מחזור 1".</p>'}
    </section>

    <section class="card">
      <h2>🧑‍💻 משתמשים (${users.filter(u => u.approved).length})</h2>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>משתמש</th><th>תפקיד</th><th>קבוצה</th><th>התקדמות</th><th>גישה</th></tr></thead>
        <tbody>${users.filter(u => u.approved).map(userRow).join('')}</tbody></table></div>
      <p class="muted small">ביטול "פעיל" חוסם כניסה לתוכן מיד, בלי למחוק את ההתקדמות. איפוס סיסמה ומחיקת משתמש נעשים מלוח הבקרה של Supabase.</p>
    </section>`);

  const upd = async (uid, patch, okMsg) => {
    const { error } = await sb.from('profiles').update(patch).eq('id', uid);
    toast(error ? 'שגיאה: ' + error.message : okMsg || 'נשמר');
    return !error;
  };
  $$('.f-approve', app).forEach(b => b.onclick = async () => {
    const row = b.closest('[data-uid]');
    if (await upd(row.dataset.uid, { approved: true, role: $('.f-role', row).value, group_id: $('.f-group', row).value || null }, 'המשתמש אושר ✅')) router();
  });
  $$('tr[data-uid]', app).forEach(row => {
    const uid = row.dataset.uid;
    $('.f-role', row).onchange = e => upd(uid, { role: e.target.value });
    $('.f-group', row).onchange = e => upd(uid, { group_id: e.target.value || null });
    const ok = $('.f-ok', row); if (ok) ok.onchange = e => upd(uid, { approved: e.target.checked }, e.target.checked ? 'הגישה הוחזרה' : 'הגישה נחסמה');
  });
  $('#newGroup').onsubmit = async e => {
    e.preventDefault(); const name = new FormData(e.target).get('name').trim(); if (!name) return;
    const { error } = await sb.from('groups').insert({ name }); toast(error ? 'שגיאה: ' + error.message : 'הקבוצה נוספה'); if (!error) router();
  };
  $$('.group', app).forEach(card => {
    const gid = card.dataset.gid;
    $('.f-gname', card).onchange = async e => { const { error } = await sb.from('groups').update({ name: e.target.value.trim() }).eq('id', gid); toast(error ? 'שגיאה' : 'השם עודכן'); };
    $('.f-instr', card).onchange = async e => { const { error } = await sb.from('groups').update({ instructor_id: e.target.value || null }).eq('id', gid); toast(error ? 'שגיאה' : 'המפקד עודכן'); };
    $('.f-gdel', card).onclick = async () => {
      if (!confirm(`למחוק את הקבוצה "${$('.f-gname', card).value}"? המשתמשים בה יישארו בלי קבוצה ולא יראו שיעורים עד שתשייך אותם מחדש.`)) return;
      const { error } = await sb.from('groups').delete().eq('id', gid); toast(error ? 'שגיאה' : 'הקבוצה נמחקה'); if (!error) router();
    };
    const setPart = async (pid, on) => {
      const q = on ? sb.from('group_parts').upsert({ group_id: gid, part_id: pid }) : sb.from('group_parts').delete().eq('group_id', gid).eq('part_id', pid);
      const { error } = await q; if (error) toast('שגיאה: ' + error.message); return !error;
    };
    $$('[data-part]', card).forEach(cb => cb.onchange = async () => { if (await setPart(cb.dataset.part, cb.checked)) toast(cb.checked ? `פרק ${cb.dataset.part} נפתח` : `פרק ${cb.dataset.part} נסגר`); });
    $$('.course-parts', card).forEach(box => {
      const bulk = async on => {
        const boxes = $$('[data-part]', box); if (!boxes.length) return;
        const ids = boxes.map(b => b.dataset.part);
        const { error } = on ? await sb.from('group_parts').upsert(ids.map(part_id => ({ group_id: gid, part_id })))
          : await sb.from('group_parts').delete().eq('group_id', gid).in('part_id', ids);
        if (error) return toast('שגיאה');
        boxes.forEach(b => { b.checked = on; }); toast(on ? 'כל הפרקים בקורס נפתחו' : 'כל הפרקים בקורס נסגרו');
      };
      $('.f-all', box).onclick = () => bulk(true);
      $('.f-none', box).onclick = () => bulk(false);
    });
  });
});

// ---------- COMMANDER: my trainees ----------
async function myTrainees() {
  const gq = sb.from('groups').select('*').order('created_at');
  const { data: groupsAll } = await (ME.role === 'admin' ? gq : gq.eq('instructor_id', ME.id));
  const groups = groupsAll || [];
  const ids = groups.map(g => g.id);
  const { data: people } = ids.length ? await sb.from('profiles').select('*').in('group_id', ids).eq('approved', true).eq('role', 'trainee') : { data: [] };
  return { groups, people: people || [] };
}
function courseSwitchHTML() {
  return COURSES.length > 1 ? `<div class="row gap-s wrap" style="margin:8px 0 4px">${COURSES.map(c => `<button class="btn sm ${c.id === COURSE_ID ? 'primary' : ''}" data-course="${c.id}">${esc(c.data.icon || '📘')} ${esc(c.data.title)}</button>`).join('')}</div>` : '';
}
function bindCourseSwitch(app) { $$('button[data-course]', app).forEach(b => b.onclick = () => { useCourse(+b.dataset.course); router(); }); }
// all attempts of the given users (paged, the server returns at most 1000 rows per call)
async function attemptsOf(uids) {
  const out = [];
  for (let i = 0; i < uids.length; i += 100) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('exam_attempts').select('*').in('user_id', uids.slice(i, i + 100)).order('taken_at', { ascending: false }).range(from, from + 999);
      if (error || !data) break; out.push(...data); if (data.length < 1000) break;
    }
  }
  return out;
}
route(/^\/team$/, async () => {
  if (!['admin', 'instructor'].includes(ME?.role)) return (location.hash = '#/');
  setView('<p class="muted">טוען...</p>');
  const { groups, people } = await myTrainees();
  const uids = people.map(p => p.id);
  const [{ data: prog }, att] = await Promise.all([
    uids.length ? sb.from('progress').select('user_id,state').in('user_id', uids) : Promise.resolve({ data: [] }),
    attemptsOf(uids),
  ]);
  const st = Object.fromEntries((prog || []).map(r => [r.user_id, r.state]));
  const exams = att.filter(a => a.course_id === COURSE_ID && a.kind !== 'unit');
  const examCell = uid => {
    const mine = exams.filter(a => a.user_id === uid); if (!mine.length) return '—';
    const best = Math.max(...mine.map(a => a.score));
    return `<span class="pill ${best >= PASS ? 'good' : 'warn'}" title="הציון הכי טוב">${best}%</span> <span class="muted small">${mine.length} ניסיונות · אחרון ${mine[0].score}%</span>`;
  };
  const app = setView(`<div class="row wrap gap"><h1 style="flex:1;margin:0">${ME.role === 'admin' ? 'כל החניכים' : 'החניכים שלי'}</h1>
      ${att.length ? '<button class="btn sm" id="csv">⬇️ כל הציונים לאקסל</button>' : ''}</div>
    <p class="muted">לאילו שיעורים כל חניך נכנס, כמה סיים, ואיך הלך לו במבחני הפרקים והמבחן המסכם. מסודר מהכי פחות פעיל. לוחצים על שם כדי לראות הכל, כולל כל ניסיון במבחן.</p>
    ${courseSwitchHTML()}
    ${groups.length ? groups.map(g => {
      const list = people.filter(p => p.group_id === g.id).map(p => ({ p, s: progressSummary(st[p.id]) }))
        .sort((a, b) => (b.s.days ?? 999) - (a.s.days ?? 999));
      return `<section class="card"><h2>${esc(g.name)} <span class="muted small">(${list.length})</span></h2>
        ${list.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>חניך</th><th>נכנס ל</th><th>סיים</th><th>מבחני פרק ומסכם</th><th>פעילות אחרונה</th><th>אבחון</th></tr></thead><tbody>
          ${list.map(({ p, s }) => `<tr><td><a href="#/team/${p.id}"><b>${esc(p.full_name || p.email)}</b></a></td>
            <td class="small">${s.seen}/${s.total}</td>
            <td style="min-width:140px"><div class="small">${s.done}/${s.total}</div><div class="progress"><i style="width:${pct(s.done, s.total)}%"></i></div></td>
            <td>${examCell(p.id)}</td>
            <td>${s.days != null && s.days >= 4 ? `<span class="pill bad">${s.lastTxt}</span>` : s.lastTxt}</td>
            <td>${s.onboarded ? '✓' : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">אין עדיין חניכים פעילים בקבוצה.</p>'}
      </section>`;
    }).join('') : `<section class="card"><p>${ME.role === 'admin' ? 'עוד אין קבוצות.' : 'עוד לא שויכת כמפקד לאף קבוצה. המנהל משייך מפקדים בדף הניהול.'}</p></section>`}`);
  bindCourseSwitch(app);
  if ($('#csv')) $('#csv').onclick = () => {
    const who = Object.fromEntries(people.map(p => [p.id, p]));
    const gname = id => groups.find(g => g.id === id)?.name || '';
    const cname = id => COURSES.find(c => c.id === id)?.data.title || '';
    const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['שם', 'מייל', 'קבוצה', 'קורס', 'סוג מבחן', 'מבחן', 'ציון', 'עבר', 'תאריך', 'שעה', 'משך בדקות'].map(cell).join(',')];
    for (const a of [...att].reverse()) {
      const p = who[a.user_id] || {}; const d = new Date(a.taken_at);
      lines.push([p.full_name, p.email, gname(p.group_id), cname(a.course_id), KIND_LABEL[a.kind], a.title, a.score, a.score >= PASS ? 'כן' : 'לא',
        d.toLocaleDateString('he-IL'), d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }), a.secs == null ? '' : (a.secs / 60).toFixed(1)].map(cell).join(','));
    }
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const el = document.createElement('a'); el.href = URL.createObjectURL(blob); el.download = `ציונים-${new Date().toISOString().slice(0, 10)}.csv`; el.click();
  };
});

// ---------- COMMANDER: one trainee in detail ----------
route(/^\/team\/([0-9a-f-]{36})$/, async (uid) => {
  if (!['admin', 'instructor'].includes(ME?.role)) return (location.hash = '#/');
  setView('<p class="muted">טוען...</p>');
  const [{ data: p }, { data: pr }, att] = await Promise.all([
    sb.from('profiles').select('*').eq('id', uid).maybeSingle(),
    sb.from('progress').select('state').eq('user_id', uid).maybeSingle(),
    attemptsOf([uid]),
  ]);
  if (!p || (ME.role !== 'admin' && !(await myTrainees()).people.some(x => x.id === uid))) {
    setView('<section class="card">אין לך גישה לחניך הזה.</section>'); return;
  }
  const st = pr?.state || {};
  const s = progressSummary(st);
  const mins = u => Math.round(Object.values(u?.modeTime || {}).reduce((a, b) => a + b, 0) / 60);
  const unitRow = (u, i) => {
    const x = st.units?.[u.id]; const done = unitDone(x);
    const status = done ? '<span class="pill good">✓ סיים</span>' : x?.visited ? '<span class="pill blue">נכנס</span>' : '<span class="pill">עוד לא נכנס</span>';
    const extra = [x?.visited && mins(x) ? `${mins(x)} דק׳ בשיעור` : '', x?.quiz ? `מבחן יחידה: ${x.quiz.best}% (${x.quiz.attempts} ניסיונות)` : '', x?.lastAt ? `ביקור אחרון ${fmtWhen(x.lastAt)}` : ''].filter(Boolean).join(' · ');
    return `<li class="row gap wrap" style="padding:6px 0;border-top:1px solid var(--line)"><span class="muted small" style="width:22px">${i + 1}</span><span style="flex:1;min-width:160px">${esc(u.title)}</span>${status}<span class="muted small" style="flex-basis:100%;padding-inline-start:30px">${extra}</span></li>`;
  };
  const courseAtt = att.filter(a => a.course_id === COURSE_ID);
  const app = setView(`<a class="small" href="#/team">→ חזרה לכל החניכים</a>
    <h1 style="margin-top:6px">${esc(p.full_name || p.email)}</h1>
    <p class="muted" dir="ltr" style="text-align:right;margin-top:-8px">${esc(p.email || '')}</p>
    ${courseSwitchHTML()}
    <section class="card stats">
      <div><div class="stat">${s.seen}/${s.total}</div><div class="muted">שיעורים שנכנס אליהם</div></div>
      <div><div class="stat">${s.done}/${s.total}</div><div class="muted">שיעורים שסיים</div></div>
      <div><div class="stat">${courseAtt.filter(a => a.kind !== 'unit').length}</div><div class="muted">ניסיונות במבחני פרק ומסכם</div></div>
      <div><div class="stat">${s.lastTxt}</div><div class="muted">פעילות אחרונה</div></div>
    </section>
    <section class="card"><h2>📜 כל הניסיונות במבחנים</h2>${attemptsTable(courseAtt)}</section>
    ${CURR_ALL.parts.map(part => {
      const pe = courseAtt.filter(a => a.kind === 'part' && a.ref === part.id);
      return `<section class="card"><div class="row gap wrap"><span class="part-icon">${part.icon}</span><h2 style="margin:0;flex:1">פרק ${part.id}: ${esc(part.title)}</h2>
        ${pe.length ? `<span class="pill ${Math.max(...pe.map(a => a.score)) >= PASS ? 'good' : 'warn'}">מבחן פרק: ${Math.max(...pe.map(a => a.score))}% (${pe.length} ניסיונות)</span>` : '<span class="pill">מבחן פרק: עוד לא נבחן</span>'}</div>
        <ol style="list-style:none;padding:0;margin:10px 0 0">${part.units.map(unitRow).join('')}</ol></section>`;
    }).join('')}`);
  bindCourseSwitch(app);
});
