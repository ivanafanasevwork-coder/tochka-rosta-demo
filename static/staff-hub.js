const StaffHub = (() => {
  const bell = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 6-3 7-3 9h18c0-2-3-3-3-9ZM10 20a2 2 0 0 0 4 0"/></svg>';
  const objects = new Map();
  let releaseTimer;
  const mediaKey=path=>path.replace('?download=1','');
  const roomUrl = id => '../messenger/#room-' + Number(id);
  function initials(name) { return (name || '').trim().split(/\s+/).slice(0,2).map(s => s[0]).join(''); }
  function photo(person) {
    return person?.avatar ? '<img alt="" data-media="avatars/'+Number(person.id)+'?v='+encodeURIComponent(person.avatar)+'">' : '';
  }
  async function media(path) {
    const url = new URL('api/chat/'+path, window.BASE || new URL('../',location.href)).href;
    if (!window.BASE) return url;
    const key=mediaKey(path);
    if (!objects.has(key)) {
      const pending = fetch(url).then(async r => {
        if (!r.ok) throw new Error('Файл недоступен.');
        return URL.createObjectURL(await r.blob());
      }).catch(err => {if(objects.get(key)===pending)objects.delete(key);throw err;});
      objects.set(key,pending);
    }
    return objects.get(key);
  }
  function releaseUnused() {
    const inUse=new Set([...document.querySelectorAll('[data-media]')].map(el=>mediaKey(el.dataset.media)));
    for (const [key,pending] of objects) {
      if(!inUse.has(key)){objects.delete(key);pending.then(URL.revokeObjectURL,()=>{});}
    }
  }
  function hydrate(container) {
    if(window.BASE){clearTimeout(releaseTimer);releaseTimer=setTimeout(releaseUnused,500);}
    container.querySelectorAll('[data-media]:not([data-loading])').forEach(async el => {
      el.dataset.loading = '1';
      try {
        const url = await media(el.dataset.media);
        if (el.tagName === 'A') el.href = url;
        else el.src = url;
      } catch {
        delete el.dataset.loading;
        if (el.tagName === 'A') {el.title = 'Файл недоступен'; el.removeAttribute('href');}
        else el.hidden = true;
      }
    });
  }
  function ownPhoto(person) {
    document.querySelectorAll('[data-own-avatar],#crmAvatar').forEach(el => {
      el.textContent = initials(person.name || person.full_name || person.username);
      el.insertAdjacentHTML('beforeend',photo(person)); hydrate(el);
    });
  }
  let generation=0, previous, previousItems, panel, trigger, entries, notice;
  function showPanel(open) {
    panel.hidden=!open;
    trigger.setAttribute('aria-expanded',String(open));
  }
  function noticeFor(item) {
    notice?.remove();
    notice = document.createElement('a');
    notice.className='hub-toast'; notice.href=roomUrl(item.room);
    notice.textContent=(item.mentions?'Упоминание':'Новое сообщение')+' · '+item.title;
    document.body.append(notice);
    const visible=notice; setTimeout(()=>visible.remove(),6500);
  }
  async function refresh() {
    if (document.hidden || !trigger) return;
    const request=++generation;
    try {
      const data=await api('chat/notifications');
      if (request!==generation) return;
      const changed=JSON.stringify(data.items);
      if (previous && data.items.length) {
        const fresh=data.items.find(i=>i.latest>(previous.get(i.room) || 0));
        if (fresh && location.hash!=='#room-'+fresh.room) noticeFor(fresh);
      }
      previous=new Map(data.items.map(i=>[i.room,i.latest]));
      trigger.title=trigger.ariaLabel='Уведомления · непрочитанных: '+data.unread+' · упоминаний: '+data.mentions;
      document.querySelectorAll('[data-unread-count]').forEach(el=>{
        el.textContent=data.unread>99?'99+':String(data.unread);
        el.hidden=!data.unread; el.title='Непрочитанных: '+data.unread+' · упоминаний: '+data.mentions;
      });
      if(changed===previousItems)return;
      previousItems=changed;
      const focus=entries.contains(document.activeElement)?document.activeElement.dataset.roomLink:null;
      entries.innerHTML=data.items.length?data.items.map(i=>`<a href="${roomUrl(i.room)}" data-room-link="${Number(i.room)}"><span><strong>${esc(i.title)}</strong><small>${esc(i.sender)} · ${esc(fmtDateTime(i.at))}</small></span><span class="hub-numbers">${i.mentions?'<b title="Упоминаний">@ '+Number(i.mentions)+'</b>':''}<i>${Number(i.unread)}</i></span></a>`).join(''):'<p>Все сообщения прочитаны</p>';
      if(focus)entries.querySelector('[data-room-link="'+focus+'"]')?.focus();
    } catch (err) {
      if (request===generation && !previous) entries.textContent=err.message;
    }
  }
  function start(me) {
    ownPhoto(me);
    if(trigger)return;
    const anchor=document.querySelector('.hub-person');
    if(!anchor)return;
    const node=document.createElement('div'); node.className='hub-notifications';
    node.innerHTML='<button class="hub-bell" type="button" aria-label="Уведомления" aria-expanded="false" aria-controls="staffNotifications">'+bell+'<span class="hub-count" data-unread-count hidden></span></button><section class="hub-panel" id="staffNotifications" aria-label="Уведомления" hidden><h2>Уведомления</h2><div data-notices>Загрузка…</div></section>';
    document.querySelector('.hub-bell-slot')?.remove();
    anchor.before(node); trigger=node.querySelector('button'); panel=node.querySelector('section'); entries=node.querySelector('[data-notices]');
    trigger.onclick=()=>{showPanel(panel.hidden);if(!panel.hidden)refresh();};
    document.addEventListener('click',e=>{if(!node.contains(e.target) || e.target.closest('[data-room-link]'))showPanel(false);});
    document.addEventListener('keydown',e=>{if(e.key==='Escape' && !panel.hidden){showPanel(false);trigger.focus();}});
    let timer;
    const soon=()=>{clearTimeout(timer);timer=setTimeout(refresh,120);};
    window.addEventListener('staff-chat-read',soon);
    window.addEventListener('focus',soon);
    document.addEventListener('visibilitychange',soon);
    window.addEventListener('storage',soon);
    refresh();setInterval(refresh,5000);
  }
  return {start,photo,hydrate,ownPhoto,initials};
})();
