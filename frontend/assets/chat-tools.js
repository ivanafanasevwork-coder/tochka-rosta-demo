const ChatTools = (() => {
  const faces = {
    'Смайлы':'😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😎 🤓 🧐 🤔 🥹 😲 😬 😴',
    'Жесты':'👍 👎 👏 🙌 🫶 🤝 👋 💪 ✌️ 🤞 👌 🙏 ✍️ 👀 🤗 🫡',
    'Работа':'✅ ☑️ 📌 📍 📝 📚 📎 📅 ⏰ 💻 🎓 🏆 💡 🎯 🚀 🔍 📷 🎤',
    'Символы':'❤️ 🧡 💛 💚 💙 💜 🤍 💯 🔥 🎉 ✨ ⭐ ⚡ 🌱 🌿 ☀️'
  };
  function emojiPicker(){
    return Object.entries(faces).map(([label,items])=>'<section><small>'+label+'</small><div>'+items.split(' ').map(x=>'<button type="button" data-insert-emoji="'+x+'" aria-label="Вставить '+x+'">'+x+'</button>').join('')+'</div></section>').join('');
  }
  function format(text,plain){
    const pattern=/(\*\*|__|~~|`)([\s\S]+?)\1/g, tags={'**':'strong','__':'em','~~':'s','`':'code'};
    let result='',pos=0;
    for(const m of text.matchAll(pattern)){
      const tag=tags[m[1]];
      result+=plain(text.slice(pos,m.index))+'<'+tag+'>'+(tag==='code'?esc(m[2]):plain(m[2]))+'</'+tag+'>';
      pos=m.index+m[0].length;
    }
    return result+plain(text.slice(pos));
  }
  function dialog(title,body){
    const el=document.createElement('dialog');el.className='chat-action-dialog';
    el.setAttribute('aria-label',title);
    el.innerHTML='<form><header><h2>'+title+'</h2><button type="button" data-close aria-label="Закрыть">×</button></header>'+body+'<p role="status"></p></form>';
    document.body.append(el);el.querySelector('[data-close]').onclick=()=>el.close();
    el.addEventListener('close',()=>el.remove(),{once:true});el.showModal();return el;
  }
  function task(room,me,post){
    const d=dialog('Новая задача','<label>Что нужно сделать<textarea name="title" required maxlength="2000" rows="3"></textarea></label><label>Исполнитель<select name="who"></select></label><label>Срок<input name="due" type="date"></label><footer><button type="submit">Отправить задачу</button></footer>');
    const f=d.querySelector('form'), select=f.elements.who;
    room.members.filter(u=>u.active).forEach(u=>select.add(new Option(u.name,u.id)));
    const other=room.members.find(u=>u.active && u.id!==me);if(other)select.value=other.id;
    f.elements.title.focus();
    f.onsubmit=async e=>{
      e.preventDefault();const text=f.elements.title.value.trim(),button=f.querySelector('[type=submit]');
      if(!text){f.elements.title.focus();return;}
      button.disabled=true;
      try{await post({text,task_assignee:Number(select.value),task_due:f.elements.due.value || null});d.close();}
      catch(err){d.querySelector('[role=status]').textContent=err.message;button.disabled=false;}
    };
  }
  async function voice(post){
    if(!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)throw Error('Запись требует браузера с микрофоном и подключения по HTTPS или localhost.');
    const d=dialog('Голосовое сообщение','<div class="voice-line"><strong data-time>0:00</strong><span data-state>Подключаем микрофон…</span></div><audio controls hidden></audio><footer><button type="button" data-stop disabled>Остановить</button><button type="submit" hidden>Отправить голосовое</button></footer>');
    const find=s=>d.querySelector(s),stop=find('[data-stop]'),send=find('[type=submit]'),audio=find('audio');
    let stream,recorder,timer,url,file,failed=false;
    const release=()=>{clearInterval(timer);stream?.getTracks().forEach(t=>t.stop());};
    function cancel(){if(d.open)d.close();if(recorder?.state==='recording')recorder.stop();release();}
    function visibility(){if(document.hidden && !file)cancel();}
    d.addEventListener('close',()=>{cancel();if(url)URL.revokeObjectURL(url);window.removeEventListener('pagehide',cancel);document.removeEventListener('visibilitychange',visibility);},{once:true});
    window.addEventListener('pagehide',cancel);document.addEventListener('visibilitychange',visibility);
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(!d.open){release();return;}
      const mime=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
      recorder=mime?new MediaRecorder(stream,{mimeType:mime}):new MediaRecorder(stream);
      const type=recorder.mimeType.split(';')[0],ext={'audio/webm':'weba','audio/mp4':'m4a','audio/ogg':'oga'}[type];
      if(!ext)throw Error('Формат записи этого браузера не поддерживается.');
      const chunks=[];recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      recorder.onerror=()=>{failed=true;release();find('[data-state]').textContent='Запись прервана. Закройте окно и попробуйте ещё раз.';stop.disabled=true;};
      recorder.onstop=()=>{
        release();if(!d.open || failed)return;
        file=new File(chunks,'Голосовое сообщение.'+ext,{type});
        stop.hidden=true;
        if(!file.size){find('[data-state]').textContent='Микрофон не записал звук.';return;}
        url=URL.createObjectURL(file);audio.src=url;audio.hidden=false;send.hidden=false;find('[data-state]').textContent='Можно прослушать запись';
      };
      recorder.start(500);const start=Date.now();
      find('[data-state]').textContent='Идёт запись';stop.disabled=false;
      stop.onclick=()=>{if(recorder.state==='recording'){stop.disabled=true;recorder.stop();}};
      timer=setInterval(()=>{const sec=Math.floor((Date.now()-start)/1000);find('[data-time]').textContent=Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0');if(sec>=600)stop.click();},250);
    }catch(err){release();if(d.open){stop.hidden=true;find('[data-state]').textContent=err.name==='NotAllowedError'?'Разрешите доступ к микрофону в настройках сайта.':err.name==='NotFoundError'?'Микрофон не найден.':err.message;}}
    find('form').onsubmit=async e=>{e.preventDefault();if(!file || send.disabled)return;send.disabled=true;try{await post({},file);d.close();}catch(err){find('[role=status]').textContent=err.message;send.disabled=false;}};
  }
  function resize(root,back){
    const shell=root.querySelector('.chat-shell'),side=root.querySelector('.chat-sidebar'),handle=document.createElement('div');
    handle.className='chat-divider';handle.tabIndex=0;handle.setAttribute('role','separator');handle.setAttribute('aria-label','Ширина списка чатов');handle.setAttribute('aria-orientation','vertical');handle.title='Потяните, чтобы изменить ширину. Двойной щелчок — вернуть как было';
    side.append(handle);
    const COMPACT=76,MIN=190;
    let preferred=0;
    try{preferred=Number(localStorage.getItem('tochka.chat.width')) || 0;}catch{}
    const paint=()=>{
      if(shell.clientWidth<1)return;
      const max=Math.max(MIN,Math.min(540,shell.clientWidth-300)),compact=preferred===COMPACT;
      shell.classList.toggle('contacts-compact',compact);
      if(preferred)shell.style.setProperty('--contacts-width',(compact?COMPACT:Math.min(max,Math.max(MIN,preferred)))+'px');
      else shell.style.removeProperty('--contacts-width');
      handle.setAttribute('aria-valuemin',COMPACT);handle.setAttribute('aria-valuemax',max);
      handle.setAttribute('aria-valuenow',Math.round(side.getBoundingClientRect().width));
    };
    // как в Telegram: тянем границу; если сузить сильно — остаются только аватарки
    const move=x=>{const max=Number(handle.getAttribute('aria-valuemax'));preferred=x<(COMPACT+MIN)/2+10?COMPACT:Math.min(max,Math.max(MIN,x));paint();};
    const save=()=>{try{preferred?localStorage.setItem('tochka.chat.width',preferred):localStorage.removeItem('tochka.chat.width');}catch{}};
    new ResizeObserver(paint).observe(shell);
    handle.ondblclick=()=>{preferred=0;paint();save();};
    handle.onpointerdown=e=>{
      if(e.button!==0)return;
      e.preventDefault();
      const drag=new AbortController(),options={signal:drag.signal};
      const pointer=e.pointerId,offset=e.clientX-side.getBoundingClientRect().right;
      shell.classList.add('contacts-dragging');
      const finish=()=>{drag.abort();shell.classList.remove('contacts-dragging');save();};
      window.addEventListener('pointermove',event=>{
        if(event.pointerId===pointer)move(event.clientX-offset-shell.getBoundingClientRect().left);
      },options);
      for(const name of ['pointerup','pointercancel'])window.addEventListener(name,event=>{
        if(event.pointerId===pointer)finish();
      },options);
      window.addEventListener('blur',finish,options);
      handle.setPointerCapture(pointer);
    };
    handle.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();move((preferred===COMPACT&&e.key==='ArrowRight')?MIN:side.offsetWidth+(e.key==='ArrowLeft'?-16:16));save();}};
    let start;
    const thread=root.querySelector('[data-thread]');
    thread.addEventListener('touchstart',e=>{start=e.touches.length===1 && !e.target.closest('a,button,audio,video,details')?e.touches[0]:null;},{passive:true});
    thread.addEventListener('touchcancel',()=>{start=null;},{passive:true});
    thread.addEventListener('touchend',e=>{const end=e.changedTouches[0];if(start && matchMedia('(max-width:700px)').matches && end.clientX-start.clientX>90 && Math.abs(end.clientY-start.clientY)<40)back();start=null;},{passive:true});
  }
  return {emojiPicker,format,task,voice,resize};
})();
