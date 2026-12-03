// Кабинет ученика
let dash = null;
let currentCourseId = null;

// ---------- Главная ----------
async function loadHome() {
  dash = await api('student/dashboard');
  const box = document.getElementById('homeBox');
  if (!dash.courses.length) {
    box.innerHTML = '<h2>Главная</h2><div class="card empty">Вы пока не зачислены ни на один курс. Обратитесь к администратору учебного центра.</div>';
    return;
  }
  const c = dash.courses[0];
  currentCourseId = currentCourseId || c.course.id;
  box.innerHTML = `
    <h2>Главная</h2>
    <div class="card continue">
      <div class="meta">Текущий курс · ${esc(c.course.title)}</div>
      ${c.continue_lesson
        ? `<h3>${esc(c.continue_lesson.title)}</h3><button id="continueBtn">Продолжить обучение</button>`
        : '<h3>Все уроки пройдены 🎉</h3>'}
    </div>
    <div class="grid3">
      <div class="card"><div class="meta">Пройдено</div><div class="stat">${c.progress.percent}%</div>
        ${progressBar(c.progress.percent)}<div class="meta">${c.progress.lessons_done} из ${c.progress.lessons_total} уроков</div></div>
      <div class="card"><div class="meta">Осталось доступа</div>
        <div class="stat">${c.days_left === null ? '∞' : c.days_left + ' дн.'}</div>
        <div class="meta">${c.access_until ? 'до ' + fmtDate(c.access_until) : 'без ограничения'}</div></div>
      <div class="card"><div class="meta">Преподаватель</div>
        <div style="font-weight:600;margin-top:6px">${esc(c.teacher ? c.teacher.name : 'не назначен')}</div>
        <div class="meta">${c.group ? 'Группа ' + esc(c.group.name) : ''}</div></div>
    </div>
    <h2 style="margin-top:28px">Ближайшие задания</h2>
    ${dash.upcoming.length ? dash.upcoming.map(u => `
      <div class="card row">
        <div><b>${esc(u.assignment.title)}</b> ${badge(u.status, u.status_label)}
          <div class="meta">Урок «${esc(u.lesson.title)}»${u.due ? ' · срок ' + fmtDate(u.due) : ''}
          ${u.overdue ? ' · <b style="color:var(--red)">просрочено</b>' : ''}</div></div>
        <button class="secondary small" data-lesson="${u.lesson.id}">Открыть</button>
      </div>`).join('') : '<div class="card empty">Новых заданий нет</div>'}
    <h2 style="margin-top:28px">Комментарии преподавателя</h2>
    ${dash.comments.length ? dash.comments.map(r => `
      <div class="card">
        <div><b>${esc(r.assignment)}</b> · ${esc(r.decision_label)}${r.score !== null ? ' · оценка ' + r.score : ''}</div>
        ${r.comment ? `<div class="hw-answer teacher-comment">${esc(r.comment)}</div>` : ''}
        <div class="meta">${esc(r.reviewer ? r.reviewer.name : '')}, ${fmtDateTime(r.created_at)}</div>
      </div>`).join('') : '<div class="card empty">Пока нет комментариев</div>'}`;
  const cont = document.getElementById('continueBtn');
  if (cont) cont.onclick = safe(() => openLesson(c.continue_lesson.id));
  box.querySelectorAll('[data-lesson]').forEach(b => b.onclick = safe(() => openLesson(+b.dataset.lesson)));
}

