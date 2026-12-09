// Кабинет администратора
async function loadRefs(section) {
  const {users, groups, courses} = await api('admin/options?section=' + section);
  const target = document.getElementById(section);
  const opts = (list, empty) => (empty ? `<option value="">${empty}</option>` : '') + list;
  const byRole = role => users.filter(u => u.role === role && u.is_active)
    .map(u => `<option value="${u.id}">${esc(u.full_name)} (${esc(u.username)})</option>`).join('');
  target.querySelectorAll('.sel-student').forEach(s => s.innerHTML = byRole('student'));
  target.querySelectorAll('.sel-teacher').forEach(s => s.innerHTML = opts(byRole('teacher'), '— не назначен —'));
  target.querySelectorAll('.sel-group').forEach(s => s.innerHTML = opts(groups.filter(g => !g.archived)
    .map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join(''), '— без группы —'));
  target.querySelectorAll('.sel-course').forEach(s => s.innerHTML = courses
    .map(c => `<option value="${c.id}">${esc(c.title)}${c.status !== 'published' ? ' (черновик)' : ''}</option>`).join(''));
  if(section==='enroll'){
    const form=document.getElementById('enrollForm');
    function setAssignments(){
      const course=courses.find(c=>c.id===Number(form.elements.course.value));
      const fill=(select,list,allowed,label)=>select.replaceChildren(new Option(label,''),...list.filter(o=>!allowed?.length || allowed.includes(o.id)).map(o=>new Option(o.full_name || o.name,o.id)));
      fill(form.elements.teacher,users.filter(u=>u.role==='teacher' && u.is_active),course?.teacher_ids,'— не назначен —');
      fill(form.elements.group,groups.filter(g=>!g.archived),course?.group_ids,'— без группы —');
    }
    form.elements.course.onchange=setAssignments;setAssignments();
  }

}

// ---------- Курсы ----------
async function loadCourses() {
  const courses = await api('admin/courses');
  document.getElementById('coursesBox').innerHTML = courses.length ? courses.map(c => `
    <div class="card row">
      <div><b>${esc(c.title)}</b> ${badge(c.status === 'published' ? 'accepted' : 'in_progress', c.status_label)}
        <div class="meta">${esc(c.direction || 'без направления')} · ${esc(c.access_mode_label)} · уроков: ${c.lessons}
          · учеников: ${c.students}${c.version ? ' · версия ' + c.version : ''} · ${c.price ? rub(c.price) : 'цена не указана'}</div></div>
      <button class="small" data-edit="${c.id}">Открыть конструктор</button>
    </div>`).join('') : '<div class="card empty">Курсов пока нет</div>';
  document.querySelectorAll('[data-edit]').forEach(b => b.onclick = safe(() => openBuilder(+b.dataset.edit)));
}

