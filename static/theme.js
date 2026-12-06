// Apply local appearance preferences before the first paint, including older theme and glass choices.
(() => {
  const key = 'tochka-rosta.appearance.v1';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const defaults = {style:'classic', theme:'light', glass:false, accent:'brand', wallpaper:'default', veil:50, transparency:55};
  const percent = (value, fallback) => Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : fallback;
  function normalize(raw) {
    const v = raw || {};
    return {
      style:['classic','school','platform'].includes(v.style) ? v.style : defaults.style, rev:2,
      theme:['light','dark','system'].includes(v.theme) ? v.theme : defaults.theme,
      glass:v.glass === true,
      accent:/^#[0-9a-f]{6}$/i.test(v.accent) ? v.accent.toLowerCase() : defaults.accent,
      wallpaper:/^(default|forest|lake|coast|photo-[a-f0-9-]{36})$/.test(v.wallpaper) ? v.wallpaper : defaults.wallpaper,
      veil:percent(v.veil, defaults.veil), transparency:percent(v.transparency, defaults.transparency)
    };
  }
  function read() {
    try {
      const saved = localStorage.getItem(key);
      if (saved) {
        const parsed = JSON.parse(saved);
        // Однократно переводим старое «Платформа» по умолчанию на классический стиль центра.
        if (parsed && parsed.rev !== 2 && parsed.style !== 'school') parsed.style = 'classic';
        return normalize(parsed);
      }
      return normalize({theme:localStorage.getItem('tochka-rosta.theme'), glass:localStorage.getItem('tochka-rosta.glass') === 'on'});
    } catch { return {...defaults}; }
  }
  // плавное появление после переключателя «CRM ⇄ Мессенджер» (space-switch.js)
  try {
    const enter = sessionStorage.getItem('space-enter');
    if (enter) { sessionStorage.removeItem('space-enter'); if (!matchMedia('(prefers-reduced-motion: reduce)').matches) root.classList.add('space-enter-' + enter); }
  } catch {}
  let state = read();
  let persisted = true;
  // Preserve the selected hue. Only adjust brightness when a button or link would be hard to read.
  function readableAccent(hex, dark) {
    const channels = hex.slice(1).match(/../g).map(pair => parseInt(pair, 16));
    for (let step = 0; step <= 20; step++) {
      const mix = channels.map(c => Math.round(c + ((dark ? 255 : 0) - c) * step / 20));
      const linear = mix.map(c => c <= 10 ? c / 3294.6 : ((c / 255 + .055) / 1.055) ** 2.4);
      const luminance = .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
      if (dark ? luminance >= .39 : luminance <= .15) return 'rgb(' + mix.join(' ') + ')';
    }
  }
  function apply() {
    const dark = state.theme === 'system' ? system.matches : state.theme === 'dark';
    root.dataset.design = state.style;
    root.dataset.theme = dark ? 'dark' : 'light';
    root.toggleAttribute('data-glass', state.glass);
    root.dataset.wallpaper = state.wallpaper.startsWith('photo-') ? 'custom' : state.wallpaper;
    root.toggleAttribute('data-custom-accent', state.accent !== 'brand');
    if (state.accent === 'brand') {
      root.style.removeProperty('--chosen-accent');
      root.style.removeProperty('--readable-accent');
    } else {
      root.style.setProperty('--chosen-accent', state.accent);
      root.style.setProperty('--readable-accent', readableAccent(state.accent, dark));
    }
    root.style.setProperty('--wall-veil', ((dark ? .36 : .48) + state.veil * .0046).toFixed(3));
    root.style.setProperty('--panel-alpha', (.94 - state.transparency * (dark ? .0048 : .006)).toFixed(3));
    document.querySelector('[data-glass-toggle]')?.setAttribute('aria-checked', String(state.glass));
    document.querySelectorAll('[data-theme-choice]').forEach(b => {
      b.setAttribute('aria-pressed', String(b.dataset.themeChoice === root.dataset.theme));
    });
    window.dispatchEvent(new Event('appearancechange'));
  }
  function change(patch) {
    state = normalize({...state,...patch});
    try { localStorage.setItem(key, JSON.stringify(state)); persisted = true; }
    catch { persisted = false; }
    apply();
  }
  window.platformAppearance = {get value() { return {...state}; }, get persisted() { return persisted; },
    change, reset:() => change(defaults)};
  apply();
  system.addEventListener('change', apply);
  window.addEventListener('storage', e => {
    if ([key,'tochka-rosta.theme','tochka-rosta.glass',null].includes(e.key)) { state = read(); apply(); }
  });
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    document.querySelector('[data-glass-toggle]')?.addEventListener('click', () => change({glass:!state.glass}));
    document.querySelectorAll('[data-theme-choice]').forEach(b => b.addEventListener('click', () => change({theme:b.dataset.themeChoice})));
  });
})();
