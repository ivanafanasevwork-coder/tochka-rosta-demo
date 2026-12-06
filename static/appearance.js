// Personal wallpapers stay in this browser. Store thumbnails separately so opening the
// gallery never needs to decode the full-resolution library.
(() => {
  const app = window.platformAppearance;
  const root = document.documentElement;
  const presets = {default:'Фирменный', forest:'Туманный лес', lake:'Горное озеро', coast:'Морской закат'};
  const colors = {brand:'Фирменный', '#2878bd':'Лазурь', '#765cc3':'Ирис', '#b86337':'Терракота', '#b14976':'Пион'};
  const swatchColor = value => value === 'brand' ? (app.value.style !== 'platform' ? '#89c765' : '#378363') : value;
  let database;
  function openLibrary() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        const request = indexedDB.open('tochka-rosta-wallpapers', 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('photos');
          request.result.createObjectStore('catalog', {keyPath:'id'});
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => { db.close(); database = null; };
          resolve(db);
        };
      }).catch(err => { database = null; throw err; });
    }
    return database;
  }
  async function transaction(stores, mode, run) {
    const db = await openLibrary();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const request = run(tx);
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = () => reject(tx.error || new Error('Хранилище недоступно'));
      tx.onerror = () => reject(tx.error);
    });
  }

  let photoId, photoUrl;
  function clearPhotoUrl() {
    root.style.removeProperty('--uploaded-photo');
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = null;
  }
  async function syncPhoto() {
    const id = app.value.wallpaper;
    if (photoId === id) return;
    photoId = id;
    clearPhotoUrl();
    if (!id.startsWith('photo-')) return;
    try {
      const blob = await transaction('photos', 'readonly', tx => tx.objectStore('photos').get(id));
      if (photoId !== id) return;
      if (!blob) { app.change({wallpaper:'default'}); return; }
      photoUrl = URL.createObjectURL(blob);
      root.style.setProperty('--uploaded-photo', 'url("' + photoUrl + '")');
    } catch { if (photoId === id) photoId = null; }
  }
  window.addEventListener('appearancechange', syncPhoto);
  syncPhoto();

  const dialog = document.createElement('dialog');
  dialog.id = 'appearanceDialog';
  dialog.className = 'appearance-dialog';
  dialog.setAttribute('aria-labelledby', 'appearanceTitle');
  const icon = (path, size = 18) => '<svg aria-hidden="true" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + path + '</svg>';
  const uploadIcon = icon('<path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>');
  const closeIcon = icon('<path d="m6 6 12 12M18 6 6 18"/>');
  const themeIcons = {
    system:icon('<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',15),
    light:icon('<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',15),
    dark:icon('<path d="M20 14A8.5 8.5 0 0 1 10 4a8.5 8.5 0 1 0 10 10Z"/>',15)
  };
  function choice(key,value,label,content) {
    return '<button type="button" data-setting="' + key + '" data-value="' + value + '" aria-label="' + label +
      '" aria-pressed="false">' + content + '</button>';
  }
  dialog.innerHTML = `
    <div class="ap-head"><div><p>Настройки</p><h2 id="appearanceTitle">Внешний вид</h2></div><button class="ap-close" type="button" aria-label="Закрыть настройки">${closeIcon}</button></div>
    <div class="ap-scroll"><div class="ap-layout">
      <figure class="ap-figure">
        <div class="ap-scene"><div class="ap-mini" aria-hidden="true">
          <div class="ap-mini-top"><i></i><i></i><i></i></div>
          <div class="ap-mini-body"><span class="ap-mini-brand"></span><div class="ap-mini-rule"></div><div class="ap-mini-rule"></div><div class="ap-mini-rule"></div></div>
        </div></div>
        <figcaption><b>Предпросмотр</b><span data-preview-name></span></figcaption>
      </figure>
      <div class="ap-controls">
        <fieldset><legend>Стиль интерфейса</legend><div class="ap-styles">
          ${choice('style','classic','Классика','<i class="ap-style-classic" aria-hidden="true"></i>Классика')}
          ${choice('style','platform','Платформа','<i class="ap-style-platform" aria-hidden="true"></i>Платформа')}
          ${choice('style','school','Сайт центра','<i class="ap-style-school" aria-hidden="true"></i>Сайт центра')}
        </div></fieldset>
        <fieldset><legend>Фон рабочего пространства</legend>
          <div class="ap-gallery">${Object.entries(presets).map(([id,label])=>choice('wallpaper',id,label,'<span class="ap-landscape ap-landscape-'+id+'"></span><span>'+label+'</span>')).join('')}</div>
          <div class="ap-upload"><button type="button" data-upload>${uploadIcon} Загрузить свой фон</button><small>JPG, PNG или WebP · до 20 МБ</small>
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden></div>
          <div class="ap-library" hidden><h3>Мои фоны</h3><div class="ap-gallery" data-library></div></div>
          <div class="ap-slider" data-veil-row><label for="apVeil">Приглушение фона</label><output for="apVeil"></output><input type="range" id="apVeil" min="0" max="100" data-range="veil"></div>
        </fieldset>
        <fieldset><legend>Тема</legend><div class="ap-segment">${Object.entries({system:'Системная',light:'Светлая',dark:'Тёмная'}).map(([id,label])=>choice('theme',id,label,themeIcons[id]+label)).join('')}</div></fieldset>
        <fieldset><legend>Цвет акцента</legend><div class="ap-swatches">${Object.entries(colors).map(([id,label])=>choice('accent',id,label,'<i style="background:'+swatchColor(id)+'"></i>')).join('')}
          <label class="ap-color" title="Выбрать свой цвет"><input type="color" aria-label="Свой цвет акцента"><span>Свой цвет</span></label></div></fieldset>
        <fieldset><legend>Панели</legend><div class="ap-segment">${choice('glass','false','Классические','Классические')}${choice('glass','true','Стеклянные','Стеклянные')}</div>
          <div class="ap-slider" data-glass-row><label for="apGlass">Прозрачность панелей</label><output for="apGlass"></output><input type="range" id="apGlass" min="0" max="100" data-range="transparency"></div></fieldset>
      </div>
    </div></div>
    <div class="ap-foot"><button class="ap-reset" type="button">Сбросить оформление</button><span role="status" class="ap-status"></span><button type="button" class="ap-done">Готово</button></div>`;
  document.body.append(dialog);
  const find = selector => dialog.querySelector(selector);
  const upload = find('.ap-upload');
  const fileInput = find('input[type=file]');
  const status = find('.ap-status');
  let library = [];
  function paint() {
    if (!dialog.open) return;
    const state = app.value;
    dialog.querySelectorAll('button[data-setting]').forEach(b => b.setAttribute('aria-pressed', String(String(state[b.dataset.setting]) === b.dataset.value)));
    dialog.querySelectorAll('[data-range]').forEach(input => {
      input.value = state[input.dataset.range];
      input.previousElementSibling.textContent = input.value + '%';
    });
    find('[data-setting="accent"][data-value="brand"] i').style.background = swatchColor('brand');
    find('.ap-color input').value = swatchColor(state.accent);
    find('.ap-color').classList.toggle('ap-selected', !(state.accent in colors));
    find('[data-veil-row]').hidden = state.wallpaper === 'default';
    find('[data-glass-row]').hidden = !state.glass || matchMedia('(prefers-reduced-transparency: reduce)').matches;
    find('[data-preview-name]').textContent = presets[state.wallpaper] || library.find(p => p.id === state.wallpaper)?.name || 'Свой фон';
    if (!app.persisted) status.textContent = 'Браузер разрешил применить настройки только на этой странице.';
  }
  window.addEventListener('appearancechange', paint);

  function renderLibrary() {
    const list = find('[data-library]');
    list.replaceChildren();
    library.forEach(photo => {
      const wrap = document.createElement('div');
      wrap.className = 'ap-photo';
      const tile = document.createElement('button');
      tile.type = 'button'; tile.dataset.setting = 'wallpaper'; tile.dataset.value = photo.id;
      const thumb = document.createElement('img');
      thumb.alt = ''; thumb.src = photo.thumb; thumb.className = 'ap-landscape';
      const name = document.createElement('span'); name.textContent = photo.name; tile.title = photo.name;
      tile.append(thumb,name);
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'ap-remove'; remove.dataset.remove = photo.id;
      remove.setAttribute('aria-label','Удалить фон «'+photo.name+'»'); remove.title = 'Удалить фон'; remove.innerHTML = closeIcon;
      wrap.append(tile,remove); list.append(wrap);
    });
    find('.ap-library').hidden = !library.length;
    paint();
  }
  async function refreshLibrary() {
    try {
      library = await transaction('catalog','readonly',tx => tx.objectStore('catalog').getAll());
      library.sort((a,b)=>b.created-a.created);
      renderLibrary();
    } catch { status.textContent = 'Локальная галерея недоступна в этом браузере.'; }
  }
  document.querySelectorAll('[data-open-appearance]').forEach(button => button.onclick = () => {
    status.textContent = '';
    dialog.showModal(); paint(); refreshLibrary();
    find('.ap-scroll').scrollTop = 0;
  });
  find('.ap-done').onclick = find('.ap-close').onclick = () => dialog.close();
  find('.ap-reset').onclick = () => { app.reset(); status.textContent = app.persisted ? 'Фирменное оформление восстановлено.' : 'Настройки применены на этой странице.'; };
  dialog.addEventListener('click', async e => {
    const remove = e.target.closest('[data-remove]');
    if (remove) {
      try {
        const id = remove.dataset.remove;
        await transaction(['photos','catalog'],'readwrite',tx => {
          tx.objectStore('photos').delete(id); return tx.objectStore('catalog').delete(id);
        });
        if (app.value.wallpaper === id) app.change({wallpaper:'default'});
        await refreshLibrary(); find('[data-upload]').focus(); status.textContent = 'Фон удалён.';
      } catch { status.textContent = 'Не удалось удалить фон.'; }
      return;
    }
    const b = e.target.closest('[data-setting]');
    if (!b) return;
    status.textContent = '';
    app.change({[b.dataset.setting]:b.dataset.setting === 'glass' ? b.dataset.value === 'true' : b.dataset.value});
  });
  dialog.addEventListener('input', e => {
    const el = e.target;
    if (el.dataset.range) app.change({[el.dataset.range]:Number(el.value)});
    if (el.type === 'color') app.change({accent:el.value});
  });

  async function preparePhoto(file) {
    if (!['image/jpeg','image/png','image/webp'].includes(file.type)) throw new Error('Выберите файл JPG, PNG или WebP.');
    if (file.size > 20 * 1024 * 1024) throw new Error('Для фона нужен файл не больше 20 МБ.');
    const img = new Image();
    const url = URL.createObjectURL(file);
    try {
      img.src = url;
      await img.decode().catch(() => { throw new Error('Не удалось прочитать изображение. Выберите другой файл.'); });
      const canvas = document.createElement('canvas');
      function draw(size) {
        const scale = Math.min(1, size / Math.max(img.naturalWidth,img.naturalHeight));
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#f2f5f3'; ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(img,0,0,canvas.width,canvas.height);
      }
      draw(2048);
      const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',.85));
      if (!blob) throw new Error('Не удалось подготовить изображение.');
      draw(250);
      return {blob, thumb:canvas.toDataURL('image/jpeg',.78)};
    } finally { URL.revokeObjectURL(url); }
  }
  let uploading = false;
  async function addPhoto(file) {
    if (!file || uploading) return;
    uploading = true; find('[data-upload]').disabled = true;
    status.textContent = 'Подготовка изображения…';
    try {
      const {blob,thumb} = await preparePhoto(file);
      const random = crypto.getRandomValues(new Uint8Array(16));
      const id = 'photo-' + [...random].map(n => n.toString(16).padStart(2,'0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
      const name = file.name.replace(/\.[^.]+$/,'').trim() || 'Свой фон';
      await transaction(['catalog','photos'],'readwrite',tx => {
        tx.objectStore('photos').add(blob,id);
        return tx.objectStore('catalog').add({id,name,thumb,created:Date.now()});
      });
      app.change({wallpaper:id});
      await refreshLibrary(); status.textContent = app.persisted ? 'Ваш фон применён.' : 'Фон применён на этой странице.';
    } catch (err) {
      status.textContent = err instanceof DOMException ? 'Не удалось сохранить изображение в браузере.' : err.message;
    } finally { uploading = false; find('[data-upload]').disabled = false; fileInput.value = ''; }
  }
  upload.onclick = e => { if (e.target !== fileInput && !uploading) fileInput.click(); };
  fileInput.onchange = () => addPhoto(fileInput.files[0]);
  upload.ondragover = e => { e.preventDefault(); upload.classList.add('ap-drag'); };
  upload.ondragleave = () => upload.classList.remove('ap-drag');
  upload.ondrop = e => { e.preventDefault(); upload.classList.remove('ap-drag'); addPhoto(e.dataTransfer.files[0]); };
})();