async function openBuilder(id) {
  const c = await api('admin/courses/' + id);
  document.getElementById('courseList').hidden = true;
  const box = document.getElementById('builder');
  box.hidden = false;
  box.innerHTML = `
    <button class="secondary small back" id="backCourses">← Все курсы</button>
    <h2>${esc(c.title)} ${badge(c.status === 'published' ? 'accepted' : 'in_progress', c.status_label)}</h2>
    <div class="card row">
      <div class="meta">${esc(c.access_mode_label)}${c.version ? ' · опубликована версия ' + c.version + ' от ' + fmtDateTime(c.published_at) : ''}
        <br>Изменения сразу видны ученикам. Урок с результатами учеников при удалении уходит в архив, история сохраняется.</div>
      <button id="publishBtn">${c.status === 'published' ? 'Опубликовать новую версию' : 'Опубликовать курс'}</button>
    </div>
    <div class="card row"><div><h3>Паспорт курса</h3><p class="meta">${esc(c.direction || 'Направление не указано')} · ${rub(c.price)}</p></div>
      <button type="button" class="secondary" id="editPlan">${crmCan('courses', true)?'Настроить программу':'Посмотреть программу'}</button></div>
    <h3 class="sub-h">Модули и уроки</h3>
    ${c.modules.map(m => `
      <div class="module-title">Модуль ${m.order}. ${esc(m.title)}</div>
      <div class="card">
        ${m.lessons.map(l => `
          <div class="tree-lesson">
            <div><b>${esc(l.title)}</b>
              <div class="meta">${l.has_video ? '▶ видео' : 'текст'}${l.assignments.length ? ' · задания: ' + l.assignments.map(a => esc(a.title)).join(', ') : ''}</div>
              <form class="inline-form" data-assign="${l.id}">
                <input name="title" placeholder="Новое задание к уроку" required>
                <input name="description" placeholder="Что нужно сделать">
                <input name="due_days" type="number" min="1" placeholder="Срок, дней" style="max-width:120px;min-width:100px">
                <button class="small secondary" type="submit">+ задание</button>
              </form>
            </div>
            <button class="small danger" data-del="${l.id}">Удалить</button>
          </div>`).join('') || '<div class="empty">Уроков пока нет</div>'}
        <form class="form-grid" data-lessons="${m.id}" style="margin-top:14px">
          <label>Новый урок <input name="title" required placeholder="Название урока"></label>
          <label>Ссылка на видео (mp4 или HLS) <input name="video_url" type="url" placeholder="https://…"></label>
          <label class="wide">Текст урока <textarea name="body"></textarea></label>
          ${c.access_mode === 'schedule' ? '<label>Открыть ученикам <input name="opens_at" type="datetime-local"></label>' : ''}
          <div class="wide"><button type="submit" class="small">Добавить урок</button></div>
        </form>
      </div>`).join('')}
    <form class="card inline-form" id="moduleForm">
      <input name="title" required placeholder="Название нового модуля">
      <button type="submit">Добавить модуль</button>
    </form>`;
  document.getElementById('backCourses').onclick = safe(async () => {
    box.hidden = true; document.getElementById('courseList').hidden = false; await loadCourses();
  });
  document.getElementById('publishBtn').onclick = safe(async () => {
    const r = await api(`admin/courses/${id}/publish`, { method: 'POST' });
    toast('Опубликована версия ' + r.version);
    openBuilder(id);
  });
  document.getElementById('editPlan').onclick = safe(() => editCoursePlan(id));
  document.getElementById('moduleForm').onsubmit = safe(async e => {
    e.preventDefault();
    await api(`admin/courses/${id}/modules`, { method: 'POST', body: formData(e.target) });
    openBuilder(id);
  });
  box.querySelectorAll('[data-lessons]').forEach(f => f.onsubmit = safe(async e => {
    e.preventDefault();
    const d = formData(f);
    if (d.opens_at) d.opens_at = new Date(d.opens_at).toISOString();
    await api(`admin/modules/${f.dataset.lessons}/lessons`, { method: 'POST', body: d });
    toast('Урок добавлен');
    openBuilder(id);
  }));
  box.querySelectorAll('[data-assign]').forEach(f => f.onsubmit = safe(async e => {
    e.preventDefault();
    await api(`admin/lessons/${f.dataset.assign}/assignments`, { method: 'POST', body: formData(f) });
    toast('Задание добавлено');
    openBuilder(id);
  }));
  box.querySelectorAll('[data-del]').forEach(b => b.onclick = safe(async () => {
    if (!confirm('Удалить урок? Если по нему есть результаты учеников, он уйдёт в архив.')) return;
    const r = await api('admin/lessons/' + b.dataset.del, { method: 'DELETE' });
    toast(r.archived ? 'Урок убран в архив, результаты учеников сохранены' : 'Урок удалён');
    openBuilder(id);
  }));
}

