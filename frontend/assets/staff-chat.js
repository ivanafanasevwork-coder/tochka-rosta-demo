const WorkChat = (() => {
  const section=document.getElementById('messenger');
  const $=s=>section.querySelector(s);
  let directory, rooms=[], active=0, messages=[], hasOlder=false, selectedCard=null, poll, sequence=0;
  let selectedFiles=[], unreadOnly=false;
  const fileIds=new WeakMap();
  const requestedRoom=()=>Number(location.hash.match(/^#room-(\d+)$/)?.[1]) || 0;
  let previousList='', firstLoad=true, mobileList=true, readThrough=0, syncing=false, sending=false;
  const drafts=new Map(), retryKeys=new Map(), emojiList=['👍','❤️','🔥','🎉','✅','👀'];
  const glyphs={
    compose:'<path d="m4 16-.8 4.8 4.8-.8L20 8l-4-4L4 16Zm10-10 4 4"/>',
    filter:'<path d="M3 5h18l-7 8v5l-4 2v-7L3 5Z"/>',
    smile:'<circle cx="12" cy="12" r="9"/><path d="M8 14a4.5 4.5 0 0 0 8 0M8.5 9h.01m7 0h.01"/>',
    plus:'<path d="M12 5v14M5 12h14"/>',back:'<path d="m15 4-8 8 8 8"/>',
    clip:'<path d="m8 13 7-7a3 3 0 1 1 4 4l-9 9a5 5 0 0 1-7-7l9-9"/>',
    send:'<path d="m3 10 18-7-6 18-4-7-8-4Z"/><path d="m11 14 10-11"/>',
    chat:'<path d="M20 11a8 8 0 0 1-8 8H7l-5 3 1.5-6A8 8 0 1 1 20 11Z"/>',
    users:'<circle cx="9" cy="8" r="3"/><path d="M2 20v-2a7 7 0 0 1 14 0v2m0-15a3 3 0 0 1 0 6m2 3a5 5 0 0 1 4 5"/>',
    search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',close:'<path d="m6 6 12 12m0-12L6 18"/>'};
  const icon=key=>'<svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+glyphs[key]+'</svg>';
  const avatar=(label,id,group,person)=>`<span aria-hidden="true" class="chat-avatar hue-${id%5}">${group?icon('users'):esc(StaffHub.initials(label))+StaffHub.photo(person)}</span>`;
  function roomFace(room) {
    const peer=room.members.find(person=>person.id!==directory.me);
    return avatar(room.title,room.group?room.id:peer?.id || room.id,room.group,peer);
  }
  const current=()=>rooms.find(r=>r.id===active);
  const visible=()=>section.classList.contains('active') && !document.hidden;
  const apiRoom=(id,path)=>'chat/rooms/'+id+'/'+path;
  const clock=at=>new Date(at).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
  const day=at=>new Date(at).toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
  const setStatus=msg=>{$('[data-chat-status]').textContent=msg;};
  function richText(text,members) {
    const names=new Set(members.map(m=>m.username.toLowerCase()));
    const pattern=/https?:\/\/[^\s<>"']+|(?:^|(?<=\s))[@+][\p{L}\p{N}_.@+-]+/giu;
    let last=0,html='';
    for(const match of text.matchAll(pattern)){
      html+=esc(text.slice(last,match.index));
      const raw=match[0], token=raw.replace(/[.,!?;:)]+$/u,'');
      let item=esc(token);
      if(/^https?:\/\//i.test(token)){
        try{const link=new URL(token);item='<a href="'+esc(link.href)+'" target="_blank" rel="noopener noreferrer">'+esc(token)+'</a>';}catch{}
      }else if(names.has(token.slice(1).toLowerCase())) item='<mark>'+esc(token)+'</mark>';
      html+=item+esc(raw.slice(token.length));last=match.index+raw.length;
    }
    return html+esc(text.slice(last));
  }
  function dateLabel(at,compact=false) {
    const now=new Date(), then=new Date(at);
    if(then.toDateString()===now.toDateString())return compact?clock(at):'Сегодня';
    now.setDate(now.getDate()-1);
    if(then.toDateString()===now.toDateString())return 'Вчера';
    return compact?then.toLocaleDateString('ru-RU',{day:'numeric',month:'short'}):day(at);
  }
  function drawRooms() {
    const q=$('[data-search-rooms]').value.trim().toLocaleLowerCase();
    const matches=rooms.filter(r=>(!unreadOnly || r.unread) && (r.title+' '+(r.preview?.text || '')).toLocaleLowerCase().includes(q));
    const contacts=new Set(rooms.filter(r=>!r.group).flatMap(r=>r.members.map(m=>m.id)));
    const colleagues=unreadOnly?[]:directory.people.filter(p=>p.id!==directory.me && !contacts.has(p.id) &&
      (p.name+' '+p.role+' '+p.username).toLocaleLowerCase().includes(q));
    const rows=matches.map(r=>{
      const m=r.preview,peer=r.members.find(u=>u.id!==directory.me);
      const prefix=m?.mine?'Вы · ':m && r.group?m.author+' · ':'';
      const preview=m?prefix+m.text:(r.group?'Групповой чат':peer?.role || 'Личный чат');
      return `<button type="button" class="chat-room" data-room="${r.id}" title="${esc(r.title)}" aria-pressed="${r.id===active}">
        ${roomFace(r)}<span class="room-lines"><span><b>${esc(r.title)}</b>${m?'<time>'+esc(dateLabel(m.at,true))+'</time>':''}</span>
        <span><small>${esc(preview)}</small>${r.mentioned?'<i aria-label="Вас упомянули">@</i>':''}${r.unread?'<i>'+r.unread+'</i>':''}</span></span></button>`;
    }).join('');
    const people=colleagues.map(p=>`<button type="button" class="chat-room" data-colleague="${p.id}" title="${esc(p.name)}">${avatar(p.name,p.id,false,p)}
      <span class="room-lines"><span><b>${esc(p.name)}</b></span><small>${esc(p.role)}</small></span></button>`).join('');
    const html=rows+(people?'<h3 class="chat-list-label">'+(directory.client?'Преподаватели и администрация':'Коллеги')+'</h3>'+people:'') ||
      '<p class="chat-muted">'+(unreadOnly?'Непрочитанных чатов нет.':q?'Совпадений нет.':'Пока нет доступных чатов.')+'</p>';
    if(html!==previousList){
      const pane=$('[data-rooms]'), focus=pane.contains(document.activeElement)?document.activeElement:null;
      pane.innerHTML=html;previousList=html;StaffHub.hydrate(pane);
      if(focus?.dataset.room)pane.querySelector('[data-room="'+focus.dataset.room+'"]')?.focus({preventScroll:true});
      if(focus?.dataset.colleague)pane.querySelector('[data-colleague="'+focus.dataset.colleague+'"]')?.focus({preventScroll:true});
    }
  }
  function header() {
    const r=current();$('[data-discussion]').hidden=!r;$('[data-chat-empty]').hidden=!!r;
    section.classList.toggle('chat-list-open',mobileList || !r);
    if(!r)return;
    const peer=r.members.find(u=>u.id!==directory.me), face=$('[data-room-face]');
    const faceKey=JSON.stringify([r.id,r.title,peer?.avatar]);
    if(face.dataset.key!==faceKey){
      face.dataset.key=faceKey;face.innerHTML=roomFace(r);StaffHub.hydrate(face);
    }
    $('[data-heading]').textContent=r.title;$('[data-subtitle]').textContent=r.group?'Участников: '+r.members.length:(peer?.role || 'Личная переписка');
    $('[data-add-members]').hidden=!r.group;$('[data-attach]').hidden=!directory.can_share;
  }
  function attachments(files) {
    return files.map(f=>{
      const path='files/'+Number(f.id),name=esc(f.name),size=formatSize(f.size);
      // голосовое — как в Telegram: круглая кнопка, «волна», которая закрашивается по ходу, и длительность
      if(f.kind==='audio'){
        const bars=Array.from({length:30},(_,i)=>'<i style="height:'+Math.round(22+Math.abs(Math.sin((Number(f.id)*7+i)*1.7))*58+((i*13)%17))+'%"></i>').join('');
        return '<div class="chat-voice"><button type="button" class="voice-play" data-voice-play aria-label="Слушать голосовое">'+
          '<svg class="i-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg><svg class="i-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zm6.5 0H17v14h-3.5z"/></svg></button>'+
          '<span class="voice-wave" aria-hidden="true">'+bars+'</span><time data-voice-time>0:00</time><audio preload="metadata" data-media="'+path+'"></audio></div>';
      }
      const preview=f.kind==='audio'?'<audio controls preload="metadata" data-media="'+path+'" aria-label="'+name+'"></audio>':
        f.kind==='image'?'<img loading="lazy" data-media="'+path+'" alt="'+name+'">':
        f.kind==='video'?'<video controls playsinline preload="metadata" data-media="'+path+'" aria-label="'+name+'"></video>':'';
      return '<div class="chat-file">'+preview+'<a data-media="'+path+'?download=1" download="'+name+'"><span aria-hidden="true">↓</span><b>'+name+'</b><small>'+size+'</small></a></div>';
    }).join('');
  }
  function formatSize(bytes) {
    return bytes<1024?bytes+' Б':bytes<1048576?Math.ceil(bytes/1024)+' КБ':(bytes/1048576).toLocaleString('ru-RU',{maximumFractionDigits:1})+' МБ';
  }
  function taskCard(m,members) {
    const who=members.find(u=>u.id===m.task.assignee);
    const due=m.task.due?' · До '+day(m.task.due+'T12:00:00'):'';
    const canChange=m.mine || directory.me===m.task.assignee;
    return `<div class="chat-task"><small>Задача · ${m.task.done?'Выполнена':'В работе'}</small><strong>${esc(m.text)}</strong><span>${esc(who?.name || 'Сотрудник')}${esc(due)}</span>${canChange?'<button type="button" data-task-status="'+!m.task.done+'">'+(m.task.done?'Вернуть в работу':'Отметить выполненной')+'</button>':''}</div>`;
  }
  function markup(m,prev) {
    const r=current(),stamp=!prev || day(prev.at)!==day(m.at)?'<div class="chat-date">'+esc(dateLabel(m.at))+'</div>':'';
    const reactions=m.reactions.map(x=>`<button type="button" class="chat-reaction" data-react="${x.emoji}" aria-pressed="${x.mine}">${x.emoji} ${x.count}</button>`).join('');
    const card=m.client?(m.client.restricted?'<div class="chat-shared">Карточка клиента · доступ ограничен</div>':
      `<button type="button" class="chat-shared" data-client-link="${m.client.id}"><small>Карточка клиента</small><b>${esc(m.client.name)} ↗</b></button>`):'';
    const sender=r.members.find(u=>u.id===m.sender);
    const face=!m.mine && (!prev || prev.sender!==m.sender || stamp)?avatar(m.name,m.sender,false,sender):'';
    return stamp+`<article data-msg="${m.id}" class="chat-msg ${m.mine?'mine':''}">${m.mine?'':'<span class="chat-sender">'+face+'</span>'}<div class="chat-bubble">
      ${r.group && face?'<b class="chat-author">'+esc(m.name)+'</b>':''}
      <div class="chat-text">${m.deleted?'<em>Сообщение удалено</em>':m.task?taskCard(m,r.members):m.formatted?ChatTools.format(m.text,t=>richText(t,r.members)):richText(m.text,r.members)}</div>${card}${m.deleted?'':attachments(m.files || [])}
      <div class="chat-meta"><time>${clock(m.at)}</time>${m.deleted?'':`<details class="chat-menu"><summary aria-label="Действия с сообщением" title="Действия с сообщением">···</summary><div>
        ${emojiList.map(x=>`<button type="button" data-react="${x}" title="Реакция ${x}">${x}</button>`).join('')}
        ${m.mine?'<button type="button" class="chat-delete" data-delete>Удалить</button>':''}</div></details>`}</div>
      ${reactions?'<div class="chat-reactions">'+reactions+'</div>':''}</div></article>`;
  }
  let messageKey='';
  function drawMessages(forceBottom=false,prepend=false) {
    const key=JSON.stringify([active,messages,hasOlder,current()?.members.map(u=>[u.id,u.avatar])]);
    if(key===messageKey)return;
    messageKey=key;
    const pane=$('[data-thread]'), near=pane.scrollHeight-pane.scrollTop-pane.clientHeight<75,old=pane.scrollHeight,top=pane.scrollTop;
    const menu=pane.querySelector('details[open]')?.closest('[data-msg]')?.dataset.msg;
    const next=document.createElement('template');
    next.innerHTML=(hasOlder?'<button type="button" class="chat-earlier" data-earlier>Ранее</button>':'')+
      (messages.map((m,i)=>markup(m,messages[i-1])).join('') || '<p class="chat-blank">Начните переписку</p>');
    let cursor=pane.firstElementChild;
    const existing=new Map([...pane.querySelectorAll('[data-msg]')].map(el=>[el.dataset.msg,el]));
    for(const node of [...next.content.children]) {
      const id=node.dataset.msg, prior=id && existing.get(id);
      let item=node;
      if(id){
        const value=node.outerHTML;
        if(prior?._markup===value)item=prior;
        else node._markup=value;
      }else if(cursor?.isEqualNode(node))item=cursor;
      if(cursor!==item){
        if(cursor && cursor.dataset.msg===id && id)cursor.replaceWith(item);
        else pane.insertBefore(item,cursor);
      }
      cursor=item.nextElementSibling;
    }
    while(cursor){const nextNode=cursor.nextElementSibling;cursor.remove();cursor=nextNode;}
    StaffHub.hydrate(pane);
    if(menu)pane.querySelector('[data-msg="'+menu+'"] details')?.setAttribute('open','');
    if(prepend)pane.scrollTop=top+pane.scrollHeight-old;
    else if(forceBottom || near)pane.scrollTop=pane.scrollHeight;
    else pane.scrollTop=top;
  }
  // справа одна кнопка: микрофон, пока сообщение пустое, и «Отправить», когда есть текст, файл или карточка
  function syncSend() {
    $('.chat-input')?.classList.toggle('can-send',Boolean($('[data-compose]').value.trim() || selectedFiles.length || selectedCard));
  }
  function drawCard() {
    syncSend();
    const list=$('[data-file-chips]');
    list.innerHTML=selectedFiles.map((f,i)=>'<span>'+esc(f.name)+' · '+formatSize(f.size)+' <button type="button" data-remove-file="'+i+'" aria-label="Убрать '+esc(f.name)+'">×</button></span>').join('');
    const chip=$('[data-chip]');chip.hidden=!selectedCard;
    chip.innerHTML=selectedCard?esc(selectedCard.name)+' <button type="button" data-unattach aria-label="Убрать карточку">×</button>':'';
  }
  function remember() {if(active)drafts.set(active,{text:$('[data-compose]').value,card:selectedCard,files:selectedFiles});}
  async function sync() {
    const version=++sequence, id=active;
    const thread=$('[data-thread]');
    const bounds=thread.getBoundingClientRect();
    const olderOnScreen=messages.length>50 ? [...thread.querySelectorAll('[data-msg]')].slice(0,-50).filter(el=>{
      const rect=el.getBoundingClientRect();return rect.bottom>=bounds.top && rect.top<=bounds.bottom;
    }).at(-1) : null;
    const [list,page,olderPage]=await Promise.all([api('chat/rooms'),id?api(apiRoom(id,'messages')):null,
      olderOnScreen?api(apiRoom(id,'messages?before='+(Number(olderOnScreen.dataset.msg)+1))):null]);
    if(version!==sequence || !visible())return;
    rooms=list;drawRooms();
    if(!id && firstLoad){
      firstLoad=false;
      const requested=requestedRoom();
      if(requested){
        if(list.some(r=>r.id===requested))await selectRoom(requested);
        else {header();setStatus('Чат недоступен. Выберите другой чат.');}
        return;
      }
      if(list.length && !matchMedia('(max-width:700px)').matches){await selectRoom(list[0].id,false);return;}
    }
    header();if(!id || !current())return;
    const rows=page.messages;
    if(olderPage){
      const revised=new Map(olderPage.messages.map(m=>[m.id,m]));
      messages=messages.map(m=>revised.get(m.id) || m);
    }
    const old=rows.length?messages.filter(m=>m.id<rows[0].id):[];
    // When a burst spans more than one page, leave an explicit path to all earlier messages.
    if(old.length && !messages.some(m=>m.id===rows[0].id)){messages=rows;hasOlder=page.older;}
    else {messages=old.concat(rows);if(!old.length)hasOlder=page.older;}
    drawMessages();
    const last=rows.at(-1)?.id || 0;
    if(last>readThrough && thread.scrollHeight-thread.scrollTop-thread.clientHeight<100 && !(mobileList && matchMedia('(max-width:700px)').matches)){
      await api(apiRoom(id,'read'),{method:'POST',body:{upto:last}});
      if(version===sequence){readThrough=last;current().unread=0;current().mentioned=false;drawRooms();window.dispatchEvent(new Event('staff-chat-read'));}
    }
  }
  async function selectRoom(id,fromClick=true) {
    $('.compose-emoji').open=false;
    $('[data-preview-pane]').hidden=true;
    $('[data-preview]').setAttribute('aria-pressed','false');
    remember();active=id;readThrough=0;messages=[];hasOlder=false;messageKey='';firstLoad=false;
    if(fromClick){mobileList=false;history.replaceState(null,'','#room-'+id);}
    const draft=drafts.get(id);selectedCard=draft?.card || null;selectedFiles=draft?.files || [];$('[data-compose]').value=draft?.text || '';
    $('[data-suggest]').hidden=true;drawCard();setStatus('');drawRooms();header();
    $('[data-thread]').innerHTML='';await sync();$('[data-thread]').scrollTop=$('[data-thread]').scrollHeight;
  }
  async function earlier() {
    const id=active,first=messages[0]?.id;if(!first)return;
    const page=await api(apiRoom(id,'messages?before='+first));
    if(active!==id || messages[0]?.id!==first)return;
    messages=page.messages.concat(messages);hasOlder=page.older;drawMessages(false,true);
  }
  function picker(kind) {
    const room=current(), modal=document.createElement('dialog');modal.className='chat-picker';modal.setAttribute('aria-labelledby','chatPickerTitle');
    const adding=kind==='members',card=kind==='card';
    let group=adding, selected=new Set(),searchSeq=0,searchTimer;
    modal.innerHTML=`<div class="studio-heading"><h2 id="chatPickerTitle">${card?'Отправить карточку':adding?'Добавить участников':'Новый чат'}</h2><button type="button" class="secondary small" data-cancel>Закрыть</button></div>
      <div class="picker-content">${!adding&&!card&&!directory.client?'<div class="studio-tabs"><button type="button" data-kind="dm" aria-pressed="true">Личный</button><button type="button" data-kind="group" aria-pressed="false">Группа</button></div>':''}
      <label data-title hidden>Название группы<input maxlength="120" placeholder="Например, учебный отдел"></label>
      <label>${card?'Поиск по клиентам':directory.client?'Кому написать':'Поиск сотрудников'}<input data-query type="search" placeholder="${card?'Имя или телефон':'Имя, должность или логин'}"></label>
      <div class="chat-people"></div></div><div class="studio-footer"><span role="status"></span><button type="button" data-confirm ${card?'hidden':''}>${adding?'Добавить':'Открыть чат'}</button></div>`;
    document.body.append(modal);
    const find=s=>modal.querySelector(s), stat=find('[role=status]');
    function people(){
      const q=find('[data-query]').value.trim().toLowerCase();
      const arr=directory.people.filter(u=>u.id!==directory.me && (!adding || !room.members.some(m=>m.id===u.id)) && (u.name+' '+u.username+' '+u.role).toLowerCase().includes(q));
      find('.chat-people').innerHTML=arr.map(u=>`<label class="chat-person">${avatar(u.name,u.id,false,u)}<span><b>${esc(u.name)}</b><small>${esc(u.role)} · @${esc(u.username)}</small></span><input type="${group?'checkbox':'radio'}" name="chat-person" value="${u.id}" ${selected.has(u.id)?'checked':''}></label>`).join('') || '<p class="chat-muted">Нет подходящих сотрудников.</p>';
      StaffHub.hydrate(find('.chat-people'));find('[data-confirm]').disabled=!selected.size;
    }
    async function cards() {
      const query=find('[data-query]').value.trim(), rev=++searchSeq;
      if(!query){find('.chat-people').textContent='Введите имя или телефон клиента.';return;}
      try{
        const items=await api('crm/clients?q='+encodeURIComponent(query));
        if(!modal.open || rev!==searchSeq)return;
        find('.chat-people').replaceChildren(...items.slice(0,25).map(c=>{
          const b=document.createElement('button');b.type='button';b.className='chat-person';b.textContent=c.full_name+' · '+(c.phone || c.email || ({adult:'Взрослый',child:'Ребёнок'}[c.age_group] || ''));
          b.onclick=()=>{selectedCard={id:c.id,name:c.full_name};drawCard();modal.close();$('[data-compose]').focus();};return b;
        }));if(!items.length)find('.chat-people').textContent='Клиенты не найдены.';
      }catch(err){stat.textContent=err.message;}
    }
    find('[data-query]').oninput=()=>{if(card){searchSeq++;clearTimeout(searchTimer);searchTimer=setTimeout(cards,180);}else people();};
    modal.onclick=e=>{
      if(e.target.closest('[data-cancel]'))modal.close();
      const kindButton=e.target.closest('[data-kind]');
      if(kindButton){group=kindButton.dataset.kind==='group';selected.clear();modal.querySelectorAll('[data-kind]').forEach(b=>b.setAttribute('aria-pressed',String(b===kindButton)));
        find('[data-title]').hidden=!group;find('[data-confirm]').textContent=group?'Создать группу':'Открыть чат';people();}
    };
    modal.onchange=e=>{if(e.target.name==='chat-person'){if(!group)selected.clear();const n=Number(e.target.value);if(e.target.checked)selected.add(n);else selected.delete(n);find('[data-confirm]').disabled=!selected.size;}};
    find('[data-confirm]').onclick=async()=>{
      const title=find('[data-title] input').value.trim();
      if(group && !adding && !title){find('[data-title] input').focus();stat.textContent='Введите название группы.';return;}
      const btn=find('[data-confirm]');btn.disabled=true;
      try{
        const out=await api(adding?apiRoom(room.id,'members'):'chat/rooms',{method:'POST',body:{group,title,members:[...selected]}});
        modal.close();await selectRoom(adding?room.id:out.id);
      }catch(err){stat.textContent=err.message;btn.disabled=false;}
    };
    modal.onclose=()=>{clearTimeout(searchTimer);modal.remove();};
    modal.showModal();if(card)cards();else people();find('[data-query]').focus();
  }
  function mentionChoices() {
    const area=$('[data-compose]'), box=$('[data-suggest]');
    const token=area.value.slice(0,area.selectionStart).match(/(?:^|\s)([@+])([\p{L}\p{N}_.-]*)$/u);
    box.hidden=true;if(!token || !current())return;
    const q=token[2].toLowerCase(),people=current().members.filter(u=>u.active && u.id!==directory.me && (u.name+' '+u.username).toLowerCase().includes(q)).slice(0,8);
    if(!people.length)return;
    box.replaceChildren(...people.map(u=>{const b=document.createElement('button');b.type='button';b.textContent=u.name+' · @'+u.username;
      b.onclick=()=>{const stop=area.selectionStart;area.setRangeText(token[1]+u.username+' ',stop-token[2].length-1,stop,'end');box.hidden=true;area.focus();};return b;}));box.hidden=false;
  }
  function messageNonce(){
    if(crypto.randomUUID)return crypto.randomUUID();
    const bytes=crypto.getRandomValues(new Uint8Array(16));
    bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
    const hex=Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('');
    return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
  }
  function specialPost(id) {
    const nonce=messageNonce();
    return async(fields,file)=>{
      let form;
      if(file){form=new FormData();form.append('files',file);form.append('nonce',nonce);}
      await api(apiRoom(id,'messages'),{method:'POST',body:{...fields,nonce},form});
      if(active===id){await sync();$('[data-thread]').scrollTop=$('[data-thread]').scrollHeight;}
    };
  }
  function preview() {
    syncSend();
    const pane=$('[data-preview-pane]');
    if(!pane.hidden && current())pane.innerHTML=ChatTools.format($('[data-compose]').value,t=>richText(t,current().members)) || 'Предпросмотр сообщения';
  }
  function applyFormat(mark) {
    const field=$('[data-compose]'),start=field.selectionStart,end=field.selectionEnd;
    const selected=field.value.slice(start,end);
    if(field.value.length+2*mark.length>field.maxLength)return;
    field.setRangeText(mark+selected+mark,start,end);
    field.focus();field.setSelectionRange(start+mark.length,end+mark.length);
    field.dispatchEvent(new Event('input'));
  }
  async function send(){
    const id=active, field=$('[data-compose]'), text=field.value.trim(),client=selectedCard?.id || null;
    const files=selectedFiles.slice();
    if(!id || (!text && !client && !files.length) || sending)return;
    const signature=JSON.stringify([text,client,files.map(f=>fileIds.get(f))]), previous=retryKeys.get(id);
    const nonce=previous?.signature===signature?previous.nonce:messageNonce();
    retryKeys.set(id,{signature,nonce});sending=true;$('[data-send]').disabled=true;setStatus('');
    try{
      let form;
      if(files.length){form=new FormData();form.append('text',text);form.append('formatted','true');form.append('nonce',nonce);
        if(client)form.append('client',String(client));files.forEach(f=>form.append('files',f));}
      await api(apiRoom(id,'messages'),{method:'POST',body:{text,client,nonce,formatted:true},form});
      retryKeys.delete(id);
      if(active===id && field.value.trim()===text && (selectedCard?.id || null)===client && selectedFiles.length===files.length && files.every((f,i)=>f===selectedFiles[i])){field.value='';preview();selectedCard=null;selectedFiles=[];drawCard();drafts.delete(id);}
      else if(active!==id){
        const draft=drafts.get(id);
        if(draft?.text.trim()===text && (draft.card?.id || null)===client && draft.files.length===files.length && files.every((f,i)=>draft.files[i]===f))drafts.delete(id);
      }
      $('[data-suggest]').hidden=true;await sync();
      if(active===id){$('[data-thread]').scrollTop=$('[data-thread]').scrollHeight;field.focus();}
    }catch(err){setStatus(err.message);}finally{sending=false;$('[data-send]').disabled=false;}
  }
  async function handleClick(e){
    const b=e.target.closest('button');if(!b)return;
    b.closest('details.compose-attach')?.removeAttribute('open');
    if(b.hasAttribute('data-voice-play')){
      const a=b.closest('.chat-voice').querySelector('audio');
      section.querySelectorAll('.chat-voice audio').forEach(x=>{if(x!==a)x.pause();});
      if(a.paused)a.play().catch(err=>setStatus(err.message));else a.pause();
      return;
    }
    if(b.dataset.room)return selectRoom(+b.dataset.room);
    if(b.dataset.colleague){
      b.disabled=true;
      try {const room=await api('chat/rooms',{method:'POST',body:{members:[Number(b.dataset.colleague)]}});await selectRoom(room.id);}
      finally {b.disabled=false;}
      return;
    }
    if(b.hasAttribute('data-unread-filter')){
      unreadOnly=!unreadOnly;b.setAttribute('aria-pressed',String(unreadOnly));drawRooms();return;
    }
    if(b.hasAttribute('data-voice'))return ChatTools.voice(specialPost(active));
    if(b.hasAttribute('data-task-new'))return ChatTools.task(current(),directory.me,specialPost(active));
    if(b.hasAttribute('data-editor-toggle')){
      const bar=$('[data-format-tools]');bar.hidden=!bar.hidden;b.setAttribute('aria-expanded',String(!bar.hidden));
      if(bar.hidden){$('[data-preview-pane]').hidden=true;$('[data-preview]').setAttribute('aria-pressed','false');}
      return;
    }
    if(b.dataset.format)return applyFormat(b.dataset.format);
    if(b.hasAttribute('data-preview')){const pane=$('[data-preview-pane]');pane.hidden=!pane.hidden;b.setAttribute('aria-pressed',String(!pane.hidden));preview();return;}
    if(b.dataset.insertEmoji){
      const field=$('[data-compose]');if(field.value.length-field.selectionEnd+field.selectionStart+b.dataset.insertEmoji.length>field.maxLength)return;field.setRangeText(b.dataset.insertEmoji,field.selectionStart,field.selectionEnd,'end');
      b.closest('details').open=false;field.focus();field.dispatchEvent(new Event('input'));return;
    }
    if(b.hasAttribute('data-new-chat'))return picker('new');
    if(b.hasAttribute('data-pick-files'))return $('[data-files]').click();
    if(b.hasAttribute('data-remove-file')){selectedFiles=selectedFiles.filter((_,i)=>i!==Number(b.dataset.removeFile));drawCard();return;}
    if(b.hasAttribute('data-attach'))return picker('card');
    if(b.hasAttribute('data-add-members'))return picker('members');
    if(b.hasAttribute('data-back')){mobileList=true;history.replaceState(null,'',location.pathname+location.search);header();return;}
    if(b.hasAttribute('data-unattach')){selectedCard=null;drawCard();return;}
    if(b.hasAttribute('data-earlier'))return earlier();
    if(b.dataset.clientLink){location.href='../manage/#client-'+Number(b.dataset.clientLink);return;}
    const msg=messages.find(m=>m.id===Number(b.closest('[data-msg]')?.dataset.msg));
    if(!msg)return;
    const roomId=active;
    if(b.hasAttribute('data-task-status')){
      const done=b.dataset.taskStatus==='true';b.disabled=true;
      try{await api('chat/messages/'+msg.id,{method:'PATCH',body:{task_done:done}});msg.task.done=done;}finally{b.disabled=false;}
    }else if(b.hasAttribute('data-delete')){
      if(!confirm('Удалить это сообщение для всех участников?'))return;
      await api('chat/messages/'+msg.id,{method:'DELETE'});
      Object.assign(msg,{deleted:true,text:'',client:null,reactions:[]});
    }else if(b.dataset.react){
      const emoji=b.dataset.react, item=msg.reactions.find(x=>x.emoji===emoji);
      await api('chat/messages/'+msg.id,{method:'PATCH',body:{emoji,active:!item?.mine}});
      if(item){item.count+=item.mine?-1:1;item.mine=!item.mine;msg.reactions=msg.reactions.filter(x=>x.count);}
      else msg.reactions.push({emoji,count:1,mine:true});
    }else return;
    if(active===roomId){b.closest('details')?.removeAttribute('open');drawMessages();await sync();}
  }
  async function open(){
    directory=await api('chat/directory');
    section.classList.toggle('chat-client',!!directory.client);  // ученик и родитель: без задач, групп и карточек
    if(!section.querySelector('.chat-shell')){
      section.innerHTML=`<div class="chat-shell"><aside class="chat-sidebar"><div class="chat-side-title"><h1>${directory.client?'Сообщения':'Мессенджер'}</h1><button class="chat-tool" type="button" data-unread-filter aria-pressed="false" aria-label="Только непрочитанные" title="Только непрочитанные">${icon('filter')}</button><button class="chat-tool" type="button" data-new-chat aria-label="Новый чат" title="Новый чат">${icon('compose')}</button></div>
        <label class="chat-search">${icon('search')}<input type="search" data-search-rooms placeholder="${directory.client?'Найти чат':'Найти чат или коллегу'}" aria-label="Поиск чата"></label><div data-rooms></div></aside>
        <div class="chat-empty" data-chat-empty><div class="chat-welcome">${icon('chat')}<h3>Выберите чат</h3><button type="button" class="secondary small" data-new-chat>Начать переписку</button></div></div>
        <div class="chat-discussion" data-discussion hidden><div class="chat-head"><button type="button" data-back aria-label="К списку чатов">${icon('back')}</button><span data-room-face></span><div><h3 data-heading></h3><small data-subtitle></small></div><button type="button" data-add-members class="secondary small">+ Участники</button></div>
        <div class="chat-thread" data-thread aria-label="История сообщений"></div><form class="chat-compose"><div data-chip hidden></div><div class="chat-file-chips" data-file-chips></div><input data-files type="file" multiple hidden>
        <div class="compose-actions" data-format-tools hidden><button type="button" data-format="**" title="Полужирный"><b>Жирный</b></button><button type="button" data-format="__" title="Курсив"><i>Курсив</i></button><button type="button" data-format="~~" title="Зачёркнутый"><s>Зачёркнутый</s></button><button type="button" data-format="&#96;" title="Моноширинный">Код</button><button type="button" data-preview aria-pressed="false">Предпросмотр</button></div><div data-preview-pane hidden></div>
        <div class="chat-input"><details class="compose-attach"><summary title="Вложить" aria-label="Вложить файл, карточку, задачу">${icon('clip')}</summary><div class="attach-menu"><button type="button" data-pick-files>${icon('clip')}<span>Фото, видео или файл</span></button><button type="button" data-attach>${icon('users')}<span>Карточка клиента</span></button><button type="button" data-task-new><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="m8 12 3 3 5-6"/></svg><span>Задача</span></button><button type="button" data-editor-toggle aria-expanded="false"><b class="attach-aa" aria-hidden="true">Aa</b><span>Форматирование</span></button></div></details><textarea rows="2" data-compose maxlength="8000" aria-label="Сообщение" placeholder="Сообщение…" title="@ или + для упоминания коллеги"></textarea>
        <details class="compose-emoji"><summary title="Добавить эмодзи" aria-label="Добавить эмодзи">${icon('smile')}</summary><div class="emoji-grid">${ChatTools.emojiPicker()}</div></details><button type="button" data-voice title="Голосовое сообщение" aria-label="Записать голосовое сообщение"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5.5 10.5v1a6.5 6.5 0 0 0 13 0v-1M12 18v3.5"/></svg></button><button type="submit" data-send title="Отправить" aria-label="Отправить">${icon('send')}</button></div><div data-suggest hidden></div></form></div></div><p role="status" data-chat-status></p>`;
      ChatTools.resize(section,()=>$('[data-back]').click());
      section.onclick=e=>handleClick(e).catch(err=>setStatus(err.message));
      const voiceSync=e=>{
        const a=e.target,box=a.tagName==='AUDIO' && a.closest('.chat-voice');if(!box)return;
        // у записей webm длительность известна только после «перемотки в конец»
        if(e.type==='loadedmetadata' && a.duration===Infinity){a.dataset.probe='1';a.currentTime=1e7;return;}
        if(a.dataset.probe && e.type==='timeupdate'){delete a.dataset.probe;a.currentTime=0;return;}
        const d=Number.isFinite(a.duration)?a.duration:0,t=a.currentTime,bars=box.querySelectorAll('.voice-wave i');
        const on=d?Math.round(t/d*bars.length):0;bars.forEach((x,i)=>x.classList.toggle('on',i<on));
        box.classList.toggle('is-playing',!a.paused && !a.ended);
        box.querySelector('.voice-play').setAttribute('aria-label',a.paused?'Слушать голосовое':'Пауза');
        const sec=Math.round(a.paused && !t?d:t);box.querySelector('[data-voice-time]').textContent=Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0');
        if(e.type==='ended'){a.currentTime=0;}
      };
      ['loadedmetadata','durationchange','timeupdate','play','pause','ended'].forEach(t=>section.addEventListener(t,voiceSync,true));
      section.addEventListener('click',e=>{
        const w=e.target.closest('.voice-wave');if(!w)return;
        const a=w.closest('.chat-voice').querySelector('audio');if(!Number.isFinite(a.duration))return;
        const r=w.getBoundingClientRect();a.currentTime=a.duration*Math.min(1,Math.max(0,(e.clientX-r.left)/r.width));
      });
      const input=$('[data-files]');
      input.accept=directory.extensions.map(e=>'.'+e).join(',');
      input.onchange=()=>{
        const files=[...input.files];input.value='';
        if(!files.length)return;
        const all=selectedFiles.concat(files);
        if(all.length>directory.max_files || all.reduce((n,f)=>n+f.size,0)>directory.max_mb*1048576){
          setStatus('До '+directory.max_files+' файлов и '+directory.max_mb+' МБ в одном сообщении.');return;}
        if(files.some(f=>!f.size || !directory.extensions.includes(f.name.split('.').pop().toLowerCase()))){
          setStatus('Проверьте формат вложения. Пустой файл прикрепить нельзя.');return;}
        files.forEach(f=>fileIds.set(f,messageNonce()));selectedFiles=all;setStatus('');drawCard();
      };
      window.addEventListener('hashchange',()=>{const id=requestedRoom();if(!id)return;
        if(id===active){mobileList=false;header();return;}
        api('chat/rooms').then(list=>{if(id!==requestedRoom())return;rooms=list;if(list.some(r=>r.id===id))return selectRoom(id);setStatus('Чат недоступен.');}).catch(e=>setStatus(e.message));
      });
      $('[data-search-rooms]').oninput=drawRooms;
      $('[data-compose]').oninput=()=>{mentionChoices();preview();};
      $('[data-compose]').onkeydown=e=>{
        if(e.isComposing)return;
        if((e.ctrlKey || e.metaKey) && ['b','i'].includes(e.key.toLowerCase())){e.preventDefault();applyFormat(e.key.toLowerCase()==='b'?'**':'__');return;}
        if(e.key==='Tab' && !e.shiftKey && !$('[data-suggest]').hidden){e.preventDefault();$('[data-suggest] button')?.click();return;}
        if(e.key==='Escape')$('[data-suggest]').hidden=true;
        if(e.key==='ArrowDown' && !$('[data-suggest]').hidden){e.preventDefault();$('[data-suggest] button')?.focus();return;}
        if(e.key==='Enter' && !e.shiftKey){e.preventDefault();send().catch(err=>setStatus(err.message));}
      };
      $('.chat-compose').onsubmit=e=>{e.preventDefault();send().catch(err=>setStatus(err.message));};
    }
    await sync();
    clearInterval(poll);
    poll=setInterval(async()=>{if(!section.classList.contains('active')){clearInterval(poll);return;}if(!visible()||syncing)return;
      syncing=true;try{await sync();}catch(err){setStatus(err.message);}finally{syncing=false;}
    },4000);
  }
  return {open};
})();