// ---------- Мои курсы ----------
async function loadCourse() {
  if (!dash) await loadHome();
  const box = document.getElementById('courseBox');
  if (!dash.courses.length) { box.innerHTML = '<div class="card empty">Курсов нет</div>'; return; }
  const switcher = dash.courses.length > 1 ? `<div class="kid-switch">${dash.courses.map(c =>
    `<button class="${c.course.id === currentCourseId ? '' : 'secondary'}" data-course="${c.course.id}">${esc(c.course.title)}</button>`).join('')}</div>` : '';
  const tree = await api('student/courses/' + currentCourseId);
  box.innerHTML = `
    ${switcher}
    <h2>${esc(tree.title)}</h2>
    <div class="card"><div class="meta">${esc(tree.access_mode_label)} · пройдено ${tree.progress.lessons_done} из ${tree.progress.lessons_total}</div>
      ${progressBar(tree.progress.percent)}</div>
    ${tree.modules.map(m => `
      <div class="module-title">${esc(m.title)}</div>
      ${m.lessons.map(l => `
        <div class="card lesson-item ${l.done ? 'done' : ''} ${l.open ? '' : 'locked'}" data-lesson="${l.open ? l.id : ''}">
          <div class="mark">${l.done ? '✓' : l.open ? (l.has_video ? '▶' : '•') : '🔒'}</div>
          <div class="grow"><div>${esc(l.title)}</div>
            <div class="meta">${l.has_video ? 'Видеоурок' : 'Материал'}${l.assignments.length ? ' · задание: ' + l.assignments.map(a => esc(a.title)).join(', ') : ''}
            ${!l.open ? (l.opens_at ? ' · откроется ' + fmtDateTime(l.opens_at) : ' · откроется после предыдущего урока') : ''}</div></div>
        </div>`).join('')}
      ${(m.quizzes || []).map(q=>`<button class="secondary" data-module-quiz="${q.id}">Перейти к тесту «${esc(q.title)}»</button>`).join('')}`).join('')}`;
  box.querySelectorAll('[data-lesson]').forEach(el => {
    if (el.dataset.lesson) el.onclick = safe(() => openLesson(+el.dataset.lesson));
  });
  box.querySelectorAll('[data-module-quiz]').forEach(button => {
    button.onclick = () => {
      document.getElementById('quizBox').dataset.targetQuiz = button.dataset.moduleQuiz;
      showTab('quizzes');
    };
  });
  box.querySelectorAll('[data-course]').forEach(b => b.onclick = safe(async () => { currentCourseId = +b.dataset.course; await loadCourse(); }));
}

// ---------- Урок и видео ----------
let tracker = null;

function trackVideo(video, lessonId, startAt) {
  // Отправляем на сервер место остановки и реально просмотренные отрезки.
  // Перемотка начинает новый отрезок, поэтому «промотал до конца» не засчитывается.
  let segStart = null, last = null, segments = [];
  const close = () => { if (segStart !== null && last > segStart) segments.push([segStart, last]); segStart = null; };
  const flush = (keepalive = false) => {
    close();
    const body = { position: video.currentTime || 0, segments, duration: isFinite(video.duration) ? video.duration : 0 };
    segments = [];
    if (!video.paused) segStart = video.currentTime;
    return fetch(`/api/lessons/${lessonId}/progress`, {
      method: 'POST', credentials: 'same-origin', keepalive,
      headers: { 'Content-Type': 'application/json', 'X-CSRFToken': getCookie('csrftoken') },
      body: JSON.stringify(body),
    }).then(r => r.json()).then(p => {
      const info = document.getElementById('watchInfo');
      if (info && p.watched_seconds !== undefined) info.textContent =
        `Просмотрено ${Math.round(p.watched_seconds)} из ${Math.round(body.duration)} с${p.completed ? ' · урок засчитан ✓' : ''}`;
    }).catch(() => {});
  };
  video.addEventListener('loadedmetadata', () => {
    if (startAt > 1 && startAt < video.duration - 3) video.currentTime = startAt;
  });
  video.addEventListener('timeupdate', () => {
    const t = video.currentTime;
    if (video.paused || video.seeking) return;
    if (segStart === null || last === null || t < last || t - last > 2) { close(); segStart = t; }
    last = t;
  });
  video.addEventListener('seeking', () => close());
  video.addEventListener('pause', () => flush());
  video.addEventListener('ended', () => flush());
  const timer = setInterval(() => { if (!video.paused) flush(); }, 10000);
  const onHide = () => { if (document.visibilityState === 'hidden') flush(true); };
  document.addEventListener('visibilitychange', onHide);
  return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onHide); flush(true); };
}

