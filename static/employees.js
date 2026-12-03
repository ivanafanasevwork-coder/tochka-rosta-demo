const staffSections = {
  clients: ['Клиенты и договоры', 'Карточки взрослых и детей, контакты, история общения и суммы по договорам.'],
  finance: ['Сводка и оплаты', 'Поступления, долги, выгрузка платежей и промокоды. Запись платежа — в карточке клиента.'],
  courses: ['Курсы', 'Программы, уроки и задания. Изменение разрешает публикацию.'],
  groups: ['Группы', 'Учебные группы и назначенные преподаватели.'],
  enroll: ['Зачисление', 'Список зачислений и сроки доступа учеников к курсам.'],
  audit: ['Журнал действий', 'Просмотр истории операций сотрудников.']
};

function crmCan(section, write = false) {
  if (!crmMe) return false;
  if (crmMe.role !== 'employee') return true;
  const level = crmMe.crm_access?.[section === 'overview' ? 'finance' : section];
  return level === 'edit' || (!write && level === 'read');
}

function configureStaffAccess() {
  const tabs = [...document.querySelectorAll('.crm-nav [data-tab]')];
  tabs.forEach(button => {
    const tab = button.dataset.tab;
    button.hidden = !crmCan(tab);
    if (button.hidden) button.onclick = null;
    document.getElementById(tab).classList.toggle('crm-readonly', !crmCan(tab, true));
  });
  document.querySelectorAll('.nav-group').forEach(group => { group.hidden = !group.querySelector('button:not([hidden])'); });
  document.getElementById('crmSearch').hidden = !crmCan('clients');
  document.getElementById('crmAddClient').hidden = !crmCan('clients', true);
  document.querySelector('[data-open-tab="clients"]').hidden = !crmCan('clients');
  const first = tabs.find(b => !b.hidden);
  tabs.forEach(button => {
    const current = button === first;
    button.classList.toggle('active', current);
    if (current) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
    document.getElementById(button.dataset.tab).classList.toggle('active', current);
  });
  if (!first) toast('Разделы пока не назначены. Обратитесь к администратору.');
  return first?.dataset.tab;
}

let staffRoster = [];
async function loadEmployees() {
  const list = document.getElementById('employeeList');
  staffRoster = await api('admin/users?role=employee');
  list.innerHTML = staffRoster.length ? '<div class="card table-wrap"><table><thead><tr><th>Сотрудник</th><th>Доступ к разделам</th><th>Вход</th><th></th></tr></thead><tbody>' +
    staffRoster.map(user => '<tr><td><b>' + esc(user.full_name) + '</b><div class="meta">' + esc(user.username) +
      '</div></td><td><div class="staff-tags">' + Object.entries(user.crm_access || {}).map(([key,level]) =>
        '<span>' + esc(staffSections[key]?.[0] || key) + ' · ' + (level === 'edit' ? 'изменение' : 'просмотр') + '</span>').join('') +
      '</div></td><td>' + (user.is_active ? badge('accepted','Разрешён') : badge('rejected','Заблокирован')) +
      '</td><td><button class="secondary small" type="button" data-staff-id="' + user.id + '">Настроить</button></td></tr>').join('') +
    '</tbody></table></div>' : '<div class="card staff-empty"><h3>Сотрудников пока нет</h3><p>Добавьте сотрудника, задайте логин и выберите разделы, с которыми он будет работать.</p></div>';
}

function setupEmployees() {
  const dialog = document.getElementById('employeeEditor');
  const form = document.getElementById('employeeForm');
  const fields = form.elements;
  const error = document.getElementById('employeeError');
  const submit = form.querySelector('[type=submit]');
  let editing = null;
  document.getElementById('employeeGrants').innerHTML = Object.entries(staffSections).map(([key,[title, desc]]) =>
    '<label class="staff-permission"><span><b>' + title + '</b><small>' + desc + '</small></span><select data-scope="' + key +
    '" aria-label="' + title + '"><option value="">Нет доступа</option><option value="read">Просмотр</option>' +
    (key === 'audit' ? '' : '<option value="edit">Просмотр и изменение</option>') + '</select></label>').join('');
  function open(user) {
    editing = user;
    form.reset();
    document.getElementById('employeeTitle').textContent = user ? 'Настройки сотрудника' : 'Новый сотрудник';
    document.getElementById('employeePasswordLabel').textContent = user ? 'Новый пароль (по желанию)' : 'Пароль';
    for (const name of ['first_name','last_name','username']) fields[name].value = user?.[name] || '';
    fields.password.required = !user;
    fields.is_active.checked = user?.is_active ?? true;
    form.querySelectorAll('[data-scope]').forEach(select => { select.value = user?.crm_access?.[select.dataset.scope] || ''; });
    error.textContent = '';
    dialog.showModal();
    fields.first_name.focus();
  }
  document.getElementById('newEmployee').onclick = () => open(null);
  document.getElementById('employeeList').onclick = event => {
    const button = event.target.closest('[data-staff-id]');
    if (button) open(staffRoster.find(user => user.id === Number(button.dataset.staffId)));
  };
  const close = dialog.querySelector('[data-close-staff]');
  close.onclick = () => dialog.close();
  dialog.oncancel = event => { if (submit.disabled) event.preventDefault(); };
  dialog.onclose = () => { form.reset(); fields.password.value = ''; };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    error.textContent = '';
    const grants = {};
    form.querySelectorAll('[data-scope]').forEach(select => { if (select.value) grants[select.dataset.scope] = select.value; });
    if (!Object.keys(grants).length) {
      error.textContent = 'Выберите хотя бы один раздел для сотрудника.';
      form.querySelector('[data-scope]').focus();
      return;
    }
    const body = {first_name:fields.first_name.value.trim(), last_name:fields.last_name.value.trim(),
      username:fields.username.value.trim(), is_active:fields.is_active.checked, crm_access:grants};
    if (fields.password.value) body.password = fields.password.value;
    if (!editing) body.role = 'employee';
    submit.disabled = close.disabled = true;
    try {
      await api(editing ? 'admin/users/' + editing.id : 'admin/users', {method: editing ? 'PATCH' : 'POST', body});
    } catch (err) {
      error.textContent = err.message;
      return;
    } finally { submit.disabled = close.disabled = false; }
    dialog.close();
    toast(editing ? 'Настройки сотрудника сохранены' : 'Сотрудник создан');
    await safe(loadEmployees)();
  };
}