// ---------- Зачисление ----------
async function loadEnrollments() {
  if (crmCan('enroll', true)) await loadRefs('enroll');
  const list = await api('admin/enrollments');
  document.getElementById('enrollBox').innerHTML = list.length ? `
    <div class="card table-wrap"><table>
      <thead><tr><th>Ученик</th><th>Курс</th><th>Преподаватель</th><th>Доступ</th><th>Статус</th><th></th></tr></thead>
      <tbody>${list.map(e => `<tr>
        <td><b>${esc(e.student.name)}</b>${e.group ? `<div class="meta">${esc(e.group.name)}</div>` : ''}</td>
        <td>${esc(e.course.title)}</td>
        <td>${esc(e.teacher ? e.teacher.name : '—')}</td>
        <td>${e.access_until ? 'до ' + fmtDate(e.access_until) + `<div class="meta">осталось ${e.days_left} дн.</div>` : 'бессрочно'}</td>
        <td>${badge(e.status === 'active' ? 'accepted' : 'needs_work', e.status_label)}</td>
        <td class="actions">
          <button class="small secondary" data-extend="${e.id}">+30 дней</button>
          <button class="small secondary" data-toggle="${e.id}" data-status="${e.status === 'active' ? 'suspended' : 'active'}">
            ${e.status === 'active' ? 'Приостановить' : 'Возобновить'}</button></td></tr>`).join('')}</tbody>
    </table></div>` : '<div class="card empty">Зачислений нет</div>';
  document.querySelectorAll('[data-extend]').forEach(b => b.onclick = safe(async () => {
    await api('admin/enrollments/' + b.dataset.extend, { method: 'PATCH', body: { extend_days: 30 } });
    toast('Доступ продлён на 30 дней'); loadEnrollments();
  }));
  document.querySelectorAll('[data-toggle]').forEach(b => b.onclick = safe(async () => {
    await api('admin/enrollments/' + b.dataset.toggle, { method: 'PATCH', body: { status: b.dataset.status } });
    loadEnrollments();
  }));
}

// ---------- Пользователи ----------
async function loadUsers() {
  const users = (await api('admin/users')).filter(u => u.role !== 'employee');
  document.getElementById('usersBox').innerHTML = `
    <div class="card table-wrap"><table>
      <thead><tr><th>ФИО</th><th>Логин</th><th>Роль</th><th>Последний вход</th><th>Статус</th><th></th></tr></thead>
      <tbody>${users.map(u => `<tr class="${u.is_active ? '' : 'blocked'}">
        <td>${esc(u.full_name)}</td><td><code>${esc(u.username)}</code></td><td>${esc(u.role_label)}</td>
        <td>${fmtDateTime(u.last_login)}</td>
        <td>${u.is_active ? badge('accepted', 'Активен') : badge('rejected', 'Заблокирован')}</td>
        <td class="actions">
          <button class="small secondary" data-pass="${u.id}">Новый пароль</button>
          <button class="small secondary" data-revoke="${u.id}">Завершить сеансы</button>
          <button class="small ${u.is_active ? 'danger' : 'secondary'}" data-block="${u.id}" data-active="${u.is_active ? 0 : 1}">
            ${u.is_active ? 'Заблокировать' : 'Разблокировать'}</button></td></tr>`).join('')}</tbody>
    </table></div>`;
  document.querySelectorAll('[data-pass]').forEach(b => b.onclick = safe(async () => {
    const password = prompt('Новый пароль (не короче 8 символов). Все сеансы пользователя будут завершены:');
    if (!password) return;
    await api('admin/users/' + b.dataset.pass, { method: 'PATCH', body: { password } });
    toast('Пароль изменён');
  }));
  document.querySelectorAll('[data-revoke]').forEach(b => b.onclick = safe(async () => {
    const r = await api(`admin/users/${b.dataset.revoke}/revoke-sessions`, { method: 'POST' });
    toast('Завершено сеансов: ' + r.revoked);
  }));
  document.querySelectorAll('[data-block]').forEach(b => b.onclick = safe(async () => {
    await api('admin/users/' + b.dataset.block, { method: 'PATCH', body: { is_active: b.dataset.active === '1' } });
    loadUsers();
  }));
}

