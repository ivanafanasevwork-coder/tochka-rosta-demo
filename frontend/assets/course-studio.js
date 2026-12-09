// One program editor for new and existing courses. The curriculum lives in the lesson builder.
const FINANCING = {full:'Полная оплата', credit:'Банковский кредит', split:'Сплит', internal:'Внутренняя рассрочка'};
const AUDIENCE = {all:'Любой возраст', adult:'Взрослые', child:'Дети'};
const DELIVERY = {online:'Онлайн', onsite:'Очно', mixed:'Смешанный формат'};
const ACCESS_MODES = {all:'Все уроки сразу', sequential:'Последовательно', schedule:'По расписанию'};
const newPlan = {title:'',direction:'',description:'',price:0,audience:'all',delivery:'online',access_mode:'all',
  starts:'',ends:'',hours:0,weeks:0,timetable:'',methods:['full'],installments:3,teachers:[],groups:[],practices:[]};

async function editCoursePlan(id) {
  const [refs,p] = await Promise.all([api('crm/course-options'), id ? api('crm/course-plans/'+id) : Promise.resolve(newPlan)]);
  const writable = crmCan('courses',true);
  const dialog = document.createElement('dialog');
  dialog.className='studio-dialog'; dialog.setAttribute('aria-labelledby','studioTitle');
  const input=(key,label,type='text',attrs='')=>`<label>${label}<input name="${key}" type="${type}" value="${esc(p[key] ?? '')}" ${attrs}></label>`;
  const select=(key,label,choices)=>`<label>${label}<select name="${key}">${options(choices,p[key])}</select></label>`;
  const ids=(list,selected)=>list.map(o=>`<option value="${o.id}" ${o.id===selected?'selected':''}>${esc(o.name)}</option>`).join('');
  const pages=['Программа','Группы и преподаватели','Практика','Стоимость и оплата'];
  dialog.innerHTML=`<div class="studio-heading"><div><small>Конструктор курса</small><h2 id="studioTitle">${id?esc(p.title):'Новый курс'}</h2></div><button type="button" class="secondary small" data-close>Закрыть</button></div>
    <div class="studio-tabs">${pages.map((v,i)=>`<button type="button" data-step="${i}">${v}</button>`).join('')}</div>
    <form novalidate><div class="studio-scroll"><fieldset ${writable?'':'disabled'}>
    <section data-page="0"><h3>Программа обучения</h3><div class="studio-grid">
      ${input('title','Название курса','text','required maxlength="200"')}${input('direction','Направление','text','maxlength="150"')}
      ${select('audience','Для кого',AUDIENCE)}${select('delivery','Формат обучения',DELIVERY)}
      <label class="wide">Описание и результат обучения<textarea name="description" maxlength="10000" rows="3">${esc(p.description)}</textarea></label>
      ${input('hours','Объём, академических часов','number','min="0" max="100000"')}${input('weeks','Длительность, недель','number','min="0" max="1000"')}
      ${input('starts','Начало обучения','date')}${input('ends','Окончание обучения','date')}
      ${input('timetable','Расписание и часовой пояс','text','maxlength="240" placeholder="Пн и ср, 18:00–19:30 МСК"')}
      ${select('access_mode','Доступ к урокам',ACCESS_MODES)}
    </div></section>
    <section data-page="1"><h3>Преподаватели курса</h3><div class="studio-choices">${refs.teachers.filter(t=>t.active || p.teachers.includes(t.id)).map(t=>`<label><input type="checkbox" name="tutor" value="${t.id}" ${p.teachers.includes(t.id)?'checked':''}>${esc(t.name)}</label>`).join('') || '<p>Добавьте преподавателя в разделе «Пользователи».</p>'}</div>
      <div class="studio-sub"><h3>Учебные группы <span data-count></span></h3><button type="button" class="secondary small" data-add-group>+ Группа</button></div><div data-groups></div></section>
    <section data-page="2"><div class="studio-sub"><h3>Практика в компаниях</h3><button type="button" class="secondary small" data-add-practice>+ Практика</button></div><div data-practices></div><p class="meta" data-no-practice>Добавьте практику, если она входит в программу курса.</p></section>
    <section data-page="3"><h3>Стоимость и оплата</h3><div class="studio-grid">${input('price','Полная стоимость, ₽','number','required min="0" max="9999999999.99" step="0.01"')}</div>
      <p class="meta">Для бесплатного курса укажите 0 ₽.</p><h4>Доступные способы оплаты</h4><div class="studio-choices">${Object.entries(FINANCING).map(([v,label])=>`<label><input name="method" type="checkbox" value="${v}" ${p.methods.includes(v)?'checked':''}>${label}</label>`).join('')}</div>
      <div class="studio-grid" data-parts>${input('installments','Платежей по внутренней рассрочке','number','min="2" max="12" required')}</div>
      <p class="meta">Кредит и сплит оформляет партнёр. В договоре центра отражается одно поступление. При внутренней рассрочке CRM рассчитывает ежемесячный график.</p></section>
    </fieldset></div><div class="studio-footer"><span role="status"></span><button type="button" class="secondary small" data-prev>Назад</button><button type="button" data-next>Далее</button><button type="submit" data-save>${id?'Сохранить изменения':'Создать курс'}</button></div></form>`;
  document.body.append(dialog);
  const $=s=>dialog.querySelector(s), all=s=>[...dialog.querySelectorAll(s)], form=$('form');
  let step=0,busy=false;
  function page(i) {
    step=i; all('[data-page]').forEach(el=>el.hidden=Number(el.dataset.page)!==i);
    all('[data-step]').forEach(el=>el.setAttribute('aria-pressed',String(Number(el.dataset.step)===i)));
    $('[data-prev]').hidden=i===0; $('[data-next]').hidden=i===3; $('[data-save]').hidden=!writable || (!id && i!==3);
    $('.studio-scroll').scrollTop=0;
  }
  function updateRows() {
    $('[data-count]').textContent=all('[data-group-row]').length;
    $('[data-no-practice]').hidden=!!$('[data-practice-row]');
    $('[data-parts]').hidden=!$('[name=method][value=internal]').checked;
  }
  function addGroup(row={}) {
    const el=document.createElement('div');el.className='studio-row';el.dataset.groupRow='';
    const items=refs.groups.filter(g=>!g.archived || g.id===row.group);
    el.innerHTML=`<label>Учебная группа<select name="group"><option value="">Выберите группу</option>${ids(items,row.group)}${crmCan('groups',true)?'<option value="new">+ Создать новую группу</option>':''}</select></label>
      <label data-new hidden>Название группы<input name="name" maxlength="100"></label>
      <label data-new hidden>Преподаватель группы<select name="teacher"><option value="">Назначить позже</option>${ids(refs.teachers.filter(t=>t.active))}</select></label>
      <label>Расписание группы<input name="time" maxlength="240" placeholder="Например, сб 11:00 МСК" value="${esc(row.timetable || '')}"></label><button type="button" class="studio-remove" data-remove>Убрать группу</button>`;
    el.querySelector('select').required=true;
    el.querySelector('select').onchange=e=>{const fresh=e.target.value==='new';el.querySelectorAll('[data-new]').forEach(l=>l.hidden=!fresh);el.querySelector('[name=name]').required=fresh;};
    $('[data-groups]').append(el);updateRows();
  }
  function addPractice(row={}) {
    const el=document.createElement('div');el.className='studio-row';el.dataset.practiceRow='';
    el.innerHTML=`<label>Название практики<input name="practice" maxlength="200" value="${esc(row.title || '')}" required></label>
      <label>Компания<select name="company" required><option value="">Выберите компанию</option>${ids(refs.companies,row.company)}${crmCan('clients',true)?'<option value="new">+ Новая компания</option>':''}</select></label>
      <label data-name hidden>Название компании<input name="companyName" maxlength="255"></label>
      <label>Объём, часов<input name="hours" type="number" min="0" max="100000" value="${row.hours || 0}"></label>
      <label>Сроки, адрес и контакт<input name="details" maxlength="500" value="${esc(row.details || '')}"></label>
      <label class="studio-check"><input name="confirmed" type="checkbox" ${row.confirmed?'checked':''}>Компания подтвердила практику</label><button type="button" class="studio-remove" data-remove>Убрать практику</button>`;
    el.querySelector('select').onchange=e=>{const fresh=e.target.value==='new';el.querySelector('[data-name]').hidden=!fresh;el.querySelector('[name=companyName]').required=fresh;};
    $('[data-practices]').append(el);updateRows();
  }
  (p.groups || []).forEach(addGroup);(p.practices || []).forEach(addPractice);
  dialog.onclick=e=>{
    const b=e.target.closest('button');if(!b || busy)return;
    if(b.hasAttribute('data-close'))dialog.close();
    if(b.hasAttribute('data-step'))page(+b.dataset.step);
    if(b.hasAttribute('data-next'))page(step+1);
    if(b.hasAttribute('data-prev'))page(step-1);
    if(b.hasAttribute('data-add-group'))addGroup();
    if(b.hasAttribute('data-add-practice'))addPractice();
    if(b.hasAttribute('data-remove')){b.closest('.studio-row').remove();updateRows();}
  };
  form.onchange=updateRows;
  form.onsubmit=async e=>{
    e.preventDefault();if(busy || !writable)return;
    const primary=$('[data-page="0"]'), main=name=>primary.querySelector('[name="'+name+'"]').value;
    const invalid=all('input,select,textarea').find(el=>!el.validity.valid);
    if(invalid){page(+invalid.closest('[data-page]').dataset.page);invalid.reportValidity();return;}
    const checked=name=>all('[name="'+name+'"]:checked').map(el=>el.value);
    const methods=checked('method'), status=$('[role=status]');
    if(!methods.length){page(3);status.textContent='Выберите хотя бы один способ оплаты.';return;}
    const read=(el,key)=>el.querySelector('[name="'+key+'"]').value;
    const data={title:main('title'),direction:main('direction'),description:main('description'),audience:main('audience'),
      delivery:main('delivery'),starts:main('starts')||null,ends:main('ends')||null,hours:+main('hours'),weeks:+main('weeks'),
      timetable:main('timetable'),access_mode:main('access_mode'),price:$('[name=price]').value,methods,
      installments:+$('[name=installments]').value || 3,teachers:checked('tutor').map(Number),
      groups:all('[data-group-row]').map(el=>({group:Number(read(el,'group'))||null,name:read(el,'name'),teacher:Number(read(el,'teacher'))||null,timetable:read(el,'time')})),
      practices:all('[data-practice-row]').map(el=>({company:Number(read(el,'company'))||null,name:read(el,'companyName'),title:read(el,'practice'),
        details:read(el,'details'),hours:+read(el,'hours'),confirmed:el.querySelector('[name=confirmed]').checked}))};
    if(data.starts && data.ends && data.ends<data.starts){page(0);status.textContent='Проверьте даты начала и окончания.';return;}
    busy=true;$('[data-save]').disabled=true;
    try {
      const out=await api('crm/course-plans'+(id?'/'+id:''),{method:id?'PUT':'POST',body:data});
      dialog.close();await openBuilder(out.id);toast(id?'Программа сохранена':'Курс создан. Добавьте модули и уроки.');
    } catch(err){if(dialog.open)status.textContent=err.message;else toast(err.message,true);}
    finally {busy=false;$('[data-save]').disabled=false;}
  };
  dialog.oncancel=e=>{if(busy)e.preventDefault();};dialog.onclose=()=>dialog.remove();
  page(0);updateRows();dialog.showModal();
}
