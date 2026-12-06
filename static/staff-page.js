async function avatarJpeg(file) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>10*1024*1024)
    throw new Error('Выберите JPG, PNG или WebP размером до 10 МБ.');
  const image=new Image(), url=URL.createObjectURL(file);
  try {
    image.src=url; await image.decode();
    if (image.naturalWidth*image.naturalHeight>36000000) throw new Error('Фото слишком большое. Максимум 36 мегапикселей.');
    const side=Math.min(image.naturalWidth,image.naturalHeight);
    const canvas=document.createElement('canvas'); canvas.width=canvas.height=384;
    const ctx=canvas.getContext('2d'); ctx.fillStyle='#fff'; ctx.fillRect(0,0,384,384);
    ctx.drawImage(image,(image.naturalWidth-side)/2,(image.naturalHeight-side)/2,side,side,0,0,384,384);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.89));
    if(!blob)throw new Error('Не удалось подготовить фото.');
    return blob;
  } finally {URL.revokeObjectURL(url);}
}
async function openProfile() {
  const main=document.querySelector('.profile-main'), find=s=>main.querySelector(s);
  const upload=find('[data-pick-photo]'), remove=find('[data-remove-photo]'), input=find('[data-photo-file]'), status=find('[role=status]');
  function render(person) {
    StaffHub.ownPhoto(person); find('#profileName').textContent=person.name;find('[data-profile-role]').textContent=person.role;
    find('[data-profile-fields]').innerHTML=[['Логин',person.username],['Электронная почта',person.email],['Телефон',person.phone]]
      .filter(([,value])=>value).map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>').join('');
    remove.hidden=!person.avatar;upload.textContent=person.avatar?'Заменить фото':'Загрузить фото';
  }
  render(await api('chat/profile'));
  async function update(file) {
    upload.disabled=remove.disabled=true;status.textContent=file?'Сохранение фото…':'Удаление фото…';
    try {
      let form;
      if(file){form=new FormData();form.append('photo',await avatarJpeg(file),'avatar.jpg');}
      render(await api('chat/profile',{method:file?'POST':'DELETE',form}));
      status.textContent=file?'Фото сохранено':'Фото удалено';
    }catch(err){status.textContent=err.message;}finally{upload.disabled=remove.disabled=false;input.value='';}
  }
  upload.onclick=()=>input.click();input.onchange=()=>{if(input.files[0])update(input.files[0]);};
  remove.onclick=()=>update(null);
}
function setupMessengerCabinet(me) {
  const rail=document.querySelector('.msg-rail'), toggle=document.querySelector('.msg-nav-toggle');
  const teacher=me.role==='teacher';
  rail.querySelectorAll('[data-section]').forEach(a=>{
    a.hidden=teacher ? a.dataset.cabinetRole!=='teacher' :
      a.dataset.cabinetRole!=='manage' || !staffHasAccess(me,a.dataset.section);
  });
  document.querySelectorAll('[data-cabinet-label]').forEach(el=>{el.textContent=teacher?'Кабинет':'CRM';});
  document.querySelector('[data-msg-role]').textContent=me.job_title || me.role_label;
  document.getElementById('userName').textContent=me.full_name || me.short_name;
  if(staffHasAccess(me,'clients')){
    document.querySelector('#crmSearch').hidden=false;
    setupCrmSearch(id=>{location.href='../manage/#client-'+id;});
  }
  function showNav(open){
    rail.classList.toggle('is-open',open);toggle.setAttribute('aria-expanded',String(open));
    if(open)rail.querySelector('a[aria-current]')?.focus();
  }
  toggle.onclick=()=>showNav(!rail.classList.contains('is-open'));
  document.addEventListener('click',event=>{if(!rail.contains(event.target) && !toggle.contains(event.target))showNav(false);});
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape' && rail.classList.contains('is-open')){showNav(false);toggle.focus();}
  });
  const localClock = new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'});
  const tick=()=>{document.querySelector('[data-msg-clock]').textContent=localClock.format(new Date());};
  tick();setInterval(tick,30000);
}
(async()=>{
  try {
    const me=await requireRole('superadmin','admin','employee','teacher');
    document.querySelectorAll('[data-cabinet]').forEach(a=>a.href=HOME[me.role]);
    document.getElementById('userName').textContent=me.short_name;
    StaffHub.start(me);
    if(document.querySelector('.msg-rail'))setupMessengerCabinet(me);
    if(document.querySelector('#messenger'))await WorkChat.open();
    else await openProfile();
  }catch(err){toast(err.message,true);}
})();
