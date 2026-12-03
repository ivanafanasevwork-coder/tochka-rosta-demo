// CRM в кабинете администратора: клиенты, карточка клиента, договоры, оплаты, промокоды
const CLIENT_STATUS = { new: 'Новая заявка', in_work: 'Консультация', contract: 'Договор заключён', studying: 'Обучается', finished: 'Завершил обучение', lost: 'Отказ' };
const CLIENT_BADGE = { new: 'needs_work', in_work: 'submitted', contract: 'reviewing', studying: 'accepted', finished: 'submitted', lost: 'rejected' };
const SOURCES = { site: 'Сайт kursy-spb.com', phone: 'Звонок', referral: 'Рекомендация', employer: 'От работодателя', other: 'Другое' };
const EDUCATION = { '': 'Не указано', school: 'Среднее общее', spo: 'Среднее профессиональное', higher: 'Высшее', student: 'Получает СПО или высшее' };
const METHODS = { card: 'Картой в центре', online: 'Онлайн-оплата', invoice: 'По счёту (безналичный)', cash: 'Наличными' };
const CONTRACT_STATUS = { draft: 'Черновик', active: 'Действует', done: 'Исполнен', terminated: 'Расторгнут' };
const EVENT_KINDS = { note: 'Заметка', call: 'Звонок', meeting: 'Встреча', message: 'Письмо или сообщение' };
const PAY_BADGE = { paid: 'accepted', partial: 'needs_work', unpaid: 'rejected' };

