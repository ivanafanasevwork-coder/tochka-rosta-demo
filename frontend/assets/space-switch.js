// Переключатель «CRM ⇄ Мессенджер».
// В CRM мессенджер встроен в ту же страницу: колонка и шапка не перезагружаются,
// плашка переезжает, а меняется только рабочая область — она уезжает вбок, новая выезжает с другой стороны.
// На отдельной странице мессенджера (кабинет преподавателя) остаётся переход между страницами.
(() => {
  const root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // часы МСК в шапке — одинаково в CRM и мессенджере
  const clockFmt = new Intl.DateTimeFormat('ru-RU', {timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit'});
  const tick = () => document.querySelectorAll('[data-msg-clock]').forEach(t => { t.textContent = clockFmt.format(new Date()); });
  tick(); setInterval(tick, 30000);

  // класс появления новой страницы ставит theme.js ещё до первой отрисовки; здесь его только снимаем
  for (const d of ['left', 'right']) if (root.classList.contains('space-enter-' + d)) setTimeout(() => root.classList.remove('space-enter-' + d), 700);

  const sw = document.querySelector('.space-switch');
  const chat = document.querySelector('.crm-workspace > main#messenger');

  if (chat && sw) {
    const crmMain = document.querySelector('.crm-workspace > main:not(#messenger)');
    const crmUrl = location.pathname;
    const chatUrl = location.pathname + '?space=chat';
    let space = 'crm', timer = 0, opened = false;

    const mark = s => {
      sw.dataset.active = s;
      sw.querySelectorAll('a[data-space]').forEach(a => a.toggleAttribute('aria-current', a.dataset.space === s));
      sw.querySelector('a[data-space="' + s + '"]')?.setAttribute('aria-current', 'page');
    };
    const show = s => {
      root.classList.toggle('space-chat', s === 'chat');
      chat.hidden = s !== 'chat';
      chat.classList.toggle('active', s === 'chat');
      crmMain.hidden = s === 'chat';
      document.title = (s === 'chat' ? 'Мессенджер' : 'Администрирование') + ' — «Точка Роста»';
      if (s === 'chat' && typeof WorkChat !== 'undefined') {
        // список чатов подгружается в фоне; опрос новых сообщений работает, только пока мессенджер открыт
        WorkChat.open().catch(err => window.toast?.(err.message, true));
        opened = true;
      }
    };
    const go = (s, push = true, hash = '') => {
      if (s === space && !hash) return;
      const toChat = s === 'chat', from = space;
      space = s; mark(s);
      if (push) history.pushState({space: s}, '', (toChat ? chatUrl : crmUrl) + hash);
      clearTimeout(timer);
      root.classList.remove('space-leaving', 'leave-left', 'leave-right', 'space-enter-left', 'space-enter-right');
      if (reduce || from === s) { show(s); return; }
      void root.offsetWidth;
      root.classList.add('space-leaving', toChat ? 'leave-left' : 'leave-right');
      timer = setTimeout(() => {
        root.classList.remove('space-leaving', 'leave-left', 'leave-right');
        show(s);
        root.classList.add(toChat ? 'space-enter-right' : 'space-enter-left');
        timer = setTimeout(() => root.classList.remove('space-enter-right', 'space-enter-left'), 520);
      }, 260);
    };

    sw.addEventListener('click', e => {
      const link = e.target.closest('a[data-space]');
      if (!link || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      go(link.dataset.space);
    });
    // любые ссылки на мессенджер (уведомления колокольчика и т. п.) открывают встроенный мессенджер
    document.addEventListener('click', e => {
      const a = e.target.closest('a[href]');
      if (!a || a.closest('.space-switch') || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || !/\/messenger\/?$/.test(url.pathname)) return;
      e.preventDefault();
      go('chat', true, url.hash);
      if (url.hash && location.hash !== url.hash) location.hash = url.hash;
      else if (url.hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    // раздел CRM в колонке, нажатый из мессенджера, возвращает в CRM
    document.querySelector('.crm-nav')?.addEventListener('click', e => { if (e.target.closest('button') && space === 'chat') go('crm'); }, true);
    addEventListener('popstate', () => go(new URLSearchParams(location.search).get('space') === 'chat' ? 'chat' : 'crm', false));

    const startInChat = new URLSearchParams(location.search).get('space') === 'chat';
    history.replaceState({space: startInChat ? 'chat' : 'crm'}, '', location.href);
    if (startInChat) {
      space = 'chat'; mark('chat');
      // ждём, пока CRM проверит вход, чтобы мессенджер не грузился без сессии
      const start = () => show('chat');
      if (document.getElementById('userName')?.textContent) start();
      else new MutationObserver((_, o) => { o.disconnect(); start(); }).observe(document.getElementById('userName'), {childList: true, characterData: true, subtree: true});
    }
    return;
  }

  // отдельная страница: уводим рабочую область и переходим
  document.addEventListener('click', e => {
    const link = e.target.closest('.space-switch a');
    if (!link || link.hasAttribute('aria-current') || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (reduce) return;
    e.preventDefault();
    const toChat = link.dataset.space === 'chat';
    link.closest('.space-switch').dataset.active = link.dataset.space;
    root.classList.add('space-leaving', toChat ? 'leave-left' : 'leave-right');
    sessionStorage.setItem('space-enter', toChat ? 'right' : 'left');
    setTimeout(() => { location.href = link.href; }, 320);
  });
  addEventListener('pageshow', e => { if (e.persisted) root.classList.remove('space-leaving', 'leave-left', 'leave-right'); });
})();
