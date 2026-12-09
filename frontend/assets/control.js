// Контроль обучения (п. 12 ТЗ) и уведомления (п. 17): разделы CRM, вкладка преподавателя и колокольчик в кабинетах.
const Control = (() => {
  let filter = '';
  const kindTone = {not_started: 'needs_work', inactive: 'needs_work', behind: 'needs_work', failed_quiz: 'rejected',
    overdue: 'rejected', unreviewed: 'submitted', ending: 'needs_work', attestation: 'rejected'};
  const ago = iso => { if (!iso) return 'ни разу'; const d = Math.floor((Date.now() - new Date(iso)) / 864e5); return d < 1 ? 'сегодня' : d + ' дн. назад'; };

  async function renderRisks(box, {teacher = false} = {}) {
    const data = await api('control/risks' + (filter ? '?kind=' + encodeURIComponent(filter) : ''));
    const total = Object.values(data.counts).reduce((a, b) => a + b, 0);
    const chips = `<div class="control-chips" role="group" aria-label="Отбор по причине">
      <button type="button" data-kind="" aria-pressed="${!filter}">Все</button>
      ${Object.entries(data.kinds).map(([k, label]) => `<button type="button" data-kind="${k}" aria-pressed="${filter === k}" ${data.counts[k] || filter === k ? '' : 'disabled'}>
        ${esc(label)} <b>${data.counts[k]}</b></button>`).join('')}</div>`;
    box.innerHTML = chips + (data.rows.length ? `<div class="card table-wrap control-table"><table>
      <thead><tr><th>Ученик</th><th>Курс</th>${teacher ? '' : '<th>Преподаватель</th>'}<th>Прогресс</th><th>Был в кабинете</th><th>Что не так</th></tr></thead>
      <tbody>${data.rows.map(r => `<tr>
        <td><b>${esc(r.student.name)}</b><div class="meta">@${esc(r.student.username)}${r.group ? ' · ' + esc(r.group) : ''}</div></td>
        <td>${esc(r.course.title)}${r.access_until ? `<div class="meta">доступ до ${new Date(r.access_until).toLocaleDateString('ru-RU')}</div>` : ''}</td>
        ${teacher ? '' : `<td>${esc(r.teacher ? r.teacher.name : 'не назначен')}</td>`}
        <td>${progressBar(r.progress)}<span class="meta">${r.progress}%</span></td>
        <td>${ago(r.student.last_login)}</td>
        <td><ul class="control-problems">${r.problems.map(p => `<li>${badge(kindTone[p.kind] || 'needs_work', p.label)}<span>${esc(p.details)}</span></li>`).join('')}</ul></td>
      </tr>`).join('')}</tbody></table></div>`
      : `<div class="card empty">${total || filter ? 'По этой причине никого нет.' : 'Все ученики учатся по плану — проблем не найдено.'}</div>`) +
      `<p class="meta control-checked">Проверено ${new Date(data.checked_at).toLocaleString('ru-RU')}. Список строится автоматически по текущим данным.</p>`;
    box.querySelectorAll('[data-kind]').forEach(b => b.onclick = safe(async () => { filter = b.dataset.kind; await renderRisks(box, {teacher}); }));
    return data;
  }

  const settingLabels = {
    not_started_days: ['Не приступил к обучению', 'дней после зачисления'],
    inactive_days: ['Давно не заходил', 'дней без входа'],
    behind_percent: ['Отстаёт от графика', 'процентных пунктов от ожидаемого'],
    unreviewed_days: ['Работа ждёт проверки', 'дней'],
    ending_days: ['Скоро конец доступа', 'дней до окончания'],
    payment_days: ['Напомнить об очередном платеже', 'дней до срока'],
    repeat_days: ['Повторять напоминание', 'не чаще раза в N дней'],
  };
  const switches = {remind_students: 'Напоминать ученикам', remind_parents: 'Напоминать родителям', remind_teachers: 'Ежедневная сводка преподавателям'};

  async function loadControl() {
    const canEdit = staffHasAccess(crmMe, 'control', true);
    const head = document.getElementById('controlActions');
    head.innerHTML = canEdit ? '<button type="button" id="controlRun">Отправить напоминания сейчас</button>' : '';
    const run = document.getElementById('controlRun');
    if (run) run.onclick = safe(async () => {
      run.disabled = true;
      try {
        const s = await api('control/run', {method: 'POST'});
        toast(`Отправлено: отстающим ${s.lagging}, о конце доступа ${s.ending}, преподавателям ${s.teacher_digest}, о платежах ${s.payment_due}`);
      } finally { run.disabled = false; }
    });
    await renderRisks(document.getElementById('controlBox'));
    const cfg = await api('control/settings');
    const form = document.getElementById('controlSettings');
    form.innerHTML = `<div class="control-grid">${Object.entries(settingLabels).map(([k, [title, unit]]) =>
      `<label><span>${title}</span><span class="control-num"><input type="number" min="1" max="365" name="${k}" value="${cfg[k]}" ${canEdit ? '' : 'disabled'}> <small>${unit}</small></span></label>`).join('')}</div>
      <div class="control-switches">${Object.entries(switches).map(([k, t]) => `<label><input type="checkbox" name="${k}" ${cfg[k] ? 'checked' : ''} ${canEdit ? '' : 'disabled'}> ${t}</label>`).join('')}</div>
      ${canEdit ? '<button type="submit">Сохранить условия</button>' : ''}
      <p class="meta">Напоминания отправляются раз в день автоматически (команда <code>run_reminders</code> на сервере) или кнопкой выше. Повтор в тот же период не дублируется.</p>`;
    form.onsubmit = safe(async e => {
      e.preventDefault();
      const body = {};
      Object.keys(settingLabels).forEach(k => body[k] = Number(form.elements[k].value));
      Object.keys(switches).forEach(k => body[k] = form.elements[k].checked);
      await api('control/settings', {method: 'PUT', body});
      toast('Условия сохранены');
      await renderRisks(document.getElementById('controlBox'));
    });
  }

  async function loadNotify() {
    const canEdit = staffHasAccess(crmMe, 'notify', true);
    const data = await api('notify/templates');
    const box = document.getElementById('notifyTemplates');
    box.innerHTML = `<p class="meta">В тексте можно использовать подстановки: ${data.placeholders.map(p => '<code>{' + p + '}</code>').join(' ')}.
      Канал «Почта» работает, когда на сервере указан почтовый сервер; SMS — когда подключён SMS-сервис.</p>` +
      data.templates.map(t => `<details class="card notify-tpl" ${t.enabled ? '' : 'data-off'}>
        <summary><b>${esc(t.label)}</b> <span class="meta">${esc(t.recipients)}</span>
          <span class="notify-tags">${t.enabled ? t.channels.map(c => `<i>${esc(data.channels[c])}</i>`).join('') : '<i class="off">выключено</i>'}${t.custom ? '<i>изменён</i>' : ''}</span></summary>
        <form data-event="${t.event}">
          <label>Заголовок <input name="title" maxlength="200" value="${esc(t.title)}" ${canEdit ? '' : 'disabled'}></label>
          <label>Текст <textarea name="body" rows="3" maxlength="4000" ${canEdit ? '' : 'disabled'}>${esc(t.body)}</textarea></label>
          <div class="control-switches">
            <label><input type="checkbox" name="enabled" ${t.enabled ? 'checked' : ''} ${canEdit ? '' : 'disabled'}> Отправлять</label>
            ${Object.entries(data.channels).map(([c, label]) => `<label><input type="checkbox" name="ch_${c}" ${t.channels.includes(c) ? 'checked' : ''} ${canEdit ? '' : 'disabled'}> ${label}</label>`).join('')}
          </div>
          ${canEdit ? `<div class="hw-actions"><button type="submit">Сохранить</button>${t.custom ? '<button type="button" class="secondary" data-reset>Вернуть исходный текст</button>' : ''}</div>` : ''}
        </form></details>`).join('');
    box.querySelectorAll('form[data-event]').forEach(form => {
      form.onsubmit = safe(async e => {
        e.preventDefault();
        const channels = Object.keys(data.channels).filter(c => form.elements['ch_' + c].checked);
        await api('notify/templates/' + form.dataset.event, {method: 'PUT', body: {
          title: form.elements.title.value, body: form.elements.body.value, channels, enabled: form.elements.enabled.checked}});
        toast('Шаблон сохранён');
        await loadNotify();
      });
      const reset = form.querySelector('[data-reset]');
      if (reset) reset.onclick = safe(async () => { await api('notify/templates/' + form.dataset.event, {method: 'DELETE'}); toast('Исходный текст возвращён'); await loadNotify(); });
    });
    await loadLog();
  }

  async function loadLog() {
    const status = document.getElementById('notifyStatus').value, channel = document.getElementById('notifyChannel').value;
    const q = new URLSearchParams(Object.entries({status, channel}).filter(([, v]) => v));
    const rows = await api('notify/log' + (q.toString() ? '?' + q : ''));
    const tone = {sent: 'accepted', failed: 'rejected', skipped: 'needs_work'};
    document.getElementById('notifyLog').innerHTML = rows.length ? `<div class="card table-wrap"><table>
      <thead><tr><th>Когда</th><th>Кому</th><th>Событие</th><th>Канал</th><th>Статус</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td>${fmtDateTime(r.at)}</td><td>${esc(r.user.name)}${r.address ? `<div class="meta">${esc(r.address)}</div>` : ''}</td>
        <td>${esc(r.event_label)}<div class="meta">${esc(r.title)}</div></td><td>${esc(r.channel_label)}</td>
        <td>${badge(tone[r.status], r.status_label)}${r.error ? `<div class="meta">${esc(r.error)}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="card empty">Отправок пока не было</div>';
  }

  function bindLogFilters() {
    ['notifyStatus', 'notifyChannel'].forEach(id => document.getElementById(id)?.addEventListener('change', safe(loadLog)));
  }

  return {renderRisks, loadControl, loadNotify, bindLogFilters};
})();