const rub = n => (Math.round((n || 0) * 100) / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';
const options = (map, selected) => Object.entries(map).map(([v, l]) => `<option value="${v}"${v === selected ? ' selected' : ''}>${esc(l)}</option>`).join('');
const today = () => new Date().toISOString().slice(0, 10);
const dayStr = s => s ? new Date(s + (s.length === 10 ? 'T12:00:00' : '')).toLocaleDateString('ru-RU') : '—';
let crmMe = null, crmOrgs = [], crmManagers = [];

async function crmRefs() {
  const [orgs, refs] = await Promise.all([api('crm/organizations'), api('admin/options?section=clients')]);
  crmOrgs = orgs;
  crmManagers = refs.users.filter(u => ['admin', 'superadmin', 'employee'].includes(u.role));
}
const orgOptions = sel => '<option value="">— нет —</option>' + crmOrgs.map(o => `<option value="${o.id}"${o.id === sel ? ' selected' : ''}>${esc(o.name)}</option>`).join('');
const managerOptions = sel => '<option value="">— не назначен —</option>' + crmManagers.map(u => `<option value="${u.id}"${u.id === sel ? ' selected' : ''}>${esc(u.full_name)}</option>`).join('');

async function downloadCsv(kind, params = '') {
  const r = await api(`crm/export?kind=${kind}${params}`);
  const cell = v => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  // Точка с запятой и BOM: так файл сразу правильно открывается в русском Excel
  const text = '﻿' + [r.columns, ...r.rows].map(row => row.map(cell).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = r.filename;
  a.click();
  toast(`Выгружено строк: ${r.rows.length}`);
}

// ---------- Клиенты ----------
const ageGroups = { adult: 'Взрослые', child: 'Дети' };
let clientSegment = 'adult';
let clientViewRequest = 0;

function selectSegment(group) {
  clientSegment = group;
  document.querySelectorAll('[data-segment]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.segment === group));
  });
  document.getElementById('toggleNewClient').textContent = group === 'child' ? '+ Добавить ребёнка' : '+ Добавить взрослого';
}

async function loadClients() {
  const request = ++clientViewRequest;
  const box = document.getElementById('clientsBox');
  document.getElementById('clientCard').hidden = true;
  document.getElementById('clientList').hidden = false;
  const f = document.getElementById('clientFilters');
  const q = new URLSearchParams({ age_group: clientSegment });
  if (f.q.value.trim()) q.set('q', f.q.value.trim());
  if (f.status.value) q.set('status', f.status.value);
  if (f.debt.checked) q.set('debt', '1');
  box.textContent = 'Загрузка…';
  const [list] = await Promise.all([api('crm/clients?' + q), crmRefs()]);
  if (request !== clientViewRequest) return;
  box.innerHTML = list.length ? `
    <div class="card table-wrap"><table class="clickable">
      <thead><tr><th>Клиент</th><th>Статус</th><th>Откуда</th><th>Обучение</th><th>Оплачено</th><th>Долг</th><th>Ответственный</th></tr></thead>
      <tbody>${list.map(c => `<tr data-client="${c.id}">
        <td><b>${esc(c.full_name)}</b><div class="meta">${esc(c.phone || c.email)}${c.organization ? ' · ' + esc(c.organization.name) : ''}</div></td>
        <td>${badge(CLIENT_BADGE[c.status], c.status_label)}</td>
        <td>${esc(c.source_label)}<div class="meta">${dayStr(c.created_at)}</div></td>
        <td>${c.courses.length ? esc(c.courses.join(', ')) : '<span class="meta">—</span>'}${c.has_account ? '' : '<div class="meta">нет логина</div>'}</td>
        <td>${c.contracts ? rub(c.paid) + `<div class="meta">из ${rub(c.total)}</div>` : '—'}</td>
        <td>${c.debt > 0 ? `<b class="debt">${rub(c.debt)}</b>` : '—'}</td>
        <td>${esc(c.manager ? c.manager.name : '—')}</td></tr>`).join('')}</tbody>
    </table></div>` : '<div class="card empty">Клиентов по этим условиям нет</div>';
  box.querySelectorAll('[data-client]').forEach(tr => tr.onclick = safe(() => openClient(+tr.dataset.client)));
  document.getElementById('orgBox').innerHTML = crmOrgs.length ? `
    <div class="card table-wrap"><table>
      <thead><tr><th>Организация</th><th>ИНН / КПП</th><th>Контакт</th><th>Сотрудников</th><th>Договоров</th></tr></thead>
      <tbody>${crmOrgs.map(o => `<tr><td><b>${esc(o.name)}</b></td><td>${esc(o.inn || '—')}${o.kpp ? ' / ' + esc(o.kpp) : ''}</td>
        <td>${esc(o.contact_name || '—')}<div class="meta">${esc([o.phone, o.email].filter(Boolean).join(' · '))}</div></td>
        <td>${o.employees}</td><td>${o.contracts}</td></tr>`).join('')}</tbody></table></div>` : '<div class="card empty">Организаций нет</div>';
}

async function openClient(id) {
  const request = ++clientViewRequest;
  const [c, refs, orgs] = await Promise.all([api('crm/clients/' + id), api('admin/options?section=clients'), api('crm/organizations')]);
  const {courses: courseList, groups: groupList} = refs;
  const teachers = refs.users.filter(u => u.role === 'teacher');
  const parents = refs.users.filter(u => u.role === 'parent');
  if (request !== clientViewRequest) return;
  crmOrgs = orgs;
  crmManagers = refs.users.filter(u => ['admin', 'superadmin', 'employee'].includes(u.role));
  selectSegment(c.age_group);
  document.getElementById('clientList').hidden = true;
  const box = document.getElementById('clientCard');
  box.hidden = false;
  const teacherOpts = course => '<option value="">— не назначен —</option>' + teachers.filter(t => t.is_active && (!course?.teacher_ids?.length || course.teacher_ids.includes(t.id))).map(t => `<option value="${t.id}">${esc(t.full_name)}</option>`).join('');
  const groupOpts = course => '<option value="">— без группы —</option>' + groupList.filter(g => !g.archived && (!course?.group_ids?.length || course.group_ids.includes(g.id))).map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('');
  function mainNote() {
    return `<article class="client-note ${c.notes_pinned?'is-pinned':''}"><div><small>${c.notes_pinned?'Закреплено · ':''}Комментарий к карточке</small><p>${esc(c.notes)}</p></div>
      ${crmCan('clients',true)?`<button type="button" class="secondary small" data-pin-main>${c.notes_pinned?'Открепить':'Закрепить'}</button>`:''}</article>`;
  }
  box.innerHTML = `
    <button class="secondary small back" id="backClients">← ${ageGroups[c.age_group]}</button>
    <button type="button" class="secondary small" id="startCardTour">Обучение по карточке</button>
    <div class="client-head">
      <div><h2>${esc(c.full_name)}</h2>
        <div class="meta">${ageGroups[c.age_group]} · ${esc(c.source_label)} · добавлен ${dayStr(c.created_at)} · ответственный: ${esc(c.manager ? c.manager.name : 'не назначен')}</div></div>
      <label class="status-pick">Статус <select id="clientStatus">${options(CLIENT_STATUS, c.status)}</select></label>
    </div>
    <section class="card client-notes"><h3>Комментарии</h3>
      ${c.notes && c.notes_pinned?mainNote():''}
      <form class="inline-form" id="eventForm"><select name="kind" aria-label="Тип записи">${options(EVENT_KINDS,'note')}</select>
        <input name="text" maxlength="8000" required aria-label="Новый комментарий" placeholder="Добавить комментарий или итог разговора">
        <button type="submit" class="small">Добавить</button></form>
      ${c.events.filter(e=>e.pinned).map(e=>clientEventHtml(e,true)).join('')}
      ${c.notes && !c.notes_pinned?mainNote():''}
      ${c.events.some(e=>!e.pinned && e.kind!=='system') ? clientEventHtml(c.events.find(e=>!e.pinned && e.kind!=='system'),false) : ''}
      <details><summary>История карточки · ${c.events.length}</summary>
      ${c.events.map(e=>clientEventHtml(e,false)).join('') || '<p class="meta">Записей пока нет.</p>'}</details>
    </section>
    <div class="grid3 crm-stats">
      <div class="card"><div class="meta">К оплате по договорам</div><div class="stat">${rub(c.total)}</div></div>
      <div class="card"><div class="meta">Оплачено</div><div class="stat">${rub(c.paid)}</div>${c.total ? progressBar(c.paid * 100 / c.total) : ''}</div>
      <div class="card"><div class="meta">Просроченный долг</div><div class="stat ${c.debt > 0 ? 'debt' : ''}">${rub(c.debt)}</div></div>
    </div>

    <div class="client-grid">
      <div>
        <h3 class="sub-h">Данные клиента</h3>
        <form class="card form-grid" id="clientEdit">
          <label class="wide">Комментарий <textarea name="notes">${esc(c.notes)}</textarea></label>
          <label>Фамилия <input name="last_name" value="${esc(c.last_name)}" required></label>
          <label>Имя <input name="first_name" value="${esc(c.first_name)}" required></label>
          <label>Отчество <input name="middle_name" value="${esc(c.middle_name)}"></label>
          <label>Группа без даты рождения <select name="age_group" ${c.birth_date ? 'disabled' : ''}>${options(ageGroups, c.age_group)}</select></label>
          <label>Дата рождения <input name="birth_date" type="date" value="${esc(c.birth_date || '')}"></label>
          <label>Телефон <input name="phone" value="${esc(c.phone)}"></label>
          <label>E-mail <input name="email" type="email" value="${esc(c.email)}"></label>
          <label>Образование <select name="education">${options(EDUCATION, c.education)}</select></label>
          <label>СНИЛС <span class="hint-inline">для ФИС ФРДО</span><input name="snils" value="${esc(c.snils)}" placeholder="000-000-000 00"></label>
          <label>Место работы, должность <input name="workplace" value="${esc(c.workplace)}"></label>
          <label>Работодатель <select name="organization">${orgOptions(c.organization && c.organization.id)}</select></label>
          <label>Откуда пришёл <select name="source">${options(SOURCES, c.source)}</select></label>
          <label>Ответственный <select name="manager">${managerOptions(c.manager && c.manager.id)}</select></label>

          <div class="wide consent">
            ${c.consent_pd_at ? `✓ Согласие на обработку персональных данных получено ${dayStr(c.consent_pd_at)}`
              : '<label class="check"><input type="checkbox" name="consent_pd"> Согласие на обработку персональных данных получено</label>'}
            <label class="check"><input type="checkbox" name="consent_ads" ${c.consent_ads ? 'checked' : ''}> Согласен получать рассылки</label>
          </div>
          <div class="wide"><button type="submit">Сохранить</button></div>
        </form>
      </div>
      <div>
        ${c.age_group === 'child' || c.guardians.length ? `<h3 class="sub-h">Доступ родителей</h3>
          <div class="card">
            ${c.guardians.map(p => `<div class="row"><span>${esc(p.name)} · ${esc(p.username)}</span>
              <button type="button" class="secondary small" data-unlink="${p.id}">Отозвать доступ</button></div>`).join('')}
            ${c.age_group === 'child' ? `<form id="guardianForm" class="inline-form">
              <select name="parent" aria-label="Родитель" required><option value="">Выберите родителя</option>
                ${parents.filter(p => p.is_active && !c.guardians.some(g => g.id === p.id)).map(p =>
                  `<option value="${p.id}">${esc(p.full_name)} · ${esc(p.username)}</option>`).join('')}</select>
              <button type="submit" class="small">Открыть доступ</button></form>
              <p class="meta">Аккаунт родителя создаётся в разделе «Пользователи».</p>` : ''}
          </div>` : ''}
        <h3 class="sub-h">Учётная запись ученика</h3>
        ${c.account ? `<div class="card"><div>Логин <code>${esc(c.account.username)}</code> ${c.account.is_active ? '' : badge('rejected', 'заблокирован')}</div>
            <div class="meta">Последний вход: ${fmtDateTime(c.account.last_login)}</div></div>`
          : `<form class="card form-grid" id="accountForm">
              <label>Логин <input name="username" required autocomplete="off" placeholder="petrov"></label>
              <label>Пароль <input name="password" required autocomplete="new-password" placeholder="не короче 8 символов"></label>
              <div class="wide"><button type="submit" class="small">Создать логин ученику</button>
                <div class="meta">Пароль сообщите клиенту: в CRM он не сохраняется.</div></div>
            </form>`}
        <h3 class="sub-h">Обучение</h3>
        ${c.learning.length ? c.learning.map(l => `<div class="card"><b>${esc(l.course)}</b> ${badge('accepted', l.status_label)}
            ${progressBar(l.progress.percent)}<div class="meta">${l.progress.percent}% · ${esc(l.teacher ? l.teacher.name : 'преподаватель не назначен')}
            ${l.access_until ? ' · доступ до ' + fmtDate(l.access_until) : ''}</div></div>`).join('')
          : '<div class="card empty">Не зачислен ни на один курс</div>'}

      </div>
    </div>

    <h3 class="sub-h">Договоры и оплаты</h3>
    ${c.contracts.map(k => {const course=courseList.find(c=>c.id===k.course.id);return contractHtml(k,teacherOpts(course),groupOpts(course));}).join('') || '<div class="card empty">Договоров пока нет</div>'}
    <h3 class="sub-h">Новый договор</h3>
    <form class="card form-grid" id="contractForm">
      <label>Курс <select name="course" required>${courseList.map(x => `<option value="${x.id}" data-price="${x.price}">${esc(x.title)} — ${x.price ? rub(x.price) : 'цена не указана'}</option>`).join('')}</select></label>
      <label>Дата договора <input name="signed_at" type="date" value="${today()}"></label>
      <label>Плательщик <select name="payer"><option value="client">Сам клиент</option><option value="organization">Организация</option></select></label>
      <label>Организация-плательщик <select name="organization">${orgOptions(c.organization && c.organization.id)}</select></label>
      <label>Промокод <input name="promo" placeholder="если есть"></label>
      <label>Скидка вручную, ₽ <input name="discount" type="number" min="0" step="100" placeholder="0"></label>
      <label>Условия оплаты <select name="financing"></select></label>
      <label data-internal>Ежемесячных платежей <input type="number" name="installments" min="2" max="12"></label>

      <label>Срок первого платежа <input name="first_due" type="date" value="${today()}"></label>
      <div class="wide"><button type="submit">Оформить договор</button></div>
    </form>`;

  if (!crmCan('clients', true)) {
    box.querySelectorAll('#clientEdit input, #clientEdit select, #clientEdit textarea, #clientStatus, [data-kstatus]').forEach(el => el.disabled = true);
  }
  document.getElementById('startCardTour').onclick = () => document.getElementById('startCrmTour').click();
  document.getElementById('backClients').onclick = safe(loadClients);
  document.getElementById('clientStatus').onchange = safe(async e => {
    await api('crm/clients/' + id, { method: 'PATCH', body: { status: e.target.value } });
    toast('Статус изменён'); openClient(id);
  });
  const edit = document.getElementById('clientEdit');
  edit.birth_date.oninput = () => { edit.age_group.disabled = Boolean(edit.birth_date.value); };
  edit.onsubmit = safe(async e => {
    e.preventDefault();
    const d = formData(e.target);
    d.consent_pd = !!e.target.consent_pd?.checked;
    d.consent_ads = e.target.consent_ads.checked;
    await api('crm/clients/' + id, { method: 'PATCH', body: d });
    toast('Карточка сохранена'); openClient(id);
  });
  const changeGuardian = async (action, parent) => {
    await api('crm/clients/' + id + '/guardians', { method: 'POST', body: { action, parent } });
    await openClient(id);
  };
  const guardian = document.getElementById('guardianForm');
  if (guardian) guardian.onsubmit = safe(async e => {
    e.preventDefault();
    await changeGuardian('link', Number(guardian.elements.parent.value));
  });
  box.querySelectorAll('[data-unlink]').forEach(b => b.onclick = safe(() => changeGuardian('unlink', Number(b.dataset.unlink))));
  const acc = document.getElementById('accountForm');
  if (acc) acc.onsubmit = safe(async e => {
    e.preventDefault();
    await api(`crm/clients/${id}/account`, { method: 'POST', body: formData(e.target) });
    toast('Логин создан'); openClient(id);
  });
  const mainPin=box.querySelector('[data-pin-main]');
  if(mainPin)mainPin.onclick=safe(async()=>{await api('crm/clients/'+id,{method:'PATCH',body:{notes_pinned:!c.notes_pinned}});await openClient(id);});
  box.querySelectorAll('[data-pin]').forEach(b=>b.onclick=safe(async()=>{
    await api('crm/events/'+b.dataset.pin+'/pin',{method:'PATCH',body:{pinned:b.dataset.active!=='true'}});
    await openClient(id);
  }));
  const contractForm=document.getElementById('contractForm');
  const cf=contractForm.elements;
  const changeFinancing=()=>{const internal=cf.financing.value==='internal';contractForm.querySelector('[data-internal]').hidden=!internal;cf.installments.disabled=!internal;};
  function courseTerms(){
    const course=courseList.find(v=>v.id===Number(cf.course.value));
    const methods=course?.methods || ['full','internal'];
    cf.financing.replaceChildren(...methods.map(v=>new Option(FINANCING[v],v)));
    cf.installments.value=course?.installments || 3;changeFinancing();
  }
  cf.course.onchange=courseTerms;cf.financing.onchange=changeFinancing;courseTerms();
  document.getElementById('eventForm').onsubmit = safe(async e => {
    e.preventDefault();
    await api(`crm/clients/${id}/events`, { method: 'POST', body: formData(e.target) });
    openClient(id);
  });
  document.getElementById('contractForm').onsubmit = safe(async e => {
    e.preventDefault();
    const d = formData(e.target);
    d.client = id;
    if (d.payer !== 'organization') delete d.organization;
    Object.keys(d).forEach(k => { if (d[k] === '') delete d[k]; });
    const k = await api('crm/contracts', { method: 'POST', body: d });
    toast('Договор ' + k.number + ' оформлен'); openClient(id);
  });
  box.querySelectorAll('[data-pay]').forEach(f => f.onsubmit = safe(async e => {
    e.preventDefault();
    const d = formData(f);
    Object.keys(d).forEach(k => { if (d[k] === '') delete d[k]; });
    const r = await api(`crm/contracts/${f.dataset.pay}/payments`, { method: 'POST', body: d });
    toast(r.duplicate ? 'Эта операция уже была записана, повтор не добавлен' : (d.kind === 'refund' ? 'Возврат записан' : 'Оплата записана'));
    openClient(id);
  }));
  box.querySelectorAll('[data-kstatus]').forEach(s => s.onchange = safe(async () => {
    await api('crm/contracts/' + s.dataset.kstatus, { method: 'PATCH', body: { status: s.value } });
    toast('Статус договора изменён'); openClient(id);
  }));
  box.querySelectorAll('[data-enroll]').forEach(f => f.onsubmit = safe(async e => {
    e.preventDefault();
    const d = formData(f);
    Object.keys(d).forEach(k => { if (d[k] === '') delete d[k]; });
    try {
      await api(`crm/contracts/${f.dataset.enroll}/enroll`, { method: 'POST', body: d });
    } catch (err) {
      if (!/нет оплаты/.test(err.message) || !confirm('По договору ещё нет оплаты. Зачислить по решению сотрудника? Это попадёт в журнал действий.')) throw err;
      await api(`crm/contracts/${f.dataset.enroll}/enroll`, { method: 'POST', body: { ...d, force: true } });
    }
    toast('Ученик зачислен, доступ открыт'); openClient(id);
  }));
}

function clientEventHtml(e, featured) {
  const pin=crmCan('clients',true) && e.kind!=='system' ? `<button class="secondary small" type="button" data-pin="${e.id}" data-active="${!!e.pinned}">${e.pinned?'Открепить':'Закрепить'}</button>` : '';
  return `<article class="client-note ${featured?'is-pinned':''}"><div><small>${e.pinned?'Закреплено · ':''}${esc(e.kind_label)} · ${fmtDateTime(e.created_at)} ${e.author?' · '+esc(e.author.name):''}</small><p>${esc(e.text)}</p></div>${pin}</article>`;
}

function contractHtml(k, teacherOpts, groupOpts) {
  return `<div class="card contract">
    <div class="row">
      <div><b>№ ${esc(k.number)}</b> от ${dayStr(k.signed_at)} · ${esc(k.course.title)}
        <div class="meta">Плательщик: ${esc(k.organization ? k.organization.name : 'сам клиент')}
          · ${esc(FINANCING[k.financing] || FINANCING.full)} · цена ${rub(k.price)}${k.discount ? ` − скидка ${rub(k.discount)}${k.promo ? ' (промокод ' + esc(k.promo) + ')' : ''}` : ''} = <b>${rub(k.total)}</b></div></div>
      <div class="contract-side">${badge(PAY_BADGE[k.payment_status], k.payment_status_label)}
        <select class="small-select" data-kstatus="${k.id}">${options(CONTRACT_STATUS, k.status)}</select></div>
    </div>
    ${progressBar(k.total ? k.paid * 100 / k.total : 0)}
    <div class="meta">Оплачено ${rub(k.paid)}${k.refunded ? ` (с учётом возвратов ${rub(k.refunded)})` : ''} · остаток ${rub(k.remaining)}
      ${k.debt > 0 ? ` · <b class="debt">просрочено ${rub(k.debt)} с ${dayStr(k.overdue_since)}</b>` : ''}
      ${k.next_payment ? ` · следующий платёж ${rub(k.next_payment.amount)} до ${dayStr(k.next_payment.due_date)}` : ''}</div>
    <div class="grid2 contract-body">
      <div><div class="mini-h">График платежей</div>
        <table class="mini">${k.schedule.map(s => `<tr><td>${dayStr(s.due_date)}</td><td>${rub(s.amount)}</td>
          <td>${s.paid ? badge('accepted', 'оплачен') : s.overdue ? badge('rejected', 'просрочен') : badge('submitted', 'ожидается')}</td></tr>`).join('')}</table></div>
      <div><div class="mini-h">Платежи</div>
        ${k.payments.length ? `<table class="mini">${k.payments.map(p => `<tr class="${p.kind}"><td>${dayStr(p.paid_at)}</td>
          <td>${p.kind === 'refund' ? '−' : ''}${rub(p.amount)}</td><td>${esc(p.method_label)}${p.comment ? `<div class="meta">${esc(p.comment)}</div>` : ''}
          ${p.external_id ? `<div class="meta">операция ${esc(p.external_id)}</div>` : ''}</td></tr>`).join('')}</table>` : '<div class="meta">Платежей нет</div>'}
      </div>
    </div>
    ${crmCan('finance', true) && (k.status === 'active' || k.status === 'done') ? `
    <form class="inline-form pay-form" data-pay="${k.id}">
      <select name="kind" class="small-select"><option value="payment">Оплата</option><option value="refund">Возврат</option></select>
      <input name="amount" type="number" min="1" step="0.01" required placeholder="Сумма, ₽" value="${k.next_payment ? k.next_payment.amount : ''}">
      <select name="method" class="small-select">${options(METHODS, k.organization ? 'invoice' : 'card')}</select>
      <input name="paid_at" type="date" value="${today()}">
      <input name="comment" placeholder="Комментарий" title="Для возврата обязательно укажите причину">
      <input name="external_id" placeholder="№ операции" title="Номер операции из банка или платёжного сервиса: повтор с тем же номером не запишется дважды">
      <button type="submit" class="small">Записать</button>
    </form>` : ''}
    ${crmCan('enroll', true) && !k.enrollment_id && k.status === 'active' ? `
    <form class="inline-form enroll-form" data-enroll="${k.id}">
      <span class="meta">Зачислить на курс:</span>
      <select name="teacher" class="small-select">${teacherOpts}</select>
      <select name="group" class="small-select">${groupOpts}</select>
      <input name="days" type="number" min="0" value="90" title="Срок доступа, дней" style="max-width:90px">
      <button type="submit" class="small secondary">Зачислить</button>
    </form>` : k.enrollment_id ? '<div class="meta">✓ Ученик зачислен по этому договору</div>' : ''}
  </div>`;
}

// ---------- Оплаты ----------
async function loadFinance() {
  const f = document.getElementById('payFilters');
  if (!f.from.value) { const d = new Date(); f.from.value = new Date(d.getFullYear(), d.getMonth() - 2, 1).toISOString().slice(0, 10); f.to.value = today(); }
  const q = `&from=${f.from.value}&to=${f.to.value}${f.kind.value ? '&kind=' + f.kind.value : ''}`;
  const [s, j, promos] = await Promise.all([api('crm/summary'), api('crm/payments?' + q.slice(1)), api('crm/promocodes')]);
  document.getElementById('finStats').innerHTML = `
    <div class="card"><div class="meta">Поступило в этом месяце</div><div class="stat">${rub(s.month.income)}</div>
      <div class="meta">возвраты ${rub(s.month.refunds)} · итого ${rub(s.month.net)}</div></div>
    <div class="card"><div class="meta">Просроченная задолженность</div><div class="stat ${s.debt_total ? 'debt' : ''}">${rub(s.debt_total)}</div>
      <div class="meta">должников: ${s.debtors.length}</div></div>
    <div class="card"><div class="meta">Ожидается за 30 дней</div><div class="stat">${rub(s.expected_30d)}</div>
      <div class="meta">по графикам действующих договоров</div></div>`;
  document.getElementById('funnel').innerHTML = s.clients_by_status.map(x =>
    `<div class="funnel-step"><b>${x.count}</b><span>${esc(x.label)}</span></div>`).join('');
  document.getElementById('debtorsBox').innerHTML = s.debtors.length ? `
    <div class="card table-wrap"><table class="clickable">
      <thead><tr><th>Клиент</th><th>Договор</th><th>Плательщик</th><th>Просрочено с</th><th>Долг</th></tr></thead>
      <tbody>${s.debtors.map(d => `<tr data-client="${d.client.id}"><td><b>${esc(d.client.name)}</b><div class="meta">${esc(d.client.phone)}</div></td>
        <td>${esc(d.contract.number)}<div class="meta">${esc(d.contract.course)}</div></td><td>${esc(d.payer)}</td>
        <td>${dayStr(d.overdue_since)}</td><td><b class="debt">${rub(d.debt)}</b></td></tr>`).join('')}</tbody></table></div>`
    : '<div class="card empty">Просроченных платежей нет</div>';
  document.getElementById('salesBox').innerHTML = s.by_course.length ? `
    <div class="card table-wrap"><table>
      <thead><tr><th>Курс</th><th>Договоров</th><th>Сумма договоров</th><th>Оплачено</th><th>Долг</th></tr></thead>
      <tbody>${s.by_course.map(r => `<tr><td>${esc(r.course)}</td><td>${r.contracts}</td><td>${rub(r.total)}</td>
        <td>${rub(r.paid)}</td><td>${r.debt ? `<b class="debt">${rub(r.debt)}</b>` : '—'}</td></tr>`).join('')}</tbody></table></div>`
    : '<div class="card empty">Продаж пока нет</div>';
  document.getElementById('paymentsBox').innerHTML = `
    <div class="meta" style="margin-bottom:8px">За период: поступило ${rub(j.income)} · возвраты ${rub(j.refunds)} · итого <b>${rub(j.net)}</b></div>
    ${j.rows.length ? `<div class="card table-wrap"><table class="clickable">
      <thead><tr><th>Дата</th><th>Сумма</th><th>Способ</th><th>Клиент</th><th>Плательщик</th><th>Договор</th></tr></thead>
      <tbody>${j.rows.map(p => `<tr data-client="${p.client.id}" class="${p.kind}"><td>${dayStr(p.paid_at)}</td>
        <td><b>${p.kind === 'refund' ? '−' : ''}${rub(p.amount)}</b><div class="meta">${esc(p.kind_label)}</div></td>
        <td>${esc(p.method_label)}${p.external_id ? `<div class="meta">${esc(p.external_id)}</div>` : ''}</td>
        <td>${esc(p.client.name)}</td><td>${esc(p.payer)}</td><td>${esc(p.contract.number)}<div class="meta">${esc(p.contract.course)}</div></td></tr>`).join('')}</tbody></table></div>`
      : '<div class="card empty">Платежей за период нет</div>'}`;
  document.querySelectorAll('#finance [data-client]').forEach(tr => {
    if (crmCan('clients')) tr.onclick = safe(async () => { showTab('clients'); await openClient(+tr.dataset.client); });
    else tr.style.cursor = 'default';
  });
  document.getElementById('promoBox').innerHTML = promos.length ? `
    <div class="card table-wrap"><table>
      <thead><tr><th>Промокод</th><th>Скидка</th><th>Действует до</th><th>Применён</th><th></th></tr></thead>
      <tbody>${promos.map(p => `<tr class="${p.is_active ? '' : 'blocked'}"><td><code>${esc(p.code)}</code></td>
        <td>${p.percent ? p.percent + ' %' : rub(p.amount)}</td><td>${p.valid_until ? dayStr(p.valid_until) : 'бессрочно'}</td>
        <td>${p.uses}${p.max_uses ? ' из ' + p.max_uses : ''}</td>
        <td class="actions"><button class="small secondary" data-promo="${p.id}" data-active="${p.is_active ? 0 : 1}">${p.is_active ? 'Отключить' : 'Включить'}</button></td></tr>`).join('')}</tbody></table></div>`
    : '<div class="card empty">Промокодов нет</div>';
  document.querySelectorAll('[data-promo]').forEach(b => b.onclick = safe(async () => {
    await api('crm/promocodes/' + b.dataset.promo, { method: 'PATCH', body: { is_active: b.dataset.active === '1' } });
    loadFinance();
  }));
}

function setupCrm(me) {
  crmMe = me;
  selectSegment(clientSegment);
  document.querySelectorAll('[data-segment]').forEach(button => {
    button.onclick = safe(async () => {
      if (button.dataset.segment === clientSegment) return;
      selectSegment(button.dataset.segment);
      document.getElementById('newClientForm').hidden = true;
      await loadClients();
    });
  });
  document.getElementById('clientFilters').onsubmit = safe(async e => { e.preventDefault(); await loadClients(); });
  document.getElementById('clientFilters').status.innerHTML = '<option value="">Все статусы</option>' + options(CLIENT_STATUS, '');
  document.getElementById('clientFilters').status.onchange = safe(loadClients);
  document.getElementById('clientFilters').debt.onchange = safe(loadClients);
  document.getElementById('newClientForm').source.innerHTML = options(SOURCES, 'phone');
  document.getElementById('toggleNewClient').onclick = () => { const f = document.getElementById('newClientForm'); f.hidden = !f.hidden; };
  document.getElementById('newClientForm').onsubmit = safe(async e => {
    e.preventDefault();
    const d = formData(e.target);
    d.age_group = clientSegment;
    d.consent_pd = e.target.consent_pd.checked;
    const c = await api('crm/clients', { method: 'POST', body: d });
    e.target.reset(); e.target.hidden = true;
    toast('Клиент добавлен'); await openClient(c.id);
  });
  document.getElementById('orgForm').onsubmit = safe(async e => {
    e.preventDefault();
    await api('crm/organizations', { method: 'POST', body: formData(e.target) });
    e.target.reset(); toast('Организация добавлена'); loadClients();
  });
  document.getElementById('payFilters').onsubmit = safe(async e => { e.preventDefault(); await loadFinance(); });
  document.getElementById('exportPayments').onclick = safe(() => {
    const f = document.getElementById('payFilters');
    return downloadCsv('payments', `&from=${f.from.value}&to=${f.to.value}${f.kind.value ? '&kind=' + f.kind.value : ''}`);
  });
  const exp = document.getElementById('exportClients');
  if (me.role === 'superadmin') exp.onclick = safe(() => downloadCsv('clients'));
  else exp.remove(); // клиентскую базу выгружает только суперадминистратор (п. 3 ТЗ)
  document.getElementById('promoForm').onsubmit = safe(async e => {
    e.preventDefault();
    const d = formData(e.target);
    Object.keys(d).forEach(k => { if (d[k] === '') delete d[k]; });
    await api('crm/promocodes', { method: 'POST', body: d });
    e.target.reset(); toast('Промокод создан'); loadFinance();
  });
}
