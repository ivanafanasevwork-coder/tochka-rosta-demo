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

const journalQuiz = document.getElementById('journalQuiz');
const journalPicker = document.getElementById('journalPicker');
const journalRows = document.getElementById('journalRows');
let journalRequest = 0;

function attemptAnswers(questions, answers) {
  return questions.map((question, index) => {
    const selected = answers[index];
    const correct = selected === question.correct;
    return `<li><p><strong>${esc(question.text)}</strong>
      ${badge(correct ? 'accepted' : 'needs_work', correct ? 'Верно' : 'Ошибка')}</p>
      <p>Ответ ученика: ${esc(question.choices[selected])}</p>
      ${correct ? '' : `<p>Правильный ответ: ${esc(question.choices[question.correct])}</p>`}</li>`;
  }).join('');
}

async function openQuizHistory(quiz, name, button) {
  const roster = journalRows.querySelector('.journal-roster');
  roster.hidden = true;
  const panel = document.createElement('section');
  panel.className = 'journal-history';
  panel.innerHTML = `<button class="small secondary" type="button">← К списку учеников</button>
    <h3>${esc(name)}</h3><div class="attempts-list">Загрузка попыток…</div>`;
  journalRows.append(panel);
  const back = panel.querySelector('button');
  back.onclick = () => {
    panel.remove();
    roster.hidden = false;
    button.focus();
  };
  back.focus();
  const list = panel.querySelector('.attempts-list');
  try {
    const data = await api(`teacher/quizzes/${quiz.id}/history?enrollment=${button.dataset.enrollment}`);
    if (!panel.isConnected) return;
    list.innerHTML = data.attempts.map(a => `<details class="card">
      <summary><b>Попытка ${a.number}</b> · ${fmtDateTime(a.submitted_at)} · ${scoreLabel(a)}
      ${badge(a.passed ? 'accepted' : 'needs_work', stateLabel(a))}</summary>
      <ol></ol></details>`).join('') || 'Отправленных попыток пока нет.';
    list.querySelectorAll('details').forEach((item, i) => {
      const answers = item.querySelector('ol');
      item.ontoggle = () => {
        if (!item.open || answers.childElementCount) return;
        const a = data.attempts[i];
        if (a.state === 'expired' || a.state === 'active') {
          answers.textContent = 'Ответы не отправлены.';
          return;
        }
        answers.innerHTML = a.paper ? assessmentReview(a) : attemptAnswers(data.questions, a.answers);
        if (a.state === 'pending') {
          const form = document.createElement('form');
          form.innerHTML = a.paper.map((q,j) => q.kind === 'text' ?
            `<label>Вопрос ${j+1} · баллы из ${q.points}<input type="number" required min="0" max="${q.points}"></label>` : '').join('') +
            '<button type="submit">Сохранить оценку</button>';
          item.append(form);
          form.onsubmit = safe(async event => {
            event.preventDefault();
            const submit = form.querySelector('button');
            if (submit.disabled) return;
            submit.disabled = true;
            try {
              await api('teacher/attempts/'+a.id+'/review', {method:'POST',
                body:{scores:[...form.querySelectorAll('input')].map(input=>Number(input.value))}});
              toast('Оценка сохранена');
              await loadJournalRows();
            } finally {submit.disabled=false;}
          });
        }
      };
      if (i === 0) item.open = true;
    });
  } catch (err) { list.textContent = err.message; }
}

async function loadJournalRows() {
  const request = ++journalRequest;
  journalRows.textContent = 'Загрузка результатов…';
  try {
    const { quiz, students } = await api('teacher/quizzes/' + journalQuiz.value + '/results');
    if (request !== journalRequest) return;
    if (!students.length) {
      journalRows.textContent = 'Для этого теста пока нет учеников с доступом или результатами.';
      return;
    }
    journalRows.innerHTML = `<div class="journal-roster"><p class="meta">Проходной балл — ${quiz.pass_percent}%. Сдали ${students.filter(s => s.passed).length} из ${students.length}.</p>
      <div class="card table-wrap"><table aria-label="Результаты выбранного теста">
        <thead><tr><th>Ученик</th><th>Результат</th><th>Лучший балл</th><th>Попытки</th></tr></thead>
        <tbody>${students.map(s => {
          let status = '<span class="badge soon">Нет попыток</span>';
          if (s.passed) status = badge('accepted', 'Сдан');
          else if (attemptStates[s.state]) status = badge('in_progress', attemptStates[s.state]);
          else if (s.used) status = badge('needs_work', s.used >= quiz.max_attempts ? 'Не сдан · лимит исчерпан' : 'Пока не сдан');
          return `<tr><th scope="row">${esc(s.name)}</th><td>${status}</td>
            <td>${s.best === null ? '—' : s.best + ' из ' + (s.possible ?? quiz.question_count)}</td>
            <td>${s.used} из ${quiz.max_attempts}
              ${s.used ? `<button type="button" class="small secondary" data-enrollment="${s.enrollment}"
                aria-label="Открыть попытки: ${esc(s.name)}">Открыть попытки</button>` : ''}</td></tr>`;
        }).join('')}</tbody></table></div></div>`;
    for (const button of journalRows.querySelectorAll('[data-enrollment]')) {
      const name = button.closest('tr').querySelector('th').textContent;
      button.onclick = () => openQuizHistory(quiz, name, button);
    }
  } catch (err) {
    if (request === journalRequest) journalRows.textContent = err.message;
  }
}

async function loadQuizJournal() {
  const request = ++journalRequest;
  const previous = journalQuiz.value;
  journalPicker.hidden = true;
  journalRows.textContent = 'Загрузка журнала…';
  try {
    const { quizzes } = await api('teacher/quizzes');
    if (request !== journalRequest) return;
    journalQuiz.replaceChildren(...quizzes.map(q => new Option(q.title + ' · ' + q.course, q.id)));
    if (!quizzes.length) {
      journalRows.textContent = 'Опубликуйте первый тест во вкладке «Тесты», и здесь появится журнал.';
      return;
    }
    if (quizzes.some(q => String(q.id) === previous)) journalQuiz.value = previous;
    journalPicker.hidden = false;
    await loadJournalRows();
  } catch (err) {
    if (request === journalRequest) journalRows.textContent = err.message;
  }
}

// Ученики, которым нужно внимание (п. 12 ТЗ): только закреплённые за преподавателем
async function loadRisks(countOnly = false) {
  const box = document.getElementById('risksBox');
  const data = countOnly ? await api('control/risks') : await Control.renderRisks(box, {teacher: true});
  document.getElementById('riskCount').textContent = data.rows.length || '';
}

(async () => {
  try {
    const me = await requireRole('teacher');
    StaffHub.start(me);
    journalQuiz.onchange = loadJournalRows;
    setupTabs(safe(async tab => {
      if (tab === 'quizzes') await loadTeacherQuizzes();
      if (tab === 'quizResults') await loadQuizJournal();
      if (tab === 'review') await loadQueue();
      if (tab === 'students') await loadStudents();
      if (tab === 'risks') await loadRisks();
    }));
    loadRisks(true).catch(() => {});
    if (location.hash === '#risks') showTab('risks');
    document.getElementById('statusFilter').onchange = safe(loadQueue);
    const requested=requestedCabinetTab();
    if (requested) requested.click();
    else await loadQueue();
    await enableCabinetTour(me);
  } catch (e) { toast(e.message, true); }
})();
