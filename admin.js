/* Admin (users, roles, groups, open parts) and instructor (trainee progress) pages.
   Every write is enforced again on the server by row level security; these pages are only the UI. */
'use strict';

function progressSummary(st) {
  st = st || {};
  const units = Object.values(st.units || {});
  const done = units.filter(u => u.quiz && u.quiz.best >= PASS).length;
  const quizzes = units.filter(u => u.quiz).map(u => u.quiz.best);
  const avg = quizzes.length ? Math.round(quizzes.reduce((a, b) => a + b, 0) / quizzes.length) : null;
  const last = st.updatedAt ? new Date(st.updatedAt) : null;
  const days = last ? Math.floor((Date.now() - last) / 864e5) : null;
  const total = (CURR_ALL?.parts || []).reduce((n, p) => n + p.units.length, 0);
  return { done, total, avg, days, onboarded: !!st.profile, streak: st.streak?.count || 0,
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
    <p class="muted">מי נכנס, באיזה תפקיד, ובאיזו קבוצה. כל קבוצה רואה רק את הפרקים שפתחת לה. מדריך ומנהל רואים את כל התוכן.</p>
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
            <label class="small row gap-s">מדריך <select class="f-instr"><option value="">—</option>${staff.map(u => `<option value="${u.id}" ${g.instructor_id === u.id ? 'selected' : ''}>${esc(u.full_name || u.email)}</option>`).join('')}</select></label>
            <span class="pill">${members.length} משתמשים</span>
            <button class="btn sm ghost f-gdel" title="מחיקת הקבוצה">מחיקה</button></div>
          <div class="row wrap gap-s" style="margin-top:10px">
            <button class="btn sm f-all">לפתוח הכל</button><button class="btn sm f-none">לסגור הכל</button></div>
          <div class="parts-grid">${CURR_ALL.parts.map(p => `<label class="part-check"><input type="checkbox" data-part="${p.id}" ${open.has(p.id) ? 'checked' : ''}><span>${p.icon} ${p.id}. ${esc(p.title)}</span></label>`).join('')}</div>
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
    $('.f-instr', card).onchange = async e => { const { error } = await sb.from('groups').update({ instructor_id: e.target.value || null }).eq('id', gid); toast(error ? 'שגיאה' : 'המדריך עודכן'); };
    $('.f-gdel', card).onclick = async () => {
      if (!confirm(`למחוק את הקבוצה "${$('.f-gname', card).value}"? המשתמשים בה יישארו בלי קבוצה ולא יראו שיעורים עד שתשייך אותם מחדש.`)) return;
      const { error } = await sb.from('groups').delete().eq('id', gid); toast(error ? 'שגיאה' : 'הקבוצה נמחקה'); if (!error) router();
    };
    const setPart = async (pid, on) => {
      const q = on ? sb.from('group_parts').upsert({ group_id: gid, part_id: pid }) : sb.from('group_parts').delete().eq('group_id', gid).eq('part_id', pid);
      const { error } = await q; if (error) toast('שגיאה: ' + error.message); return !error;
    };
    $$('[data-part]', card).forEach(cb => cb.onchange = async () => { if (await setPart(cb.dataset.part, cb.checked)) toast(cb.checked ? `פרק ${cb.dataset.part} נפתח` : `פרק ${cb.dataset.part} נסגר`); });
    const bulk = async on => {
      const boxes = $$('[data-part]', card);
      if (on) { const { error } = await sb.from('group_parts').upsert(boxes.map(b => ({ group_id: gid, part_id: b.dataset.part }))); if (error) return toast('שגיאה'); }
      else { const { error } = await sb.from('group_parts').delete().eq('group_id', gid); if (error) return toast('שגיאה'); }
      boxes.forEach(b => { b.checked = on; }); toast(on ? 'כל הפרקים נפתחו' : 'כל הפרקים נסגרו');
    };
    $('.f-all', card).onclick = () => bulk(true);
    $('.f-none', card).onclick = () => bulk(false);
  });
});

// ---------- INSTRUCTOR: my trainees ----------
route(/^\/team$/, async () => {
  if (!['admin', 'instructor'].includes(ME?.role)) return (location.hash = '#/');
  setView('<p class="muted">טוען...</p>');
  const gq = sb.from('groups').select('*').order('created_at');
  const { data: groupsAll } = await (ME.role === 'admin' ? gq : gq.eq('instructor_id', ME.id));
  const groups = groupsAll || [];
  const ids = groups.map(g => g.id);
  const [{ data: people }, { data: prog }] = await Promise.all([
    ids.length ? sb.from('profiles').select('*').in('group_id', ids).eq('approved', true).eq('role', 'trainee') : Promise.resolve({ data: [] }),
    sb.from('progress').select('user_id,state'),
  ]);
  const st = Object.fromEntries((prog || []).map(r => [r.user_id, r.state]));
  setView(`<h1>${ME.role === 'admin' ? 'כל החניכים' : 'החניכים שלי'}</h1>
    <p class="muted">מי התקדם, מי נתקע, ומי לא נכנס כבר כמה ימים. מסודר מהכי פחות פעיל.</p>
    ${groups.length ? groups.map(g => {
      const list = (people || []).filter(p => p.group_id === g.id).map(p => ({ p, s: progressSummary(st[p.id]) }))
        .sort((a, b) => (b.s.days ?? 999) - (a.s.days ?? 999));
      return `<section class="card"><h2>${esc(g.name)} <span class="muted small">(${list.length})</span></h2>
        ${list.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>חניך</th><th>התקדמות</th><th>ממוצע מבחנים</th><th>פעילות אחרונה</th><th>אבחון</th></tr></thead><tbody>
          ${list.map(({ p, s }) => `<tr><td><b>${esc(p.full_name || p.email)}</b></td>
            <td style="min-width:140px"><div class="small">${s.done}/${s.total}</div><div class="progress"><i style="width:${pct(s.done, s.total)}%"></i></div></td>
            <td>${s.avg == null ? '—' : `<span class="pill ${s.avg >= PASS ? 'good' : 'warn'}">${s.avg}%</span>`}</td>
            <td>${s.days != null && s.days >= 4 ? `<span class="pill bad">${s.lastTxt}</span>` : s.lastTxt}</td>
            <td>${s.onboarded ? '✓' : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">אין עדיין חניכים פעילים בקבוצה.</p>'}
      </section>`;
    }).join('') : `<section class="card"><p>${ME.role === 'admin' ? 'עוד אין קבוצות.' : 'עוד לא שויכת כמדריך לאף קבוצה. המנהל משייך מדריכים בדף הניהול.'}</p></section>`}`);
});
