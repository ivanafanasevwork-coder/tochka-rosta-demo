// Переключатель «CRM ⇄ Мессенджер»: плашка переезжает на выбранную кнопку,
// рабочая область уезжает вбок, а новая страница выезжает с противоположной стороны.
(() => {
  const root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // класс появления новой страницы ставит theme.js ещё до первой отрисовки; здесь его только снимаем
  for (const d of ['left', 'right']) if (root.classList.contains('space-enter-' + d)) setTimeout(() => root.classList.remove('space-enter-' + d), 700);

  document.addEventListener('click', e => {
    const link = e.target.closest('.space-switch a');
    if (!link || link.hasAttribute('aria-current') || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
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