// Колокольчик уведомлений в кабинетах ученика, родителя и преподавателя.
const NotifyBell = (() => {
  let button, panel, last = '';
  async function refresh(markOpen = false) {
    const data = await api('notifications', markOpen ? {method: 'POST', body: {}} : undefined);
    const count = button.querySelector('i');
    count.hidden = !data.unread;
    count.textContent = data.unread > 9 ? '9+' : data.unread;
    const html = data.items.length ? data.items.map(n => `<a class="bell-item ${n.read ? '' : 'unread'}" href="${esc(n.link || '#')}">
      <b>${esc(n.title)}</b><span>${esc(n.text)}</span><small>${fmtDateTime(n.at)}</small></a>`).join('')
      : '<p class="bell-empty">Уведомлений пока нет</p>';
    if (html !== last) { panel.querySelector('.bell-list').innerHTML = html; last = html; }
    return data;
  }
  function mount(slot) {
    if (!slot) return;
    slot.insertAdjacentHTML('beforeend', `<div class="bell">
      <button type="button" class="bell-btn" aria-haspopup="true" aria-expanded="false" aria-label="Уведомления" title="Уведомления">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 6-3 7-3 9h18c0-2-3-3-3-9ZM10 20a2 2 0 0 0 4 0"/></svg><i hidden></i></button>
      <div class="bell-panel" hidden><div class="bell-head"><b>Уведомления</b></div><div class="bell-list"></div></div></div>`);
    const root = slot.querySelector('.bell');
    button = root.querySelector('.bell-btn');
    panel = root.querySelector('.bell-panel');
    const show = open => { panel.hidden = !open; button.setAttribute('aria-expanded', String(open)); };
    button.onclick = safe(async () => {
      const open = panel.hidden;
      show(open);
      if (open) setTimeout(() => refresh(true).catch(() => {}), 1500);  // прочитаны после просмотра
    });
    document.addEventListener('click', e => { if (!root.contains(e.target)) show(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) { show(false); button.focus(); } });
    refresh().catch(() => {});
    setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 30000);
  }
  return {mount, refresh};
})();
