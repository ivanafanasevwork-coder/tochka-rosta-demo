// Запрос выполняется после подготовки кабинета и закрытия приоритетных окон.
async function enableCabinetTour(user) {
  const launcher = document.querySelector('[data-tour-launcher]');
  launcher.disabled = false;
  if (user.tour_seen) return;

  let alreadyOpened = false;
  const markOpened = () => { alreadyOpened = true; };
  launcher.addEventListener('click', markOpened);
  async function waitForPage() {
    while (true) {
      if (document.hidden) {
        await new Promise(resolve => document.addEventListener('visibilitychange', resolve, {once:true}));
        continue;
      }
      const dialog = document.querySelector('dialog[open]');
      if (!dialog) return;
      await new Promise(resolve => dialog.addEventListener('close', resolve, {once:true}));
    }
  }
  try {
    await waitForPage();
    const cabinet = document.querySelector('[data-guide]').dataset.guide;
    const result = await api('auth/cabinet-visit', {method:'POST', body:{user:user.id, cabinet}});
    if (result.first && !alreadyOpened) {
      await waitForPage();
      if (!alreadyOpened) launcher.click();
    }
  } finally {
    launcher.removeEventListener('click', markOpened);
  }
}

// Общая рамка и подсказка следуют за живыми элементами, в том числе после загрузки данных.
function runPlatformTour({steps, label, returnTo, beforeStep, onFinish}) {
  if (!steps.length || document.querySelector('.crm-tour')) return;
  const tab = name => document.querySelector('nav [data-tab="' + name + '"]');
  const layer = document.createElement('div');
  layer.className = 'crm-tour';
  layer.innerHTML = '<div class="tour-ring"></div><div class="tour-arrow" aria-hidden="true"></div>' +
    '<section class="tour-tip" role="dialog" aria-labelledby="tourTitle" aria-describedby="tourText">' +
    '<div class="tour-bar"><span class="tour-count"></span><button class="secondary small" type="button" data-exit aria-label="Пропустить обучение">Пропустить</button></div>' +
    '<div aria-live="polite" aria-atomic="true"><h3 id="tourTitle"></h3><p id="tourText"></p></div>' +
    '<div class="tour-actions"><button class="secondary small" type="button" data-back>Назад</button>' +
    '<button class="small" type="button" data-next>Далее →</button></div></section>';
  document.body.append(layer);
  const tip = layer.querySelector('.tour-tip'), ring = layer.querySelector('.tour-ring');
  const arrow = layer.querySelector('.tour-arrow'), next = layer.querySelector('[data-next]');
  const back = layer.querySelector('[data-back]'), exit = layer.querySelector('[data-exit]');
  const controller = new AbortController();
  const signal = controller.signal;
  let index = 0, target, frame = 0, navigating = false;
  const clamp = (n, min, max) => Math.max(min, Math.min(n, max));

  function layout() {
    if (!target || !layer.isConnected) return;
    const rect = target.getBoundingClientRect();
    const width = document.documentElement.clientWidth, height = window.innerHeight;
    const left = clamp(rect.left - 4, 2, width-4), right = clamp(rect.right + 4, left+2, width-2);
    const top = clamp(rect.top - 4, 2, height-4), bottom = clamp(rect.bottom + 4, top+2, height-2);
    Object.assign(ring.style, {left:left+'px',top:top+'px',width:(right-left)+'px',height:(bottom-top)+'px'});
    const below = height-bottom >= top;
    const gap = 23;
    const room = (below ? height-bottom : top)-gap-8;
    tip.style.maxHeight = Math.max(68,room)+'px';
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const center = (left+right)/2;
    const x = clamp(center-w/2,8,width-w-8);
    const y = below ? bottom+gap : top-gap-h;
    Object.assign(tip.style,{left:x+'px',top:clamp(y,4,height-h-4)+'px'});
    const arrowX = clamp(center, x+12, x+w-12);
    Object.assign(arrow.style,{left:(arrowX-7)+'px',top:(below?bottom:top-gap)+'px',transform:below?'':'rotate(180deg)'});
  }
  function scheduleLayout() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(layout);
  }
  const observer = new ResizeObserver(scheduleLayout);
  function anchor(s, force = false) {
    const primary = [...document.querySelectorAll(s.selector)].find(el => el.getClientRects().length);
    const el = primary || (s.fallback && document.querySelector(s.fallback));
    if (!el?.getClientRects().length) return false;
    if (el !== target || force) {
      target = el;
      observer.disconnect();
      observer.observe(target);
      observer.observe(tip);
      target.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
    }
    return true;
  }
  const changes = new MutationObserver(() => {
    if (anchor(steps[index])) scheduleLayout();
    else finish();
  });
  changes.observe(document.querySelector('main'), {subtree:true, childList:true, attributes:true, attributeFilter:['hidden','open']});
  function finish(completed = false) {
    controller.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
    layer.remove();
    changes.disconnect();
    onFinish?.();
    returnTo.focus({preventScroll:true});
    if (completed) toast('Обучение завершено');
  }
  function skip() {
    finish();
    toast(document.body.classList.contains('client-app') ? 'Чтобы пройти экскурсию снова, откройте «Профиль» → «Экскурсия по кабинету».' : 'Чтобы пройти обучение снова, нажмите «Обучение со стрелками».');
  }
  function move(to) {
    if (to === steps.length) {finish(true); return;}
    index = to;
    const s = steps[index];
    navigating = true;
    try {
      if (s.page && !tab(s.page).classList.contains('active')) tab(s.page).click();
      beforeStep?.(s);
    } finally {navigating = false;}
    if (!anchor(s,true)) {finish(); toast('Раздел сейчас недоступен. Откройте обучение ещё раз.'); return;}
    layer.querySelector('.tour-count').textContent = label+' · '+(index+1)+' из '+steps.length;
    layer.querySelector('#tourTitle').textContent = s.title;
    layer.querySelector('#tourText').textContent = s.text;
    back.disabled = !index;
    next.textContent = index === steps.length-1 ? 'Завершить' : 'Далее →';

    layout();
    next.focus({preventScroll:true});
  }
  function guard(e) {
    if (navigating || layer.contains(e.target)) return;
    if (steps[index].interactive && target?.matches(steps[index].selector) && target.contains(e.target)) {
      if (e.type === (steps[index].interactive === 'change' ? 'change' : 'click')) {
        const current = index;
        setTimeout(()=>{if (!signal.aborted && index === current) move(index+1);}, 0);
      }
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  for (const event of ['pointerdown','click','change','submit']) document.addEventListener(event,guard,{capture:true,signal});
  function keyboard(e) {
    if (e.key === 'Escape') {e.preventDefault(); skip(); return;}
    if (e.target.matches('select') && e.key !== 'Tab') return;
    if (e.key === 'ArrowRight') {e.preventDefault(); move(index+1); return;}
    if (e.key === 'ArrowLeft') {e.preventDefault(); if (index) move(index-1); return;}
    if (e.key !== 'Tab') return;
    const controls = [exit,back,next].filter(b=>!b.disabled);
    if (steps[index].interactive && target?.matches(steps[index].selector)) controls.push(target);
    const current = controls.indexOf(document.activeElement);
    e.preventDefault();
    controls[(current+(e.shiftKey?-1:1)+controls.length)%controls.length].focus({preventScroll:true});
  }
  document.addEventListener('keydown',keyboard,{capture:true,signal});
  window.addEventListener('scroll',scheduleLayout,{capture:true,passive:true,signal});
  window.addEventListener('resize',scheduleLayout,{signal});
  back.onclick = () => move(index-1);
  next.onclick = () => move(index+1);
  exit.onclick = skip;
  move(0);
}
