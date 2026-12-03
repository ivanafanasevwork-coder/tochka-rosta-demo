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
  if (section === 'messenger') return true;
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

let staffRoster = [], staffRoles = [];
let staffListRequest = 0;

function grantSelects() {
  return Object.entries(staffSections).map(([key,[title, desc]]) =>
    '<label class="staff-permission"><span><b>' + title + '</b><small>' + desc + '</small></span><select data-scope="' + key +
    '" aria-label="' + title + '"><option value="">Нет доступа</option><option value="read">Просмотр</option>' +
    (key === 'audit' ? '' : '<option value="edit">Просмотр и изменение</option>') + '</select></label>').join('');
}

function readGrants(form) {
  const grants = {};
  form.querySelectorAll('[data-scope]').forEach(select => { if (select.value) grants[select.dataset.scope] = select.value; });
  return grants;
}

function showGrants(form, grants) {
  form.querySelectorAll('[data-scope]').forEach(select => { select.value = grants?.[select.dataset.scope] || ''; });
}

function accessTags(grants) {
  return Object.entries(grants).map(([key,level]) => '<span>' + esc(staffSections[key]?.[0] || key) +
    ' · ' + (level === 'edit' ? 'изменение' : 'просмотр') + '</span>').join('');
}

async function loadEmployees() {
  const request = ++staffListRequest;
  const [people, roles] = await Promise.all([api('admin/users?role=employee'), api('admin/staff-roles')]);
  if (request !== staffListRequest) return;
  staffRoster = people;
  staffRoles = roles;
  document.getElementById('employeeList').innerHTML = people.length ? '<div class="card table-wrap"><table><thead><tr><th>Сотрудник</th><th>Должность</th><th>Роль и доступ</th><th>Вход</th><th></th></tr></thead><tbody>' +
    people.map(user => '<tr><td><b>' + esc(user.full_name) + '</b><div class="meta">' + esc(user.username) +
      '</div></td><td>' + esc(user.job_title || '—') + '</td><td><b>' + esc(user.staff_role_name || 'Индивидуальные права') +
      '</b><div class="staff-tags">' + accessTags(user.crm_access) + '</div></td><td>' +
      (user.is_active ? badge('accepted','Разрешён') : badge('rejected','Заблокирован')) +
      '</td><td><button class="secondary small" type="button" data-staff-id="' + user.id + '">Настроить</button></td></tr>').join('') +
    '</tbody></table></div>' : '<div class="card staff-empty"><h3>Сотрудников пока нет</h3><p>Добавьте сотрудника, задайте логин и назначьте права доступа.</p></div>';
  document.getElementById('staffRoleList').innerHTML = roles.length ? roles.map(role =>
    '<div class="staff-role-row"><div><strong>' + esc(role.name) + '</strong><div class="staff-tags">' + accessTags(role.crm_access) +
    '</div></div><button class="secondary small" type="button" data-role-id="' + role.id + '">Изменить</button></div>').join('') :
    '<p class="meta">Создайте роль, чтобы назначать одинаковые права нескольким сотрудникам.</p>';
}

