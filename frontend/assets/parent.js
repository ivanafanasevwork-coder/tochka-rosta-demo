// Кабинет использует только ресурсы, отобранные сервером для родителя.
const childSelect = document.getElementById('childSelect');
const selectorBox = document.getElementById('parentSelector');
const familyContent = document.getElementById('familyContent');
const price = value => Number(value).toLocaleString('ru-RU', { style: 'currency', currency: 'RUB' });
const dateLabel = value => new Date(value.length === 10 ? value + 'T12:00:00' : value).toLocaleDateString('ru-RU');
const empty = message => '<p class="card empty">' + message + '</p>';
let generation = 0;

function paymentCard(contract) {
  const schedule = contract.schedule.map(s => `<li>${dateLabel(s.due_date)} · ${price(s.amount)} · ${s.paid ? 'Оплачено' : s.overdue ? 'Просрочено' : 'Ожидается'}</li>`);
  const history = contract.payments.map(p => `<li>${dateLabel(p.date)} · ${esc(p.kind)} · ${price(p.amount)}</li>`);
  return `<article class="card"><h3>${esc(contract.course)}</h3><p class="meta">Договор № ${esc(contract.number)}</p>
    ${['credit','split'].includes(contract.financing) ? `<p>${contract.financing==='credit'?'Банковский кредит':'Сплит'} · центр получил ${price(contract.paid)} из ${price(contract.total)}. Даты платежей семьи указаны в графике партнёра.</p>` : `<p>Оплачено ${price(contract.paid)} из ${price(contract.total)}. Остаток — ${price(contract.remaining)}.</p>`}
    ${contract.debt > 0 ? `<p class="debt">Просрочено: ${price(contract.debt)}</p>` : ''}
    ${schedule.length ? `<details><summary data-payment-schedule>График платежей</summary><ul>${schedule.join('')}</ul></details>` : ''}
    ${history.length ? `<details><summary>История оплат</summary><ul>${history.join('')}</ul></details>` : ''}
  </article>`;
}

async function selectChild() {
  const generationAtStart = ++generation;
  familyContent.textContent = 'Загрузка…';
  try {
    const data = await api('parent/children/' + encodeURIComponent(childSelect.value));
    if (generation !== generationAtStart) return;
    familyContent.innerHTML = `<h2 class="c-h2" id="familyProgress">Прогресс</h2>${data.courses.map(c =>
      `<article class="card"><h3>${esc(c.title)}</h3>${progressBar(c.progress.percent)}
      <p>Пройдено уроков: ${c.progress.lessons_done} из ${c.progress.lessons_total} · ${c.progress.percent}%</p></article>`).join('') || empty('Пока нет курсов.')}
      <h2 class="c-h2" id="familyAssignments">Задания</h2>${data.assignments.map(a => `<article class="card"><h3>${esc(a.title)}</h3>
      ${a.description ? `<p class="lesson-body">${esc(a.description)}</p>` : ''}
      <p class="meta">${esc(a.course)} · ${esc(a.status)}${a.due ? ' · до ' + dateLabel(a.due) : ''}${a.score != null ? ' · оценка ' + esc(a.score) : ''}</p></article>`).join('') || empty('Заданий пока нет.')}
      <h2 class="c-h2" id="familyResults">Результаты тестов</h2>${data.quiz_results.map(a => `<article class="card"><h3>${esc(a.title)}</h3>
      <p class="meta">${esc(a.course)} · Попытка ${a.number} · ${fmtDateTime(a.submitted_at)}</p>
      <p>${badge(a.passed ? 'accepted' : 'needs_work', stateLabel(a))} Баллы: ${scoreLabel(a)}</p></article>`).join('') || empty('Ребёнок пока не отправлял ответы на тесты.')}
      <h2 class="c-h2" id="familyPayments">Оплаты</h2>${data.contracts.map(paymentCard).join('') || empty('Договоров пока нет.')}`;
  } catch (err) {
    if (generation === generationAtStart) familyContent.textContent = 'Данные ребёнка недоступны. ' + err.message;
  }
}

async function loadChildren() {
  const generationAtStart = ++generation;
  selectorBox.hidden = true;
  familyContent.textContent = 'Загрузка…';
  try {
    const children = await api('parent/children');
    if (generation !== generationAtStart) return;
    const previous = childSelect.value;
    childSelect.innerHTML = children.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    if (!children.length) {
      familyContent.textContent = 'К вашему аккаунту пока не привязаны дети. Обратитесь к администратору учебного центра.';
      return;
    }
    if (children.some(c => String(c.id) === previous)) childSelect.value = previous;
    selectorBox.hidden = false;
    await selectChild();
  } catch (err) {
    if (generation === generationAtStart) familyContent.textContent = err.message;
  }
}

(async () => {
  try {
    const me = await requireRole('parent');
    ClientApp.start(me);
    setupTabs(safe(async tab => { window.scrollTo(0, 0); if (tab === 'messenger') await ClientApp.openMessages(); }));
    childSelect.onchange = selectChild;
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loadChildren(); });
    window.addEventListener('pageshow', e => { if (e.persisted) loadChildren(); });
    await loadChildren();
    await enableCabinetTour(me);
  } catch (err) { familyContent.textContent = err.message; }
})();
