// Apply the saved palette before the first paint on every page.
(() => {
  const key = 'tochka-rosta.theme';
  const glassKey = 'tochka-rosta.glass';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const isTheme = value => value === 'light' || value === 'dark';
  let preference, glass = false;
  try {
    preference = localStorage.getItem(key);
    glass = localStorage.getItem(glassKey) === 'on';
  } catch { /* Storage can be disabled. */ }

  function apply() {
    const theme = isTheme(preference) ? preference : system.matches ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    document.documentElement.toggleAttribute('data-glass', glass);
    document.querySelector('[data-glass-toggle]')?.setAttribute('aria-checked', String(glass));
    document.querySelectorAll('[data-theme-choice]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.themeChoice === theme));
    });
  }

  apply();
  system.addEventListener('change', apply);
  window.addEventListener('storage', event => {
    if (event.key !== key && event.key !== glassKey && event.key !== null) return;
    if (event.key === key || event.key === null) preference = event.newValue;
    if (event.key === glassKey || event.key === null) glass = event.newValue === 'on';
    apply();
  });
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    document.querySelector('[data-glass-toggle]')?.addEventListener('click', () => {
      glass = !glass;
      try { localStorage.setItem(glassKey, glass ? 'on' : 'off'); } catch { /* Use it for this page. */ }
      apply();
    });
    document.querySelectorAll('[data-theme-choice]').forEach(button => {
      button.addEventListener('click', () => {
        preference = button.dataset.themeChoice;
        try { localStorage.setItem(key, preference); } catch { /* Use it for this page. */ }
        apply();
      });
    });
  });
})();
