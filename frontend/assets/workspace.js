// Рабочее пространство администратора. И сводка, и поиск используют данные CRM.
const crmIcon = name => '<svg class="crm-icon" aria-hidden="true"><use href="#crm-i-' + name + '"/></svg>';
const crmInitials = name => name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();

async function loadCrmOverview() {
  const summary = await api('crm/summary');
  const stages = summary.clients_by_status;
  const total = stages.reduce((sum, stage) => sum + stage.count, 0);
  const metrics = [
    ['clients', 'Всего клиентов', total.toLocaleString('ru-RU')],
    ['enroll', 'Обучаются сейчас', (stages.find(s => s.status === 'studying')?.count || 0).toLocaleString('ru-RU')],
    ['finance', 'Поступило за месяц', rub(summary.month.income)],
    ['clock', 'Ожидается за 30 дней', rub(summary.expected_30d)]
  ];
  document.getElementById('crmMetrics').innerHTML = metrics.map(([icon, label, value]) =>
    '<div class="crm-metric"><span class="crm-metric-icon">' + crmIcon(icon) + '</span><b>' + value +
    '</b><span>' + label + '</span></div>').join('');
  document.getElementById('crmStages').innerHTML = stages.map(stage =>
    '<div class="crm-stage"><div><span>' + esc(stage.label) + '</span><b>' + stage.count +
    '</b></div><progress aria-label="' + esc(stage.label) + '" max="' + (total || 1) + '" value="' + stage.count + '"></progress></div>').join('');
  const due = document.getElementById('crmDue');
  const debtLink = crmCan('clients') ? 'button' : 'div';
  due.innerHTML = summary.debtors.length ? '<div class="crm-debt-total"><strong>' + rub(summary.debt_total) +
    '</strong><span>Общая задолженность</span></div>' + summary.debtors.slice(0, 3).map(d =>
    '<' + debtLink + ' class="crm-due-item" data-open-client="' + d.client.id + '"><span><b>' + esc(d.client.name) +
    '</b><small>С ' + esc(dayStr(d.overdue_since)) + ' · ' + esc(d.contract.number) + '</small></span><strong>' +
    rub(d.debt) + '</strong></' + debtLink + '>').join('') : '<p class="crm-clear">Просроченных платежей нет.</p>';
}

function setupCrmWorkspace(user) {
  const name = user.full_name || user.short_name || user.username;
  document.getElementById('userName').textContent = name;
  const roleLabel = [...new Set([user.job_title, user.staff_role_name].filter(Boolean))].join(' · ') || user.role_label;
  const profileRole = document.getElementById('crmRole');
  profileRole.textContent = profileRole.title = roleLabel;
  document.getElementById('crmAvatar').textContent = crmInitials(name);
  const now = new Date();
  const date = document.getElementById('crmDate');
  date.textContent = now.toLocaleDateString('ru-RU', {weekday:'long', day:'numeric', month:'long', year:'numeric'});
  date.dateTime = [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');

  const visitClient = async id => { showTab('clients'); await openClient(id); };
  document.getElementById('overview').addEventListener('click', safe(async event => {
    const link = event.target.closest('button');
    if (!link) return;
    if (link.dataset.openClient) return visitClient(+link.dataset.openClient);
    if (link.dataset.openTab) showTab(link.dataset.openTab);
  }));
  document.getElementById('crmAddClient').onclick = () => {
    showTab('clients');
    const form = document.getElementById('newClientForm');
    form.hidden = false;
    form.elements.last_name.focus();
  };

  setupCrmSearch(visitClient);
}

function setupCrmSearch(visitClient) {
  const search = document.getElementById('crmSearch');
  const field = search.elements.q;
  const results = document.getElementById('crmMatches');
  let timer, request = 0;
  function dismiss() {
    clearTimeout(timer);
    request++;
    results.hidden = true;
  }
  async function findClients() {
    dismiss();
    const query = field.value.trim();
    if (!query) return;
    const current = request;
    results.hidden = false;
    results.textContent = 'Поиск…';
    try {
      const clients = await api('crm/clients?q=' + encodeURIComponent(query));
      if (request !== current) return;
      results.innerHTML = clients.length ? clients.slice(0, 8).map(c =>
        '<button type="button" data-id="' + c.id + '"><b>' + esc(c.full_name) + '</b><small>' +
        esc([ageGroups[c.age_group], c.phone].filter(Boolean).join(' · ')) + '</small></button>').join('') :
        '<span>Клиенты не найдены</span>';
    } catch (err) {
      if (request === current) results.textContent = err.message;
    }
  }
  search.onsubmit = event => { event.preventDefault(); findClients(); };
  field.oninput = () => { dismiss(); if (field.value.trim()) timer = setTimeout(findClients, 220); };
  field.onkeydown = event => {
    if (event.key === 'ArrowDown' && !results.hidden) {
      event.preventDefault();
      results.querySelector('button')?.focus();
    }
  };
  search.addEventListener('keydown', event => { if (event.key === 'Escape') { dismiss(); field.focus(); } });
  search.addEventListener('focusout', event => { if (!search.contains(event.relatedTarget)) dismiss(); });
  results.onclick = safe(async event => {
    const item = event.target.closest('button[data-id]');
    if (!item) return;
    field.value = '';
    dismiss();
    await visitClient(+item.dataset.id);
    const heading = document.querySelector('#clientCard h2');
    if (heading) { heading.tabIndex = -1; heading.focus(); }
  });
}
