// Кабинет преподавателя
async function updateCounter() {
  const pending = await api('teacher/queue?status=pending');
  document.getElementById('reviewCount').textContent = pending.length || '';
}

async function loadQueue() {
  const status = document.getElementById('statusFilter').value;
  const list = await api('teacher/queue?status=' + status);
  const box = document.getElementById('queueBox');
  box.innerHTML = list.length ? list.map(s => `
    <div class="card" id="sub_${s.id}">
      <div class="row">
        <div><b>${esc(s.student.name)}</b> ${badge(s.status, s.status_label)}
          <div class="meta">${esc(s.course.title)} · урок «${esc(s.lesson.title)}» · задание «${esc(s.assignment.title)}»</div>
          <div class="meta">Обновлено ${fmtDateTime(s.updated_at)}</div></div>
        <button class="small" data-open="${s.id}">${['submitted', 'reviewing'].includes(s.status) ? 'Проверить' : 'Открыть'}</button>
      </div>
      <div class="detail"></div>
    </div>`).join('') : '<div class="card empty">Работ нет</div>';
  box.querySelectorAll('[data-open]').forEach(b => b.onclick = safe(() => openSubmission(+b.dataset.open)));
  await updateCounter();
}

async function openSubmission(id) {
  let s = await api('submissions/' + id);
  if (s.status === 'submitted' && s.can_review) s = await api(`submissions/${id}/take`, { method: 'POST' }).then(() => api('submissions/' + id));
  const card = document.getElementById('sub_' + id);
  card.querySelector('.badge').outerHTML = badge(s.status, s.status_label);
  const detail = card.querySelector('.detail');
  const canReview = s.can_review && ['submitted', 'reviewing'].includes(s.status);
  detail.innerHTML = `
    <div class="hw-desc" style="margin-top:12px"><b>Задание:</b> ${esc(s.assignment.description)}</div>
    ${versionsHtml(s)}
    ${canReview ? `
      <form class="grade-form" style="flex-wrap:wrap" id="rf_${id}">
        <select name="decision" required>
          <option value="accepted">Принять</option>
          <option value="needs_work">Вернуть на доработку</option>
          <option value="rejected">Не принять</option>
        </select>
        <select name="score">
          <option value="">Без оценки</option>
          ${Array.from({ length: s.max_score + 1 }, (_, i) => s.max_score - i).map(n => `<option value="${n}">${n}</option>`).join('')}
        </select>
        <input name="comment" placeholder="Комментарий ученику">
        <button type="submit">Сохранить решение</button>
      </form>` : ''}`;
  const form = document.getElementById('rf_' + id);
  if (form) form.onsubmit = safe(async e => {
    e.preventDefault();
    const d = formData(form);
    await api(`submissions/${id}/review`, { method: 'POST', body: d });
    toast('Решение сохранено, ученик его увидит');
    await loadQueue();
  });
}

async function loadStudents() {
  const rows = await api('teacher/students');
  document.getElementById('studentsBox').innerHTML = rows.length ? `
    <div class="card table-wrap"><table>
      <thead><tr><th>Ученик</th><th>Курс</th><th>Прогресс</th><th>Видео, мин</th><th>Просрочено</th><th>Последний вход</th></tr></thead>
      <tbody>${rows.map(r => `<tr>
        <td><b>${esc(r.student.name)}</b><div class="meta">${esc(r.group || 'индивидуально')} · ${esc(r.status_label)}</div></td>
        <td>${esc(r.course)}</td>
        <td style="min-width:120px">${r.progress.percent}%${progressBar(r.progress.percent)}</td>
        <td>${r.watched_minutes}</td>
        <td>${r.overdue ? `<b style="color:var(--red)">${r.overdue}</b>` : '—'}</td>
        <td>${fmtDateTime(r.last_login)}</td></tr>`).join('')}</tbody>
    </table></div>` : '<div class="card empty">За вами пока не закреплены ученики</div>';
}

(async () => {
  try {
    await requireRole('teacher');
    setupTabs(safe(async tab => { if (tab === 'review') await loadQueue(); if (tab === 'students') await loadStudents(); }));
    document.getElementById('statusFilter').onchange = safe(loadQueue);
    await loadQueue();
  } catch (e) { toast(e.message, true); }
})();