function setupEmployees() {
  const dialog = document.getElementById('employeeEditor');
  const form = document.getElementById('employeeForm');
  const fields = form.elements;
  const error = document.getElementById('employeeError');
  const submit = form.querySelector('[type=submit]');
  let editing = null, personalGrants = {};
  const picker = fields.staff_role_id;
  const access = document.getElementById('employeeAccess');
  document.getElementById('employeeGrants').innerHTML = grantSelects();
  function selectRole(roleId) {
    picker.innerHTML = '<option value="">Индивидуальные права</option>' + staffRoles.map(role =>
      '<option value="' + role.id + '">' + esc(role.name) + '</option>').join('');
    picker.value = roleId || '';
    access.disabled = Boolean(picker.value);
    const selected = staffRoles.find(role => role.id === Number(picker.value));
    showGrants(form, selected?.crm_access || personalGrants);
  }
  picker.onchange = () => {
    if (!access.disabled) personalGrants = readGrants(form);
    selectRole(picker.value);
  };
  function open(user) {
    editing = user;
    form.reset();
    document.getElementById('employeeTitle').textContent = user ? 'Настройки сотрудника' : 'Новый сотрудник';
    document.getElementById('employeePasswordLabel').textContent = user ? 'Новый пароль (по желанию)' : 'Пароль';
    for (const name of ['first_name','last_name','username','job_title']) fields[name].value = user?.[name] || '';
    fields.password.required = !user;
    fields.is_active.checked = user?.is_active ?? true;
    personalGrants = {...user?.crm_access};
    selectRole(user?.staff_role_id);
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
    const grants = readGrants(form);
    if (!picker.value && !Object.keys(grants).length) {
      error.textContent = 'Выберите хотя бы один раздел для сотрудника.';
      form.querySelector('[data-scope]').focus();
      return;
    }
    const body = {first_name:fields.first_name.value.trim(), last_name:fields.last_name.value.trim(),
      username:fields.username.value.trim(), job_title:fields.job_title.value.trim(), is_active:fields.is_active.checked,
      staff_role_id:picker.value ? Number(picker.value) : null};
    if (!picker.value) body.crm_access = grants;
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
  setupRoleEditor(savedRole => {
    if (!dialog.open) return;
    if (!access.disabled) personalGrants = readGrants(form);
    selectRole(savedRole.id);
  });
}

function setupRoleEditor(onSave) {
  const dialog = document.getElementById('staffRoleEditor');
  const form = document.getElementById('staffRoleForm');
  const title = document.getElementById('staffRoleTitle');
  const impact = document.getElementById('staffRoleImpact');
  const error = document.getElementById('staffRoleError');
  const close = form.querySelector('[data-close-role]');
  const submit = form.querySelector('[type=submit]');
  let editing;
  document.getElementById('staffRoleGrants').innerHTML = grantSelects();
  function open(role, initialGrants) {
    editing = role;
    title.textContent = role ? 'Настройки роли' : 'Новая роль';
    form.elements.role_name.value = role?.name || '';
    showGrants(form, role?.crm_access || initialGrants || {});
    impact.hidden = !role;
    impact.textContent = role ? 'Сохранённые права применятся ко всем сотрудникам с этой ролью.' : '';
    error.textContent = '';
    dialog.showModal();
    form.elements.role_name.focus();
  }
  document.getElementById('newStaffRole').onclick = () => open(null);
  document.getElementById('createRoleForEmployee').onclick = () => open(null, readGrants(document.getElementById('employeeForm')));
  document.getElementById('staffRoleList').onclick = event => {
    const button = event.target.closest('[data-role-id]');
    if (button) open(staffRoles.find(role => role.id === Number(button.dataset.roleId)));
  };
  close.onclick = () => dialog.close();
  dialog.oncancel = event => { if (submit.disabled) event.preventDefault(); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const grants = readGrants(form);
    if (!Object.keys(grants).length) {
      error.textContent = 'Выберите хотя бы один раздел для роли.';
      form.querySelector('[data-scope]').focus();
      return;
    }
    error.textContent = '';
    submit.disabled = close.disabled = true;
    let saved;
    try {
      saved = await api(editing ? 'admin/staff-roles/' + editing.id : 'admin/staff-roles',
        {method:editing ? 'PATCH' : 'POST', body:{name:form.elements.role_name.value.trim(), crm_access:grants}});
    } catch (err) {
      error.textContent = err.message;
      return;
    } finally { submit.disabled = close.disabled = false; }
    staffRoles = [...staffRoles.filter(role => role.id !== saved.id), saved];
    dialog.close();
    onSave(saved);
    toast(editing ? 'Настройки роли сохранены' : 'Новая роль создана');
    await safe(loadEmployees)();
  };
}
