// Общие функции всех страниц: запросы к API, шапка, вкладки, форматирование
const HOME = { employee: BASE + 'manage/', superadmin: BASE + 'manage/', admin: BASE + 'manage/', teacher: BASE + 'teacher/', student: BASE + 'student/', parent: BASE + 'parent/' };

function getCookie(name) {
  const m = document.cookie.match('(^|;)\\s*' + name + '=([^;]*)');
  return m ? decodeURIComponent(m[2]) : '';
}

async function api(path, { method = 'GET', body, form } = {}) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (method !== 'GET') opts.headers['X-CSRFToken'] = getCookie('csrftoken');
  if (form) opts.body = form;
  else if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const r = await fetch(BASE + 'api/' + path, opts);
  let data = null;
  try { data = await r.json(); } catch (e) { /* пустой ответ */ }
  if (r.status === 401 || (r.status === 403 && data && /учетные данные|credentials/i.test(data.detail || ''))) {
    location.href = BASE;
    throw new Error('Не выполнен вход');
  }
  if (!r.ok) throw new Error(errorText(data) || 'Ошибка ' + r.status);
  return data;
}

function errorText(data) {
  if (!data) return '';
  if (typeof data === 'string') return data;
  if (data.detail) return data.detail;
  return Object.entries(data).map(([k, v]) => (Array.isArray(v) ? v.join(' ') : v)).join(' · ');
}

function toast(text, isError = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (isError ? ' err' : '');
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), isError ? 6000 : 3000);
}

// Обёртка для обработчиков: ошибки показываются всплывающим сообщением
const safe = fn => async (...args) => { try { await fn(...args); } catch (e) { toast(e.message, true); } };

async function requireRole(...roles) {
  await api('auth/csrf');
  const me = await api('auth/me');
  if (!roles.includes(me.role)) { try { localStorage.removeItem('tochka-rosta.crm-shell'); } catch {} location.href = HOME[me.role] || BASE; throw new Error('Чужой кабинет'); }
  document.body.dataset.role = me.role;
  document.getElementById('userName').textContent = me.short_name + ' · ' + me.role_label;
  document.getElementById('logout').onclick = safe(async () => { try { localStorage.removeItem('tochka-rosta.crm-shell'); } catch {} await api('auth/logout', { method: 'POST' }); location.href = BASE; });
  return me;
}

const ageGroups = { adult: 'Взрослые', child: 'Дети' };

function staffHasAccess(user,section,write=false) {
  if (!user) return false;
  if (section === 'messenger') return true;
  if (user.role !== 'employee') return ['admin','superadmin'].includes(user.role);
  const level = user.crm_access?.[section === 'overview' ? 'finance' : section];
  return level === 'edit' || (!write && level === 'read');
}

function requestedCabinetTab() {
  const requested=new URLSearchParams(location.search).get('tab');
  return [...document.querySelectorAll('nav button[data-tab]')].find(b=>!b.hidden && b.dataset.tab===requested);
}

function setupTabs(onSwitch) {
  document.querySelectorAll('nav button[data-tab]').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('nav button[data-tab]').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === btn.dataset.tab));
      if (onSwitch) onSwitch(btn.dataset.tab);
    };
  });
}

function showTab(id) {
  if (id === 'messenger') { document.querySelector('[data-messenger-link]')?.click(); return; }
  document.querySelector(`nav button[data-tab="${id}"]`)?.click();
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = iso => iso ? new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) : '';
const fmtDateTime = iso => iso ? new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '—';
const badge = (status, label) => `<span class="badge st-${esc(status)}">${esc(label)}</span>`;
const progressBar = pct => `<div class="progress"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>`;

// История версий работы с проверками и файлами — одинаково у ученика и преподавателя
function versionsHtml(sub) {
  if (!sub || !sub.versions || !sub.versions.length) return '';
  return sub.versions.map(v => `
    <div class="version">
      <h4>Версия ${v.number} · ${fmtDateTime(v.created_at)}</h4>
      ${v.text ? `<div class="hw-answer">${esc(v.text)}</div>` : ''}
      ${v.attachments.length ? `<div class="files">${v.attachments.map(a =>
        `<a href="${a.url}" target="_blank" rel="noopener">📎 ${esc(a.name)}</a>`).join('')}</div>` : ''}
      ${v.reviews.map(r => `
        <div class="review ${esc(r.decision)}">
          <b>${esc(r.decision_label)}</b>${r.score !== null ? ` · оценка <b>${r.score}</b>` : ''}
          · ${esc(r.reviewer ? r.reviewer.name : '')}, ${fmtDateTime(r.created_at)}
          ${r.comment ? `<div style="margin-top:4px">${esc(r.comment)}</div>` : ''}
        </div>`).join('')}
    </div>`).join('');
}

function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}