async function loadGroups() {
  if (crmCan('groups', true)) await loadRefs('groups');
  const groups = await api('admin/groups');
  document.getElementById('groupsBox').innerHTML = groups.length ? groups.map(g => `
    <div class="card row"><div><b>${esc(g.name)}</b>${g.archived ? ' ' + badge('rejected', 'архив') : ''}
      <div class="meta">Преподаватель: ${esc(g.teacher ? g.teacher.name : 'не назначен')} · зачислений: ${g.students}</div></div></div>`).join('')
    : '<div class="card empty">Групп нет</div>';
}

async function loadAudit() {
  const rows = await api('admin/audit');
  document.getElementById('auditBox').innerHTML = rows.length ? `
    <div class="card table-wrap"><table>
      <thead><tr><th>Когда</th><th>Кто</th><th>Действие</th><th>Объект</th><th>Подробности</th></tr></thead>
      <tbody>${rows.map(a => `<tr><td>${fmtDateTime(a.at)}</td><td>${esc(a.actor ? a.actor.name : '—')}</td>
        <td><code>${esc(a.action)}</code></td><td>${esc(a.object)}</td>
        <td class="meta">${esc(JSON.stringify(a.details))}</td></tr>`).join('')}</tbody>
    </table></div>` : '<div class="card empty">Записей нет</div>';
}

function bindForm(id, path, done, transform = d => d) {
  document.getElementById(id).onsubmit = safe(async e => {
    e.preventDefault();
    const d = transform(formData(e.target));
    Object.keys(d).forEach(k => { if (d[k] === '') delete d[k]; });
    const r = await api(path, { method: 'POST', body: d });
    e.target.reset();
    await done(r);
  });
}

(async () => {
  try {
    const me = await requireRole('admin', 'superadmin', 'employee');
    if (me.role !== 'superadmin') document.querySelector('#userForm option[value=admin]').remove();
    setupCrm(me);
    setupCrmWorkspace(me);
    StaffHub.start(me);
    try { localStorage.setItem('tochka-rosta.crm-shell', '1'); } catch {}
    if (me.role !== 'employee') setupEmployees();
    const sections = {overview: loadCrmOverview, courses: loadCourses, clients: loadClients, finance: loadFinance,
                      enroll: loadEnrollments, staff: loadEmployees, users: loadUsers, groups: loadGroups, audit: loadAudit,
                      control: Control.loadControl, notify: Control.loadNotify};
    Control.bindLogFilters();
    setupTabs(safe(async tab => {
      document.querySelector('.crm-nav [aria-current]')?.removeAttribute('aria-current');
      document.querySelector('.crm-nav .active').setAttribute('aria-current', 'page');
      window.scrollTo({top: 0, behavior: 'instant'});
      await sections[tab]();
    }));
    const firstTab = configureStaffAccess();
    document.getElementById('newCourse').onclick = safe(() => editCoursePlan());
    bindForm('enrollForm', 'admin/enrollments', async () => { toast('Ученик зачислен, доступ открыт'); await loadEnrollments(); });
    bindForm('userForm', 'admin/users', async r => { toast('Пользователь создан: ' + r.username); await loadUsers(); });
    bindForm('groupForm', 'admin/groups', async () => { toast('Группа создана'); await loadGroups(); });
    if (!firstTab) return;
    const requested=requestedCabinetTab();
    if (requested) requested.click();
    else await safe(sections[firstTab])();
    const clientMatch = location.hash.match(/^#client-(\d+)$/);
    if (clientMatch && crmCan('clients')) { showTab('clients'); await openClient(Number(clientMatch[1])); }
    else {
      await enableCabinetTour(me);
      // «Обучение со стрелками» из колонки мессенджера
      if (location.hash === '#tour') { history.replaceState(null, '', location.pathname + location.search); document.getElementById('startCrmTour')?.click(); }
    }
  } catch (e) { toast(e.message, true); }
})();