async function openLesson(id) {
  if (tracker) { tracker(); tracker = null; }
  const l = await api('lessons/' + id);
  document.querySelectorAll('nav button[data-tab]').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === 'lesson'));
  const box = document.getElementById('lessonBox');
  const p = l.progress || {};
  box.innerHTML = `
    <button class="secondary small back" id="backBtn">← К курсу</button>
    <div class="meta">${esc(l.course.title)} · ${esc(l.module)}</div>
    <h2>${esc(l.title)}</h2>
    ${l.video_url ? `<div class="video-wrap"><video id="video" controls playsinline preload="metadata"
        controlslist="nodownload" oncontextmenu="return false" src="${esc(l.video_url)}"></video></div>
      <div class="meta" id="watchInfo">${p.position > 1 ? 'Продолжите с ' + Math.floor(p.position / 60) + ':' + String(Math.floor(p.position % 60)).padStart(2, '0') : ''}
        ${p.completed ? ' · урок засчитан ✓' : ''}</div>` : ''}
    ${l.body ? `<div class="card lesson-body" style="margin-top:14px">${esc(l.body)}</div>` : ''}
    ${!l.video_url && !l.assignments.length ? `<div class="hw-actions" style="margin:6px 0 20px">
        ${p.completed ? '<span class="badge st-accepted">Изучено ✓</span>' : '<button id="doneBtn">Отметить изученным</button>'}</div>` : ''}
    ${l.assignments.map(a => assignmentHtml(a)).join('')}`;
  document.getElementById('backBtn').onclick = () => showTab('courses');
  const video = document.getElementById('video');
  if (video) tracker = trackVideo(video, l.id, p.position || 0);
  const done = document.getElementById('doneBtn');
  if (done) done.onclick = safe(async () => { await api(`lessons/${l.id}/complete`, { method: 'POST' }); toast('Урок отмечен изученным'); openLesson(l.id); });
  box.querySelectorAll('form[data-assignment]').forEach(f => f.onsubmit = safe(async e => {
    e.preventDefault();
    const fd = new FormData(f);
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await api(`assignments/${f.dataset.assignment}/submit`, { method: 'POST', form: fd });
      toast('Работа отправлена преподавателю');
      dash = null;
      openLesson(l.id);
    } finally { btn.disabled = false; }
  }));
  box.querySelectorAll('[data-draft]').forEach(b => b.onclick = safe(async () => {
    const text = document.getElementById('text_' + b.dataset.draft).value;
    await api(`assignments/${b.dataset.draft}/draft`, { method: 'POST', body: { text } });
    toast('Черновик сохранён');
  }));
  window.scrollTo(0, 0);
}

function assignmentHtml(a) {
  const s = a.submission;
  return `
    <div class="card">
      <div class="hw-head"><div><b>Задание:</b> ${esc(a.title)} ${s ? badge(s.status, s.status_label) : badge('not_started', 'Не начато')}</div>
        ${s && s.score !== null ? `<div class="j-grade">${s.score} / ${a.max_score}</div>` : ''}</div>
      <div class="hw-desc">${esc(a.description)}</div>
      ${versionsHtml(s)}
      ${a.can_submit ? `
        <form class="hw-form" data-assignment="${a.id}">
          ${s && s.status === 'needs_work' ? '<div class="meta" style="margin-bottom:6px">Исправьте работу по комментарию и отправьте новую версию:</div>' : ''}
          <textarea name="text" id="text_${a.id}" placeholder="Напишите ответ…">${esc(s ? s.draft_text : '')}</textarea>
          <input type="file" name="files" multiple accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.odt,.ods,.odp,.csv,.rtf" style="margin-bottom:10px">
          <div class="hw-actions">
            <button type="submit">Отправить на проверку</button>
            <button type="button" class="secondary" data-draft="${a.id}">Сохранить черновик</button>
          </div>
        </form>` : ''}
    </div>`;
}

// ---------- Мои работы ----------
// ---------- Оплата (п. 6 ТЗ) ----------
const rub = n => (Math.round((n || 0) * 100) / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';
const day = s => new Date(s + 'T12:00:00').toLocaleDateString('ru-RU');

async function showPaymentNotice(student) {
  const key = 'tochka-rosta.payment-notice.' + student.id;
  try {
    if (student.last_login && localStorage.getItem(key) === student.last_login) return;
  } catch { /* The notice also works without browser storage. */ }

  const { contracts } = await api('student/payments');
  const overdue = contracts.filter(contract => contract.debt > 0);
  if (!overdue.length) return;

  const dialog = document.getElementById('paymentNotice');
  document.getElementById('overdueContracts').innerHTML = overdue.map(contract => {
    const dates = contract.schedule.filter(item => item.overdue).map(item => day(item.due_date));
    const payer = contract.payer === 'organization'
      ? 'Оплачивает ' + esc(contract.organization?.name || 'организация') : 'К оплате';
    return `<section class="notice-contract">
      <h3>${esc(contract.course.title)}</h3>
      <div class="meta">Договор № ${esc(contract.number)}</div>
      <p>${payer} · <strong>${rub(contract.debt)}</strong></p>
      <div class="meta">Срок по графику — ${dates.join(', ')}</div>
    </section>`;
  }).join('');
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'payments') {
      showTab('payments');
      document.querySelector('nav [data-tab="payments"]').focus();
    }
  }, { once: true });
  dialog.showModal();
  try { localStorage.setItem(key, student.last_login); } catch { /* Memory-only browsing. */ }
}

