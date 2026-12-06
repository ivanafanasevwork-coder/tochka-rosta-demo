// Переключатель «CRM ⇄ Мессенджер»: плашка переезжает на выбранную кнопку,
// рабочая область уезжает вбок, а новая страница выезжает с противоположной стороны.
(() => {
  // часы МСК в шапке — одинаково в CRM и мессенджере
  const clockFmt = new Intl.DateTimeFormat('ru-RU', {timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit'});
  const tick = () => document.querySelectorAll('[data-msg-clock]').forEach(t => { t.textContent = clockFmt.format(new Date()); });
  tick(); setInterval(tick, 30000);
  // имя и роль показываем сразу из прошлой страницы, чтобы шапка не «мигала» при переходе
  try {
    const who = JSON.parse(sessionStorage.getItem('space-who') || 'null');
    const name = document.getElementById('userName'), role = document.getElementById('crmRole'), ava = document.getElementById('crmAvatar');
    if (who && name && !name.textContent) { name.textContent = who.name; if (role && !role.textContent) role.textContent = who.role; if (ava && !ava.innerHTML) ava.innerHTML = who.ava; }
  } catch {}
  const root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // класс появления новой страницы ставит theme.js ещё до первой отрисовки; здесь его только снимаем
  for (const d of ['left', 'right']) if (root.classList.contains('space-enter-' + d)) setTimeout(() => root.classList.remove('space-enter-' + d), 700);

  document.addEventListener('click', e => {
    const link = e.target.closest('.space-switch a');
    if (!link || link.hasAttribute('aria-current') || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    try { sessionStorage.setItem('space-who', JSON.stringify({name: document.getElementById('userName')?.textContent || '', role: document.getElementById('crmRole')?.textContent || '', ava: document.getElementById('crmAvatar')?.innerHTML || ''})); } catch {}
    if (reduce) return;
    e.preventDefault();
    const toChat = link.dataset.space === 'chat';
    link.closest('.space-switch').dataset.active = link.dataset.space;   // плашка переезжает
    root.classList.add('space-leaving', toChat ? 'leave-left' : 'leave-right');
    sessionStorage.setItem('space-enter', toChat ? 'right' : 'left');
    setTimeout(() => { location.href = link.href; }, 320);
  });
  // возврат кнопкой «Назад» из кэша браузера — убрать следы анимации
  addEventListener('pageshow', e => {
    if (e.persisted) root.classList.remove('space-leaving', 'leave-left', 'leave-right');
  });
})();
