// Общий каркас кабинетов клиентов (ученик, родитель): нижнее меню, профиль, сообщения.
const ClientApp = (() => {
  // раздел → пункт нижнего меню, который подсвечивается
  const parentTab = {works: 'profile', payments: 'profile', quizzes: 'courses', lesson: 'courses'};
  const initials = name => (name || '').trim().split(/\s+/).slice(0, 2).map(s => s[0] || '').join('').toUpperCase();

  function highlight() {
    const open = document.querySelector('.c-main > .tab.active');
    if (!open) return;
    const id = parentTab[open.id] || open.id;
    document.querySelectorAll('.c-tabbar button[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === id));
    document.body.dataset.section = open.id;
  }

  async function unread() {
    try {
      const n = (await api('chat/notifications')).unread;
      const dot = document.getElementById('msgDot');
      if (dot) { dot.hidden = !n; dot.textContent = n > 9 ? '9+' : n || ''; }
      return n;
    } catch { return 0; }
  }

  function start(me) {
    const label = initials(me.full_name || me.short_name || me.username);
    for (const id of ['meInitials', 'profileInitials']) { const el = document.getElementById(id); if (el) el.textContent = label; }
    const login = document.getElementById('userLogin');
    if (login) login.textContent = me.role_label + ' · @' + me.username;
    const name = document.getElementById('userName');
    if (name) name.textContent = me.full_name || me.short_name;
    document.addEventListener('click', e => {
      const go = e.target.closest('[data-go]');
      if (go) { e.preventDefault(); showTab(go.dataset.go); window.scrollTo(0, 0); }
    });
    new MutationObserver(highlight).observe(document.querySelector('.c-main'), {subtree: true, attributes: true, attributeFilter: ['class']});
    highlight();
    if (typeof NotifyBell !== 'undefined') NotifyBell.mount(document.getElementById('bellSlot'));
    unread();
    setInterval(() => { if (!document.hidden) unread(); }, 20000);
  }

  // раздел «Сообщения»: встроенный мессенджер платформы
  async function openMessages() {
    if (typeof WorkChat === 'undefined') return;
    await WorkChat.open();
    unread();
  }

  return {start, unread, openMessages, initials};
})();