async function loadPayments() {
  const { contracts } = await api('student/payments');
  document.getElementById('paymentsBox').innerHTML = contracts.length ? contracts.map(k => `
    <div class="card">
      <div class="row"><div><b>${esc(k.course.title)}</b><div class="meta">Договор № ${esc(k.number)} от ${day(k.signed_at)}
        ${k.organization ? ' · оплачивает ' + esc(k.organization.name) : ''}</div></div>
        ${badge(k.payment_status === 'paid' ? 'accepted' : k.debt > 0 ? 'rejected' : 'needs_work', k.debt > 0 ? 'Есть просроченный платёж' : k.payment_status_label)}</div>
      ${['credit','split'].includes(k.financing)?'<p class="meta">'+(k.financing==='credit'?'Банковский кредит':'Сплит')+' · даты ваших платежей указаны в графике партнёра.</p>':''}
      ${progressBar(k.total ? k.paid * 100 / k.total : 100)}
      <div class="meta">Оплачено ${rub(k.paid)} из ${rub(k.total)}${k.discount ? ' (скидка ' + rub(k.discount) + ')' : ''}
        ${k.next_payment ? ` · следующий платёж <b>${rub(k.next_payment.amount)}</b> до ${day(k.next_payment.due_date)}` : ''}</div>
      ${k.schedule.length > 1 ? `<table class="mini" style="margin-top:10px">${k.schedule.map(s => `<tr><td>${day(s.due_date)}</td><td>${rub(s.amount)}</td>
        <td>${s.paid ? badge('accepted', 'оплачен') : s.overdue ? badge('rejected', 'просрочен') : badge('submitted', 'ожидается')}</td></tr>`).join('')}</table>` : ''}
      ${k.payments.length ? `<div class="mini-h" style="margin-top:12px">История платежей</div><table class="mini">${k.payments.map(p => `<tr class="${p.kind}">
        <td>${day(p.paid_at)}</td><td>${p.kind === 'refund' ? '−' : ''}${rub(p.amount)}</td><td>${esc(p.kind_label)} · ${esc(p.method_label)}</td></tr>`).join('')}</table>` : ''}
    </div>`).join('') + '<div class="meta">Вопросы по оплате — администратору учебного центра. Данные банковских карт платформа не хранит.</div>'
    : '<div class="card empty">Договоров пока нет</div>';
}

async function loadWorks() {
  dash = await api('student/dashboard');
  const box = document.getElementById('worksBox');
  box.innerHTML = dash.submissions.length ? dash.submissions.map(s => `
    <div class="card row">
      <div><b>${esc(s.assignment.title)}</b> ${badge(s.status, s.status_label)}
        <div class="meta">${esc(s.course.title)} · урок «${esc(s.lesson.title)}» · обновлено ${fmtDateTime(s.updated_at)}</div></div>
      <div style="display:flex;gap:12px;align-items:center">
        ${s.score !== null ? `<span class="j-grade">${s.score} / ${s.max_score}</span>` : ''}
        <button class="secondary small" data-lesson="${s.lesson.id}">Открыть</button></div>
    </div>`).join('') : '<div class="card empty">Вы ещё не отправляли работ</div>';
  box.querySelectorAll('[data-lesson]').forEach(b => b.onclick = safe(() => openLesson(+b.dataset.lesson)));
}

(async () => {
  try {
    const student = await requireRole('student');
    setupTabs(safe(async tab => {
      if (tracker) { tracker(); tracker = null; }
      if (tab === 'home') await loadHome();
      if (tab === 'courses') await loadCourse();
      if (tab === 'quizzes') await loadStudentQuizzes();
      if (tab === 'works') await loadWorks();
      if (tab === 'payments') await loadPayments();
    }));
    await Promise.all([loadHome(), showPaymentNotice(student)]);
    await enableCabinetTour(student);
  } catch (e) { toast(e.message, true); }
})();
