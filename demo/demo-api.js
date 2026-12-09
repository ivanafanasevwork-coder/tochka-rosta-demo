/* Демо-режим для GitHub Pages: сервера нет, поэтому запросы к /api/ обрабатываются прямо в браузере.
 * Логика повторяет backend/lms/views.py и access.py (права, статусы, последовательное открытие уроков,
 * учёт просмотра видео). Данные хранятся в localStorage этого браузера и никуда не отправляются.
 * Это макет для показа, а не рабочая система: настоящая платформа — Django в папке backend. */
(function () {
  const DB_KEY = 'tochka-demo-db-v3', SESSION_KEY = 'tochka-demo-session';
  const DEMO_PASSWORD = 'tochka-demo-2026';
  const DEMO_VIDEO = 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4';
  const MAX_FILE = 1.5 * 1024 * 1024; // в демо файлы лежат в localStorage, поэтому лимит маленький
  const ALLOWED_EXT = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'txt', 'rtf', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'zip', 'rar', '7z', 'mp3', 'mp4', 'mov', 'dwg', 'dxf'];

  // Адрес сайта (папка над static/): на GitHub Pages сайт живёт не в корне домена
  const BASE = new URL('..', document.currentScript.src).href;
  window.BASE = BASE;

  const ROLE = { employee: 'Сотрудник', superadmin: 'Суперадминистратор', admin: 'Администратор', teacher: 'Преподаватель', student: 'Ученик', parent: 'Родитель' };
  const ACCESS = { all: 'Все уроки сразу', sequential: 'Последовательно', schedule: 'По расписанию' };
  const CSTATUS = { draft: 'Черновик', published: 'Опубликован', archived: 'В архиве' };
  const ESTATUS = { active: 'Обучается', suspended: 'Доступ приостановлен', finished: 'Завершил' };
  const SSTATUS = { not_started: 'Не начато', in_progress: 'Выполняется', submitted: 'Отправлено', reviewing: 'На проверке', needs_work: 'Требуется доработка', accepted: 'Принято', rejected: 'Не принято' };
  const DECISION = { accepted: 'Принято', needs_work: 'Требуется доработка', rejected: 'Не принято' };
  const CAN_SUBMIT = ['not_started', 'in_progress', 'needs_work'];
  const DAY = 86400000;

  // ---------- хранилище ----------
  const now = () => new Date();
  const iso = d => (d ? new Date(d).toISOString() : null);

  function seed() {
    const t = Date.now(), until = iso(t + 90 * DAY);
    const db = { seq: {}, users: [], groups: [], courses: [], modules: [], lessons: [], assignments: [],
      enrollments: [], progress: [], submissions: [], versions: [], attachments: [], reviews: [], audit: [],
      clients: [], organizations: [], promos: [], contracts: [], schedule: [], payments: [], events: [] };
    const add = (table, obj) => { db.seq[table] = (db.seq[table] || 0) + 1; obj.id = db.seq[table]; db[table].push(obj); return obj; };
    const mk = (username, role, first_name, last_name, middle_name = '') => add('users', { username, role, first_name, last_name, middle_name,
      email: '', phone: '', is_active: true, password: DEMO_PASSWORD, last_login: null });
    mk('owner', 'superadmin', 'Ольга', 'Смирнова');
    const admin = mk('admin', 'admin', 'Марина', 'Козлова');
    const viktor = mk('viktor', 'teacher', 'Виктор', 'Соколов', 'Николаевич');
    const dmitry = mk('dmitry', 'teacher', 'Дмитрий', 'Орлов', 'Игоревич');
    const ivan = mk('ivan', 'student', 'Иван', 'Петров');
    const anna = mk('anna', 'student', 'Анна', 'Петрова');
    const oleg = mk('oleg', 'student', 'Олег', 'Морозов');
    const group = add('groups', { name: 'СВ-1', teacher: viktor.id, archived: false });
    const course = add('courses', { direction: 'Сварочное производство', title: 'Сварщик ручной дуговой сварки',
      description: 'Программа профессионального обучения: охрана труда, электротехника, РДС, контроль швов.',
      price: 32000, access_mode: 'sequential', status: 'published', version: 1, published_at: iso(t), created_at: iso(t - 2000) });
    const m1 = add('modules', { course: course.id, title: 'Безопасность и основы', order: 1 });
    const m2 = add('modules', { course: course.id, title: 'Ручная дуговая сварка', order: 2 });
    const L = (module, order, title, body, video_url = '') => add('lessons', { module, order, title, body, video_url, video_duration: 0, opens_at: null, is_archived: false });
    const l1 = L(m1.id, 1, 'Охрана труда при сварочных работах', 'Опасные факторы при сварке: излучение дуги, брызги металла, сварочный аэрозоль, поражение током.\n\nПосмотрите видео до конца и выполните задание ниже.', DEMO_VIDEO);
    L(m1.id, 2, 'Основы электротехники для сварщика', 'Сила тока, напряжение, полярность. Источники питания дуги: трансформатор, выпрямитель, инвертор.');
    const l3 = L(m2.id, 1, 'Виды сварных швов', 'Швы по положению в пространстве: нижний, вертикальный, горизонтальный, потолочный.');
    const l4 = L(m2.id, 2, 'Выбор электродов', 'Марки электродов, диаметр и сила тока, прокалка перед работой.');
    const A = (lesson, title, description, due_days) => add('assignments', { lesson, title, description, max_score: 5, due_days, is_archived: false });
    A(l1.id, 'Средства индивидуальной защиты', 'Перечислите СИЗ сварщика и объясните, от чего защищает каждое. Можно приложить фото своей экипировки.', 7);
    A(l3.id, 'Положения швов', 'Опишите четыре положения шва и объясните, почему потолочный сложнее.', 21);
    A(l4.id, 'Подбор электрода', 'Подберите марку и диаметр электрода для стали 3 мм. Обоснуйте.', 28);
    add('courses', { direction: 'Сварочное производство', title: 'Полуавтоматическая сварка MIG/MAG', description: 'Черновик курса', price: 28000,
      access_mode: 'all', status: 'draft', version: 0, published_at: null, created_at: iso(t - 1000) });
    for (const st of [ivan, anna]) add('enrollments', { student: st.id, course: course.id, group: group.id, teacher: null, status: 'active', access_from: iso(t), access_until: until, course_version: 1, created_at: iso(t) });
    // Олег учится у другого преподавателя: Виктор не должен видеть его работы
    add('enrollments', { student: oleg.id, course: course.id, group: null, teacher: dmitry.id, status: 'active', access_from: iso(t), access_until: until, course_version: 1, created_at: iso(t + 1) });
    seedCrm(db, add, admin, course, ivan, anna, oleg);
    return db;
  }

  let db, savedSnapshot;
  try { savedSnapshot = localStorage.getItem(DB_KEY); db = JSON.parse(savedSnapshot); } catch (e) { db = null; }
  if (!db || !db.users) { db = seed(); save(); }
  function save() {
    try { savedSnapshot = JSON.stringify(db); localStorage.setItem(DB_KEY, savedSnapshot); }
    catch (e) { throw httpError(400, { detail: 'В демо закончилось место в браузере. Нажмите «Сбросить демо» вверху страницы.' }); }
  }
  function insert(table, obj) { db.seq[table] = (db.seq[table] || 0) + 1; obj.id = db.seq[table]; db[table].push(obj); return obj; }
  const get = (table, id) => db[table].find(x => x.id === Number(id)) || null;
  const where = (table, fn) => db[table].filter(fn);

  window.tochkaDemoReset = async () => { await mediaStore('readwrite',s=>s.clear()).catch(()=>{}); localStorage.removeItem(DB_KEY); localStorage.removeItem(SESSION_KEY); location.href = BASE; };

  // ---------- ошибки как у сервера ----------
  function httpError(status, data) { const e = new Error('http'); e.status = status; e.data = data; return e; }
  const notFound = () => httpError(404, { detail: 'Страница не найдена.' });
  const denied = msg => httpError(403, { detail: msg || 'Недостаточно прав' });
  const invalid = data => httpError(400, data);

  // ---------- модель ----------
  const fullName = u => [u.last_name, u.first_name, u.middle_name].filter(Boolean).join(' ') || u.username;
  const shortName = u => [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username;
  const isManager = u => u.role === 'admin' || u.role === 'superadmin';
  const person = id => { const u = get('users', id); return u ? { id: u.id, name: fullName(u) } : null; };
  const assignedStaffRole = u => (db.staffRoles || []).find(r => r.id === u.staff_role_id);
  const effectiveGrants = u => u.staff_role_id ? (assignedStaffRole(u)?.crm_access || {}) : (u.crm_access || {});
  const userJson = u => ({ id: u.id, username: u.username, avatar:u.avatar || '', full_name: fullName(u), short_name: shortName(u), first_name: u.first_name,
    last_name: u.last_name, role: u.role, role_label: ROLE[u.role], is_active: u.is_active, email: u.email, phone: u.phone, last_login: u.last_login, ...(u.role === 'employee' ? {crm_access:effectiveGrants(u), job_title:u.job_title || '',
      staff_role_id:u.staff_role_id || null, staff_role_name:assignedStaffRole(u)?.name || ''} : {}) });
  const effectiveTeacher = e => e.teacher || (e.group ? (get('groups', e.group) || {}).teacher || null : null);
  const isOpen = e => { const n = now(); return e.status === 'active' && new Date(e.access_from) <= n && (!e.access_until || n < new Date(e.access_until)); };
  const lessonCourse = l => get('modules', l.module).course;

  function audit(me, action, type, id, details = {}) {
    db.audit.unshift({ at: iso(now()), actor: me ? me.id : null, action, object: type ? `${type} #${id}` : '', details });
    db.audit = db.audit.slice(0, 200);
  }

  // ---------- права (access.py) ----------
  const teacherEnrollments = t => where('enrollments', e => e.teacher === t.id || (!e.teacher && e.group && (get('groups', e.group) || {}).teacher === t.id));
  function visibleEnrollments(u) {
    if (isManager(u)) return db.enrollments.slice();
    if (u.role === 'teacher') return teacherEnrollments(u);
    return where('enrollments', e => e.student === u.id);
  }
  const visibleSubmissions = u => { const ids = visibleEnrollments(u).map(e => e.id); return where('submissions', s => ids.includes(s.enrollment)); };
  function getSubmission(u, id) { const s = visibleSubmissions(u).find(x => x.id === Number(id)); if (!s) throw notFound(); return s; }
  function canReview(u, sub) {
    if (isManager(u)) return true;
    return u.role === 'teacher' && effectiveTeacher(get('enrollments', sub.enrollment)) === u.id;
  }
  function courseLessons(course) {
    const mods = where('modules', m => m.course === course.id).sort((a, b) => a.order - b.order || a.id - b.id);
    return mods.flatMap(m => where('lessons', l => l.module === m.id && !l.is_archived).sort((a, b) => a.order - b.order || a.id - b.id));
  }
  function lessonCompleted(studentId, lesson) {
    const asg = where('assignments', a => a.lesson === lesson.id && !a.is_archived);
    if (asg.length) return asg.every(a => db.submissions.some(s => s.assignment === a.id && s.student === studentId && s.status === 'accepted'));
    return db.progress.some(p => p.student === studentId && p.lesson === lesson.id && p.completed_at);
  }
  function lessonStates(studentId, course) {
    let prevDone = true; const n = now();
    const gate = firstGate(studentId, course);
    return courseLessons(course).map(lesson => {
      const done = lessonCompleted(studentId, lesson);
      const open = course.access_mode === 'sequential' ? prevDone
        : course.access_mode === 'schedule' ? (!lesson.opens_at || new Date(lesson.opens_at) <= n) : true;
      prevDone = done;
      const gated = gate && laterModule(lesson.module, gate.module);
      return { lesson, open:open && !gated, done, gate:gated ? gate.title : null };
    });
  }
  function studentEnrollment(u, course) {
    const e = db.enrollments.find(x => x.student === u.id && x.course === course.id);
    return e && isOpen(e) && course.status === 'published' ? e : null;
  }
  function lessonAccess(u, lessonId) {
    const lesson = get('lessons', lessonId);
    if (!lesson || lesson.is_archived) throw notFound();
    const course = get('courses', lessonCourse(lesson));
    if (isManager(u)) return [lesson, null];
    if (u.role === 'teacher') { if (teacherEnrollments(u).some(e => e.course === course.id)) return [lesson, null]; throw notFound(); }
    if (u.role === 'student') {
      const enr = studentEnrollment(u, course);
      if (enr) {
        const st = lessonStates(u.id, course).find(s => s.lesson.id === lesson.id);
        if (st && st.open) return [lesson, enr];
        if (st) throw denied('Урок ещё закрыт: он откроется после предыдущих уроков или по расписанию.');
      }
    }
    throw notFound();
  }

  // ---------- JSON как у сервера ----------
  const blobUrls = {};
  function attachmentJson(a) {
    if (!blobUrls[a.id]) {
      const [head, b64] = a.data.split(',');
      const bin = atob(b64), arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      blobUrls[a.id] = URL.createObjectURL(new Blob([arr], { type: head.slice(5).split(';')[0] || 'application/octet-stream' }));
    }
    return { id: a.id, name: a.name, size: a.size, url: blobUrls[a.id] };
  }
  function submissionJson(s, withHistory = false) {
    const a = get('assignments', s.assignment), l = get('lessons', a.lesson), c = get('courses', lessonCourse(l));
    const data = { id: s.id, status: s.status, status_label: SSTATUS[s.status], score: s.score, max_score: a.max_score,
      assignment: { id: a.id, title: a.title, description: a.description }, lesson: { id: l.id, title: l.title },
      course: { id: c.id, title: c.title }, student: person(s.student), teacher: person(effectiveTeacher(get('enrollments', s.enrollment))),
      updated_at: s.updated_at, draft_text: s.draft_text };
    if (withHistory) data.versions = where('versions', v => v.submission === s.id).sort((x, y) => x.number - y.number).map(v => ({
      number: v.number, text: v.text, created_at: v.created_at,
      attachments: where('attachments', x => x.version === v.id).map(attachmentJson),
      reviews: where('reviews', r => r.version === v.id).map(r => ({ decision: r.decision, decision_label: DECISION[r.decision], score: r.score,
        comment: r.comment, reviewer: person(r.reviewer), created_at: r.created_at })),
    }));
    return data;
  }
  function courseTree(c, studentId) {
    const states = studentId ? Object.fromEntries(lessonStates(studentId, c).map(s => [s.lesson.id, s])) : {};
    const modules = where('modules', m => m.course === c.id).sort((a, b) => a.order - b.order).map(m => ({
      id: m.id, title: m.title, order: m.order,
      quizzes: studentId ? (db.quizzes || []).filter(q=>q.module===m.id && quizAvailable(get('users',studentId),q))
        .map(q=>({id:q.id,title:q.title})) : [],
      lessons: where('lessons', l => l.module === m.id && !l.is_archived).sort((a, b) => a.order - b.order).map(l => {
        const item = { id: l.id, title: l.title, order: l.order, has_video: !!l.video_url, opens_at: l.opens_at,
          assignments: where('assignments', a => a.lesson === l.id && !a.is_archived).map(a => ({ id: a.id, title: a.title })) };
        if (studentId) { const st = states[l.id]; item.gate = st?.gate; item.open = !!(st && st.open); item.done = !!(st && st.done); }
        return item;
      }),
    }));
    return { id: c.id, title: c.title, direction: c.direction, description: c.description, price: c.price || 0, access_mode: c.access_mode,
      access_mode_label: ACCESS[c.access_mode], status: c.status, status_label: CSTATUS[c.status], version: c.version,
      published_at: c.published_at, modules };
  }
  function studentProgress(studentId, c) {
    const st = lessonStates(studentId, c), done = st.filter(s => s.done).length;
    return { lessons_total: st.length, lessons_done: done, percent: st.length ? Math.round(done * 100 / st.length) : 0 };
  }
  function enrollmentJson(e) {
    let days_left = null;
    if (e.access_until) days_left = Math.max(0, Math.ceil((new Date(e.access_until) - now()) / DAY));
    const g = e.group ? get('groups', e.group) : null;
    return { id: e.id, student: person(e.student), course: { id: e.course, title: get('courses', e.course).title },
      group: g ? { id: g.id, name: g.name } : null, teacher: person(effectiveTeacher(e)), status: e.status, status_label: ESTATUS[e.status],
      access_from: e.access_from, access_until: e.access_until, days_left, course_version: e.course_version };
  }
  function studentOverview(student, limit = 10) {
    const courses = [];
    for (const e of where('enrollments', x => x.student === student.id)) {
      const c = get('courses', e.course);
      if (c.status !== 'published') continue;
      const item = enrollmentJson(e);
      item.is_open = isOpen(e);
      item.progress = studentProgress(student.id, c);
      const nxt = lessonStates(student.id, c).find(s => s.open && !s.done);
      item.course.direction = c.direction || '';
      item.continue_lesson = nxt ? { id: nxt.lesson.id, title: nxt.lesson.title, has_video: !!nxt.lesson.video_url,
        minutes: nxt.lesson.video_duration ? Math.round(nxt.lesson.video_duration / 60) : null } : null;
      const mods = where('modules', m => m.course === c.id).sort((a, b) => a.order - b.order || a.id - b.id).map(m => m.id);
      item.modules_total = mods.length;
      item.module_number = nxt && mods.includes(nxt.lesson.module) ? mods.indexOf(nxt.lesson.module) + 1 : mods.length;
      courses.push(item);
    }
    const subs = where('submissions', s => s.student === student.id).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const byAsg = Object.fromEntries(subs.map(s => [s.assignment, s]));
    const upcoming = [];
    for (const e of where('enrollments', x => x.student === student.id && get('courses', x.course).status === 'published')) {
      const c = get('courses', e.course);
      for (const l of courseLessons(c)) for (const a of where('assignments', x => x.lesson === l.id && !x.is_archived)) {
        const s = byAsg[a.id];
        if (s && ['accepted', 'rejected', 'submitted', 'reviewing'].includes(s.status)) continue;
        const due = a.due_days ? iso(new Date(e.access_from).getTime() + a.due_days * DAY) : null;
        upcoming.push({ assignment: { id: a.id, title: a.title, description: a.description }, lesson: { id: l.id, title: l.title }, course: c.title, due,
          overdue: !!(due && new Date(due) < now()), status: s ? s.status : 'not_started', status_label: s ? SSTATUS[s.status] : 'Не начато' });
      }
    }
    upcoming.sort((x, y) => (x.due === null) - (y.due === null) || (x.due || '').localeCompare(y.due || ''));
    const subIds = subs.map(s => s.id);
    const comments = db.reviews.filter(r => subIds.includes(get('versions', r.version).submission))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5).map(r => {
        const sub = get('submissions', get('versions', r.version).submission);
        return { assignment: get('assignments', sub.assignment).title, decision_label: DECISION[r.decision], score: r.score, comment: r.comment,
          reviewer: person(r.reviewer), created_at: r.created_at, submission_id: sub.id };
      });
    const graded = subs.filter(s => s.score !== null && s.score !== undefined).map(s => s.score * 100 / (get('assignments', s.assignment).max_score || 5));
    return { student: person(student.id), courses, upcoming: upcoming.slice(0, limit), comments, submissions: subs.map(s => submissionJson(s)),
      average_score: graded.length ? Math.round(graded.reduce((a, b) => a + b, 0) / graded.length) : null };
  }

  // ---------- проверки ввода ----------
  function field(d, name, required = true) {
    let v = d[name]; if (typeof v === 'string') v = v.trim();
    if (required && (v === '' || v === undefined || v === null)) throw invalid({ [name]: 'Обязательное поле' });
    return v === undefined || v === null ? '' : v;
  }
  function checkPassword(p) {
    const errs = [];
    if (String(p).length < 8) errs.push('Введённый пароль слишком короткий. Он должен содержать как минимум 8 символов.');
    if (/^\d+$/.test(p)) errs.push('Введённый пароль состоит только из цифр.');
    if (errs.length) throw invalid({ password: errs });
  }
  function parsePrice(d) {
    const v = Math.round(parseFloat(String(d.price || 0).replace(/\s/g, '').replace(',', '.')) * 100) / 100;
    if (isNaN(v)) throw invalid({ price: 'Введите стоимость числом' });
    if (v < 0) throw invalid({ price: 'Стоимость не может быть отрицательной' });
    return v;
  }
  const requireRoles = (u, ...roles) => { if (!roles.includes(u.role)) throw denied(); };
  const scopes = ['clients', 'finance', 'courses', 'groups', 'enroll', 'audit'];
  function requireManager(u, section, write = false) {
    if (isManager(u)) return;
    const access = u.role === 'employee' && scopes.includes(section) && effectiveGrants(u)[section];
    if (access !== 'edit' && (write || access !== 'read')) throw denied();
  }
  function cleanGrants(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length ||
        Object.entries(value).some(([k,v]) => !scopes.includes(k) || !['read','edit'].includes(v) || (k === 'audit' && v !== 'read')))
      throw invalid({crm_access:'Выберите доступные разделы и уровни доступа.'});
    return {...value};
  }
  function staffText(value, field, required) {
    if (typeof value !== 'string' || value.trim().length > 120 || (required && !value.trim()))
      throw invalid({[field]:'Введите название длиной до 120 символов.'});
    return value.trim();
  }
  function staffSettings(data, current) {
    const result = {};
    if ('job_title' in data) result.job_title = staffText(data.job_title, 'job_title', false);
    const hasRole = 'staff_role_id' in data;
    const id = hasRole ? data.staff_role_id : current?.staff_role_id;
    if (id != null) {
      if (!(db.staffRoles || []).some(r => r.id === id)) throw invalid({staff_role_id:'Роль не найдена.'});
      if ('crm_access' in data) throw invalid({crm_access:'Права назначенной роли изменяются в разделе «Роли доступа».'});
      if (hasRole) Object.assign(result, {staff_role_id:id, crm_access:{}});
    } else {
      if ('crm_access' in data || !current || current.staff_role_id) result.crm_access = cleanGrants(data.crm_access);
      if (hasRole) result.staff_role_id = null;
    }
    return result;
  }
  function employeeLogin(value) {
    if (!/^[\p{L}\p{N}_@.+-]{1,150}$/u.test(value)) throw invalid({username:'Проверьте написание логина.'});
    return value;
  }
  async function employeeVerifier(password, salt = Array.from(crypto.getRandomValues(new Uint8Array(16)))) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({name:'PBKDF2', hash:'SHA-256', salt:Uint8Array.from(salt), iterations:210000}, key, 256);
    return {salt, hash:Array.from(new Uint8Array(bits), n => n.toString(16).padStart(2, '0')).join('')};
  }

  async function readFiles(form) {
    const files = form.getAll('files').filter(f => f && f.name);
    if (files.length > 10) throw invalid({ files: 'Не больше 10 файлов' });
    for (const f of files) {
      const ext = f.name.includes('.') ? f.name.split('.').pop().toLowerCase() : '';
      if (!ALLOWED_EXT.includes(ext)) throw invalid({ files: `Тип файла «${f.name}» не поддерживается` });
      if (f.size > MAX_FILE) throw invalid({ files: `В демо-версии файл «${f.name}» должен быть меньше 1,5 МБ (на сервере — до 200 МБ)` });
    }
    return Promise.all(files.map(f => new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res({ name: f.name.slice(0, 255), size: f.size, data: r.result });
      r.onerror = () => rej(invalid({ files: 'Не удалось прочитать файл' }));
      r.readAsDataURL(f);
    })));
  }

  // ---------- маршруты ----------
  const routes = [];
  const route = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:\w+/g, '(\\d+)') + '$'), fn });

  route('GET', 'auth/csrf', () => ({ ok: true }));
  route('POST', 'auth/login', async (me, d) => {
    const u = db.users.find(x => x.username === String(d.username || '').trim().toLowerCase());
    const matches = u?.role === 'employee'
      ? u.verifier && typeof d.password === 'string' && (await employeeVerifier(d.password, u.verifier.salt)).hash === u.verifier.hash
      : u && typeof d.password === 'string' && u.password === d.password;
    if (!matches || !u.is_active) throw invalid({ detail: 'Неверный логин или пароль' });
    u.last_login = iso(now());
    localStorage.setItem(SESSION_KEY, String(u.id));
    return userJson(u);
  });
  route('POST', 'auth/logout', () => { localStorage.removeItem(SESSION_KEY); return { ok: true }; });
  const cabinetOf = user => isManager(user) || user.role === 'employee' ? 'manage' : user.role;
  route('GET', 'auth/me', me => ({...userJson(me), tour_seen:(me.tour_visits || []).includes(cabinetOf(me))}));
  route('POST', 'auth/cabinet-visit', (me, data) => {
    const cabinet = cabinetOf(me);
    if (data.user !== me.id || data.cabinet !== cabinet) throw denied('Учётная запись или кабинет изменились.');
    me.tour_visits ||= [];
    if (me.tour_visits.includes(cabinet)) return {first:false};
    me.tour_visits.push(cabinet);
    return {first:true};
  });

  route('GET', 'admin/options', (me, d, q) => {
    const section = q.get('section');
    if (!['clients','enroll','groups'].includes(section)) throw invalid({section:'Неизвестный справочник'});
    requireManager(me, section, section !== 'clients');
    const roles = ['teacher'];
    if (section === 'enroll') roles.push('student');
    if (section === 'clients') {
      roles.push('admin','superadmin');
      if (isManager(me)) roles.push('parent');
    }
    return {users:db.users.filter(u => u.is_active && (roles.includes(u.role) ||
      (section === 'clients' && u.role === 'employee' && effectiveGrants(u).clients))).map(u =>
      ({id:u.id, role:u.role, username:u.username, full_name:fullName(u), is_active:true})),
      groups:section === 'groups' ? [] : db.groups.filter(g => !g.archived).map(({id,name}) => ({id,name})),
      courses:section === 'groups' ? [] : db.courses.map(c => ({id:c.id,title:c.title,status:c.status,price:c.price,...courseAssignments(c),methods:c.plan && !c.price?['full']:c.plan?.methods || legacyMethods,installments:c.plan?.installments || 3}))};
  });

  route('GET', 'admin/staff-roles', me => {
    requireManager(me);
    return [...(db.staffRoles || [])].sort((a,b) => a.name.localeCompare(b.name,'ru'));
  });
  function saveStaffRole(me, data, current) {
    const name = staffText('name' in data ? data.name : current?.name, 'name', true).replace(/\s+/g, ' ');
    const access = cleanGrants('crm_access' in data ? data.crm_access : current?.crm_access);
    db.staffRoles ||= [];
    if (db.staffRoles.some(r => r.id !== current?.id && r.name.toLowerCase() === name.toLowerCase()))
      throw invalid({name:'Роль с таким названием уже есть.'});
    const saved = current ? Object.assign(current, {name, crm_access:access}) : insert('staffRoles', {name, crm_access:access});
    audit(me, current ? 'staff_role.update' : 'staff_role.create', 'StaffRole', saved.id, {name, crm_access:access});
    return current ? saved : [201, saved];
  }
  route('POST', 'admin/staff-roles', (me, data) => {
    requireManager(me);
    return saveStaffRole(me, data);
  });
  route('PATCH', 'admin/staff-roles/:id', (me, data, q, id) => {
    requireManager(me);
    const current = (db.staffRoles || []).find(r => r.id === Number(id));
    if (!current) throw notFound();
    return saveStaffRole(me, data, current);
  });

  route('GET', 'admin/users', (me, d, q) => {
    requireManager(me);
    const order = ['superadmin', 'admin', 'teacher', 'student', 'parent'];
    return db.users.filter(u => !q.get('role') || u.role === q.get('role'))
      .sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role) || a.last_name.localeCompare(b.last_name, 'ru') || a.username.localeCompare(b.username)).map(userJson);
  });
  route('POST', 'admin/users', async (me, d) => {
    requireManager(me);
    const role = field(d, 'role');
    if (!ROLE[role]) throw invalid({ role: 'Неизвестная роль' });
    if ((role === 'superadmin' || role === 'admin') && me.role !== 'superadmin') throw denied('Администраторов создаёт только суперадминистратор');
    const username = field(d, 'username').toLowerCase(), password = role === 'employee' ? d.password : field(d, 'password');
    const first_name = field(d, 'first_name');
    checkPassword(password);
    if (db.users.some(u => u.username === username)) throw invalid({ username: 'Такой логин уже есть' });
    let credentials = {password};
    if (role === 'employee') {
      if (typeof password !== 'string' || !password.trim()) throw invalid({password:'Задайте пароль'});
      employeeLogin(username);
      credentials = {is_active:d.is_active === undefined || d.is_active === true, ...staffSettings(d), verifier:await employeeVerifier(password)};
    }
    const u = insert('users', { username, role, first_name, last_name: field(d, 'last_name', false), middle_name: '', email: field(d, 'email', false),
      phone: field(d, 'phone', false), is_active: true, ...credentials, last_login: null });
    audit(me, 'user.create', 'User', u.id, {role, ...(u.role === 'employee' ? {crm_access:effectiveGrants(u), staff_role_id:u.staff_role_id || null} : {})});
    return [201, userJson(u)];
  });
  route('PATCH', 'admin/users/:id', async (me, d, q, id) => {
    requireManager(me);
    const u = get('users', id); if (!u) throw notFound();
    if ((u.role === 'superadmin' || u.role === 'admin') && me.role !== 'superadmin') throw denied('Менять администраторов может только суперадминистратор');
    const changes = {}, update = {};
    if (u.role === 'employee') {
      Object.assign(changes, staffSettings(d, u));
      if ('username' in d) {
        changes.username = employeeLogin(field(d,'username').toLowerCase());
        if (db.users.some(x => x.id !== u.id && x.username === changes.username)) throw invalid({username:'Такой логин уже есть'});
      }
      if ('first_name' in d) field(d, 'first_name');
    }
    if ('is_active' in d) changes.is_active = !!d.is_active;
    for (const f of ['first_name','last_name','email','phone']) if (f in d) changes[f] = String(d[f]).trim();
    Object.assign(update, changes);
    if (d.password) {
      checkPassword(d.password);
      if (u.role === 'employee') update.verifier = await employeeVerifier(d.password);
      else update.password = d.password;
      changes.password = 'changed';
    }
    Object.assign(u, update);
    if (d.password || !u.is_active) revoke(u);
    audit(me, 'user.update', 'User', u.id, changes);
    return userJson(u);
  });
  // В демо у браузера одна «сессия»: завершить можно только её
  function revoke(u) { if (localStorage.getItem(SESSION_KEY) === String(u.id)) { localStorage.removeItem(SESSION_KEY); return 1; } return 0; }
  route('POST', 'admin/users/:id/revoke-sessions', (me, d, q, id) => {
    requireManager(me);
    const u = get('users', id); if (!u) throw notFound();
    const n = revoke(u); audit(me, 'user.revoke_sessions', 'User', u.id, { sessions: n });
    return { revoked: n };
  });
  route('GET', 'admin/groups', me => {
    requireManager(me, 'groups');
    return db.groups.slice().sort((a, b) => a.archived - b.archived || a.name.localeCompare(b.name, 'ru')).map(g => ({ id: g.id, name: g.name,
      teacher: person(g.teacher), archived: g.archived, students: where('enrollments', e => e.group === g.id).length }));
  });
  route('POST', 'admin/groups', (me, d) => {
    requireManager(me, 'groups', true);
    let teacher = null;
    if (d.teacher) { const t = get('users', d.teacher); if (!t || t.role !== 'teacher') throw notFound(); teacher = t.id; }
    const name = field(d, 'name');
    if (db.groups.some(g => g.name === name)) throw invalid({ name: 'Группа с таким названием уже есть' });
    const g = insert('groups', { name, teacher, archived: false });
    audit(me, 'group.create', 'StudyGroup', g.id);
    return [201, { id: g.id, name: g.name }];
  });
  route('GET', 'admin/audit', me => { requireManager(me, 'audit'); return db.audit.map(a => ({ at: a.at, actor: person(a.actor), action: a.action, object: a.object, details: a.details })); });

  route('GET', 'admin/courses', me => {
    requireManager(me, 'courses');
    return db.courses.slice().sort((a, b) => b.created_at.localeCompare(a.created_at)).map(c => ({ id: c.id, title: c.title, direction: c.direction,
      status: c.status, status_label: CSTATUS[c.status], version: c.version, price: c.price || 0, access_mode_label: ACCESS[c.access_mode],
      lessons: courseLessons(c).length, students: where('enrollments', e => e.course === c.id).length }));
  });
  route('POST', 'admin/courses', (me, d) => {
    requireManager(me, 'courses', true);
    const mode = d.access_mode || 'all';
    if (!ACCESS[mode]) throw invalid({ access_mode: 'Неизвестный режим' });
    const c = insert('courses', { title: field(d, 'title'), direction: field(d, 'direction', false), description: field(d, 'description', false),
      price: parsePrice(d), access_mode: mode, status: 'draft', version: 0, published_at: null, created_at: iso(now()) });
    audit(me, 'course.create', 'Course', c.id);
    return [201, courseTree(c)];
  });
  route('GET', 'admin/courses/:id', (me, d, q, id) => { requireManager(me, 'courses'); const c = get('courses', id); if (!c) throw notFound(); return courseTree(c); });
  route('PATCH', 'admin/courses/:id', (me, d, q, id) => {
    requireManager(me, 'courses', true);
    const c = get('courses', id); if (!c) throw notFound();
    for (const f of ['title', 'direction', 'description']) if (f in d) c[f] = String(d[f]).trim();
    if ('price' in d) c.price = parsePrice(d);
    if ('access_mode' in d) { if (!ACCESS[d.access_mode]) throw invalid({ access_mode: 'Неизвестный режим' }); c.access_mode = d.access_mode; }
    audit(me, 'course.update', 'Course', c.id, 'price' in d ? { price: String(c.price) } : {});
    return courseTree(c);
  });
  route('POST', 'admin/courses/:id/publish', (me, d, q, id) => {
    requireManager(me, 'courses', true);
    const c = get('courses', id); if (!c) throw notFound();
    if (!courseLessons(c).length) throw invalid({ detail: 'Нельзя опубликовать курс без уроков' });
    c.status = 'published'; c.version += 1; c.published_at = iso(now());
    audit(me, 'course.publish', 'Course', c.id, { version: c.version });
    return courseTree(c);
  });
  route('POST', 'admin/courses/:id/modules', (me, d, q, id) => {
    requireManager(me, 'courses', true);
    const c = get('courses', id); if (!c) throw notFound();
    const order = Math.max(0, ...where('modules', m => m.course === c.id).map(m => m.order)) + 1;
    const m = insert('modules', { course: c.id, title: field(d, 'title'), order });
    audit(me, 'module.create', 'Module', m.id, { course: c.id });
    return [201, { id: m.id, title: m.title, order: m.order }];
  });
  function lessonFields(l, d) {
    for (const f of ['title', 'body', 'video_url']) if (f in d) l[f] = String(d[f]).trim();
    if (l.video_url && !/^https?:\/\//i.test(l.video_url)) throw invalid({ video_url: 'Введите правильный URL.' });
    if ('video_duration' in d) l.video_duration = parseInt(d.video_duration || 0, 10) || 0;
    if ('opens_at' in d) l.opens_at = d.opens_at ? iso(d.opens_at) : null;
    if ('order' in d) l.order = parseInt(d.order, 10);
  }
  route('POST', 'admin/modules/:id/lessons', (me, d, q, id) => {
    requireManager(me, 'courses', true);
    const m = get('modules', id); if (!m) throw notFound();
    field(d, 'title');
    const l = { module: m.id, order: Math.max(0, ...where('lessons', x => x.module === m.id).map(x => x.order)) + 1, title: '', body: '', video_url: '', video_duration: 0, opens_at: null, is_archived: false };
    lessonFields(l, d);
    insert('lessons', l);
    audit(me, 'lesson.create', 'Lesson', l.id, { course: m.course });
    return [201, { id: l.id, title: l.title }];
  });
  route('PATCH', 'admin/lessons/:id', (me, d, q, id) => {
    requireManager(me, 'courses', true);
    const l = get('lessons', id); if (!l) throw notFound();
    lessonFields(l, d); audit(me, 'lesson.update', 'Lesson', l.id);
    return { id: l.id, title: l.title };
  });
  route('DELETE', 'admin/lessons/:id', (me, d, q, id) => {
    requireManager(me, 'courses', true);
    const l = get('lessons', id); if (!l) throw notFound();
    // Урок с результатами учеников не удаляем, а убираем в архив
    const asg = where('assignments', a => a.lesson === l.id).map(a => a.id);
    const has = db.progress.some(p => p.lesson === l.id) || db.submissions.some(s => asg.includes(s.assignment));
    if (has) l.is_archived = true;
    else { db.lessons = db.lessons.filter(x => x !== l); db.assignments = db.assignments.filter(a => a.lesson !== l.id); }
    audit(me, has ? 'lesson.archive' : 'lesson.delete', 'Lesson', l.id);
    return { archived: has };
  });
  route('POST', 'admin/lessons/:id/assignments', (me, d, q, id) => {
    requireManager(me, 'courses', true);
    const l = get('lessons', id); if (!l) throw notFound();
    const a = insert('assignments', { lesson: l.id, title: field(d, 'title'), description: field(d, 'description', false),
      max_score: parseInt(d.max_score, 10) || 5, due_days: d.due_days ? parseInt(d.due_days, 10) : null, is_archived: false });
    audit(me, 'assignment.create', 'Assignment', a.id, { lesson: l.id });
    return [201, { id: a.id, title: a.title }];
  });

  route('GET', 'admin/enrollments', me => { requireManager(me, 'enroll'); return db.enrollments.slice().sort((a, b) => b.created_at.localeCompare(a.created_at)).map(enrollmentJson); });
  route('POST', 'admin/enrollments', (me, d) => {
    requireManager(me, 'enroll', true);
    const st = get('users', d.student), c = get('courses', d.course);
    if (!st || st.role !== 'student' || !c) throw notFound();
    let teacher = null, group = null;
    if (d.teacher) { const t = get('users', d.teacher); if (!t || t.role !== 'teacher') throw notFound(); teacher = t.id; }
    if (d.group) { const g = get('groups', d.group); if (!g) throw notFound(); group = g.id; }
    checkCourseAssignment(c,teacher,group);
    if (db.enrollments.some(e => e.student === st.id && e.course === c.id)) throw invalid({ detail: 'Ученик уже зачислен на этот курс' });
    const days = parseInt(d.days || 0, 10) || 0, t = now();
    const e = insert('enrollments', { student: st.id, course: c.id, teacher, group, status: 'active', access_from: iso(t),
      access_until: days ? iso(t.getTime() + days * DAY) : null, course_version: c.version, created_at: iso(t) });
    audit(me, 'enrollment.create', 'Enrollment', e.id, { student: st.id, course: c.id });
    return [201, enrollmentJson(e)];
  });
  route('PATCH', 'admin/enrollments/:id', (me, d, q, id) => {
    requireManager(me, 'enroll', true);
    const e = get('enrollments', id); if (!e) throw notFound();
    const changes = {};
    if (d.extend_days) { const base = Math.max(e.access_until ? new Date(e.access_until).getTime() : 0, Date.now()); e.access_until = iso(base + parseInt(d.extend_days, 10) * DAY); changes.access_until = e.access_until; }
    if (d.status) { if (!ESTATUS[d.status]) throw invalid({ status: 'Неизвестный статус' }); e.status = d.status; changes.status = e.status; }
    if ('teacher' in d) { if (d.teacher) { const t = get('users', d.teacher); if (!t || t.role !== 'teacher') throw notFound(); e.teacher = t.id; } else e.teacher = null; changes.teacher = e.teacher; }
    audit(me, 'enrollment.update', 'Enrollment', e.id, changes);
    return enrollmentJson(e);
  });

  route('GET', 'student/dashboard', me => { requireRoles(me, 'student'); return studentOverview(me); });
  route('GET', 'student/courses/:id', (me, d, q, id) => {
    requireRoles(me, 'student');
    const c = get('courses', id); if (!c || !studentEnrollment(me, c)) throw notFound();
    const data = courseTree(c, me.id); data.progress = studentProgress(me.id, c); return data;
  });
  route('GET', 'lessons/:id', (me, d, q, id) => {
    const [l, enr] = lessonAccess(me, id);
    const c = get('courses', lessonCourse(l));
    const data = { id: l.id, title: l.title, body: l.body, video_url: l.video_url, video_duration: l.video_duration,
      course: { id: c.id, title: c.title }, module: get('modules', l.module).title, assignments: [] };
    if (enr) {
      let p = db.progress.find(x => x.student === me.id && x.lesson === l.id);
      if (!p) p = insert('progress', { student: me.id, lesson: l.id, position: 0, watched_seconds: 0, watched_ranges: [], completed_at: null });
      data.progress = { position: p.position, watched_seconds: p.watched_seconds, watched_ranges: p.watched_ranges, completed: !!p.completed_at };
    }
    for (const a of where('assignments', x => x.lesson === l.id && !x.is_archived)) {
      const item = { id: a.id, title: a.title, description: a.description, max_score: a.max_score };
      if (enr) {
        const s = db.submissions.find(x => x.student === me.id && x.assignment === a.id);
        item.submission = s ? submissionJson(s, true) : null;
        item.can_submit = !s || CAN_SUBMIT.includes(s.status);
      }
      data.assignments.push(item);
    }
    return data;
  });
  route('POST', 'lessons/:id/progress', (me, d, q, id) => {
    requireRoles(me, 'student');
    const [l] = lessonAccess(me, id);
    const duration = parseFloat(d.duration) || l.video_duration || 0;
    let p = db.progress.find(x => x.student === me.id && x.lesson === l.id);
    if (!p) p = insert('progress', { student: me.id, lesson: l.id, position: 0, watched_seconds: 0, watched_ranges: [], completed_at: null });
    if ('position' in d) { const pos = Math.max(0, parseFloat(d.position) || 0); p.position = duration ? Math.min(pos, duration) : pos; }
    // Объединяем новые отрезки с уже просмотренными; один отрезок не длиннее 65 с
    const clean = [];
    for (const seg of d.segments || []) {
      let a = parseFloat(seg[0]), b = parseFloat(seg[1]);
      if (isNaN(a) || isNaN(b)) continue;
      if (duration) { a = Math.max(0, Math.min(a, duration)); b = Math.max(0, Math.min(b, duration)); }
      if (a >= 0 && a < b && b - a <= 65) clean.push([a, b]);
    }
    const merged = [];
    for (const [a, b] of p.watched_ranges.concat(clean).sort((x, y) => x[0] - y[0] || x[1] - y[1])) {
      if (merged.length && a <= merged[merged.length - 1][1] + 1) merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], b);
      else merged.push([a, b]);
    }
    p.watched_ranges = merged.map(([a, b]) => [Math.round(a * 10) / 10, Math.round(b * 10) / 10]);
    p.watched_seconds = Math.round(merged.reduce((s, [a, b]) => s + b - a, 0) * 10) / 10;
    if (duration && !p.completed_at && p.watched_seconds >= 0.9 * duration) p.completed_at = iso(now());
    if (!l.video_duration && duration) l.video_duration = Math.floor(duration);
    return { position: p.position, watched_seconds: p.watched_seconds, completed: !!p.completed_at };
  });
  route('POST', 'lessons/:id/complete', (me, d, q, id) => {
    requireRoles(me, 'student');
    const [l] = lessonAccess(me, id);
    if (l.video_url) throw invalid({ detail: 'Урок с видео засчитывается после просмотра' });
    let p = db.progress.find(x => x.student === me.id && x.lesson === l.id);
    if (!p) p = insert('progress', { student: me.id, lesson: l.id, position: 0, watched_seconds: 0, watched_ranges: [], completed_at: null });
    if (!p.completed_at) p.completed_at = iso(now());
    return { completed: true };
  });
  function assignmentForStudent(me, id) {
    requireRoles(me, 'student');
    const a = get('assignments', id); if (!a || a.is_archived) throw notFound();
    const [, enr] = lessonAccess(me, a.lesson);
    return [a, enr];
  }
  function getOrCreateSub(me, a, enr) {
    let s = db.submissions.find(x => x.student === me.id && x.assignment === a.id);
    if (!s) s = insert('submissions', { assignment: a.id, student: me.id, enrollment: enr.id, status: 'not_started', draft_text: '', score: null, updated_at: iso(now()) });
    return s;
  }
  route('POST', 'assignments/:id/draft', (me, d, q, id) => {
    const [a, enr] = assignmentForStudent(me, id);
    const s = getOrCreateSub(me, a, enr);
    if (!CAN_SUBMIT.includes(s.status)) throw invalid({ detail: 'Работа уже отправлена' });
    s.draft_text = String(d.text || '');
    if (s.status === 'not_started') s.status = 'in_progress';
    s.updated_at = iso(now());
    return submissionJson(s);
  });
  route('POST', 'assignments/:id/submit', async (me, d, q, id, form) => {
    const [a, enr] = assignmentForStudent(me, id);
    const text = String((form ? form.get('text') : d.text) || '').trim();
    const files = form ? await readFiles(form) : [];
    if (!text && !files.length) throw invalid({ detail: 'Добавьте текст ответа или файл' });
    const s = getOrCreateSub(me, a, enr);
    if (!CAN_SUBMIT.includes(s.status)) throw invalid({ detail: 'Работа уже на проверке или проверена' });
    const number = Math.max(0, ...where('versions', v => v.submission === s.id).map(v => v.number)) + 1;
    const v = insert('versions', { submission: s.id, number, text, created_at: iso(now()) });
    for (const f of files) insert('attachments', { version: v.id, ...f });
    s.status = 'submitted'; s.draft_text = ''; s.updated_at = iso(now());
    return [201, submissionJson(s, true)];
  });

  route('GET', 'submissions/:id', (me, d, q, id) => { const s = getSubmission(me, id); const data = submissionJson(s, true); data.can_review = canReview(me, s); return data; });
  route('POST', 'submissions/:id/take', (me, d, q, id) => {
    const s = getSubmission(me, id);
    if (!canReview(me, s)) throw denied('Проверять может только преподаватель ученика');
    if (s.status === 'submitted') { s.status = 'reviewing'; s.updated_at = iso(now()); }
    return submissionJson(s);
  });
  route('POST', 'submissions/:id/review', (me, d, q, id) => {
    const s = getSubmission(me, id);
    if (!canReview(me, s)) throw denied('Проверять может только преподаватель ученика');
    const decision = d.decision;
    if (!DECISION[decision]) throw invalid({ decision: 'Выберите решение' });
    const max = get('assignments', s.assignment).max_score;
    let score = d.score === undefined || d.score === null || d.score === '' ? null : parseInt(d.score, 10);
    if (score !== null && !(score >= 0 && score <= max)) throw invalid({ score: `Оценка от 0 до ${max}` });
    const comment = String(d.comment || '').trim();
    if (decision === 'needs_work' && !comment) throw invalid({ comment: 'Напишите, что доработать' });
    if (!['submitted', 'reviewing'].includes(s.status)) throw invalid({ detail: 'Нет новой версии для проверки' });
    const v = where('versions', x => x.submission === s.id).sort((x, y) => y.number - x.number)[0];
    insert('reviews', { version: v.id, reviewer: me.id, decision, score, comment, created_at: iso(now()) });
    s.status = decision; if (decision === 'accepted') s.score = score; s.updated_at = iso(now());
    audit(me, 'submission.review', 'Submission', s.id, { decision, score, version: v.number });
    return submissionJson(s, true);
  });

  route('GET', 'teacher/queue', (me, d, q) => {
    requireRoles(me, 'teacher', 'admin', 'superadmin');
    const st = q.get('status');
    let list = visibleSubmissions(me);
    if (st === 'pending' || !st) list = list.filter(s => ['submitted', 'reviewing'].includes(s.status));
    else if (st !== 'all') list = list.filter(s => s.status === st);
    return list.sort((a, b) => a.updated_at.localeCompare(b.updated_at)).map(s => submissionJson(s));
  });
  route('GET', 'teacher/students', me => {
    requireRoles(me, 'teacher', 'admin', 'superadmin');
    return visibleEnrollments(me).map(e => {
      const c = get('courses', e.course), st = get('users', e.student);
      const lessonIds = courseLessons(c).map(l => l.id);
      const watched = db.progress.filter(p => p.student === st.id && lessonIds.includes(p.lesson)).reduce((s, p) => s + p.watched_seconds, 0);
      let overdue = 0;
      for (const l of courseLessons(c)) for (const a of where('assignments', x => x.lesson === l.id && !x.is_archived && x.due_days)) {
        const s = db.submissions.find(x => x.assignment === a.id && x.student === st.id);
        if (new Date(e.access_from).getTime() + a.due_days * DAY < Date.now() && (!s || CAN_SUBMIT.includes(s.status))) overdue++;
      }
      const g = e.group ? get('groups', e.group) : null;
      return { enrollment_id: e.id, student: person(st.id), course: c.title, group: g ? g.name : null, last_login: st.last_login,
        progress: studentProgress(st.id, c), watched_minutes: Math.round(watched / 60), overdue, status_label: ESTATUS[e.status] };
    });
  });

  // ---------- CRM (повторяет backend/crm/views.py) ----------
  // Даты договоров и платежей — календарные дни (ГГГГ-ММ-ДД) по местному времени
  function ymd(d) { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; }
  function seedCrm(db, add, admin, course, ivan, anna, oleg) {
    const t = Date.now(), DAYMS = 86400000, day = n => ymd(t + n * DAYMS), ts = iso(t);
    const org = add('organizations', { name: 'ООО «СеверСтройМонтаж»', inn: '7802345678', kpp: '780201001',
      contact_name: 'Сергей Волков, начальник участка', phone: '+7 812 555-20-10', email: 'hr@ssm.example' });
    const start10 = add('promos', { code: 'СТАРТ10', percent: 10, amount: null, valid_until: `${new Date().getFullYear()}-12-31`, max_uses: null, is_active: true });
    add('promos', { code: 'ДРУГ3000', percent: null, amount: 3000, valid_until: null, max_uses: null, is_active: true });
    const client = (user, last_name, first_name, phone, source, status, kw = {}) => add('clients', Object.assign({ user, last_name, first_name,
      middle_name: '', phone, email: '', birth_date: null, snils: '', education: '', workplace: '', organization: null, status, source,
      manager: admin.id, consent_pd_at: ts, consent_ads: false, notes: '', created_at: ts, updated_at: ts }, kw));
    const contract = (cl, parts, first, promo, organization) => {
      const discount = promo ? Math.round(course.price * promo.percent) / 100 : 0, total = course.price - discount;
      const enr = db.enrollments.find(e => e.student === cl.user && e.course === course.id);
      const k = add('contracts', { number: '', client: cl.id, course: course.id, payer: organization ? 'organization' : 'client',
        organization: organization ? organization.id : null, signed_at: day(first), price: course.price, discount, promo: promo ? promo.id : null,
        total, status: 'active', enrollment: enr ? enr.id : null, comment: '', created_at: ts });
      k.number = `ТР-${k.signed_at.slice(0, 4)}-${String(k.id).padStart(5, '0')}`;
      for (let i = 0; i < parts; i++) add('schedule', { contract: k.id, due_date: day(first + 30 * i), amount: total / parts });
      return k;
    };
    const pay = (k, amount, method, n, extra = {}) => add('payments', Object.assign({ contract: k.id, kind: 'payment', amount, method,
      paid_at: day(n), external_id: null, comment: '', created_by: admin.id, created_at: ts }, extra));
    const note = (cl, text, kind = 'system') => add('events', { client: cl.id, kind, text, author: admin.id, created_at: ts });

    const c1 = client(ivan.id, 'Петров', 'Иван', '+7 921 100-11-22', 'site', 'studying', { email: 'ivan@example.com', education: 'spo', workplace: 'ИП Петров, монтажник' });
    pay(contract(c1, 1, -20), 32000, 'online', -20, { external_id: 'demo-online-0001' });
    note(c1, 'Заявка с сайта, оплатил онлайн, зачислен в группу СВ-1');
    const c2 = client(anna.id, 'Петрова', 'Анна', '+7 921 200-33-44', 'referral', 'studying', { education: 'higher' });
    pay(contract(c2, 3, -40, start10), 9600, 'card', -40);
    note(c2, 'Рассрочка на 3 платежа по промокоду СТАРТ10. Второй платёж просрочен — напомнить.', 'note');
    const c3 = client(oleg.id, 'Морозов', 'Олег', '+7 911 300-55-66', 'employer', 'studying', { organization: org.id, workplace: 'ООО «СеверСтройМонтаж», сварщик 3 разряда' });
    pay(contract(c3, 2, -15, null, org), 16000, 'invoice', -14, { comment: 'Платёжное поручение № 418' });
    note(c3, 'Обучение оплачивает работодатель двумя частями по счёту');
    client(null, 'Примерова', 'Алиса', '', 'site', 'new', { age_group_hint: 'child', email: 'family@example.com' });
    note(client(null, 'Сидоров', 'Алексей', '+7 999 400-77-88', 'site', 'new'), 'Заявка с сайта: интересует полуавтоматическая сварка MIG/MAG, удобно вечером');
    note(client(null, 'Кузнецова', 'Елена', '+7 999 500-12-34', 'phone', 'in_work', { email: 'elena.k@example.com' }), 'Консультация по программе РДС. Попросила договор на почту, перезвонить в пятницу', 'call');
    note(client(null, 'Никитин', 'Павел', '+7 999 600-98-76', 'other', 'lost'), 'Отказ: выбрал обучение ближе к дому', 'call');
  }

  const CL_STATUS = { new: 'Новая заявка', in_work: 'Консультация', contract: 'Договор заключён', studying: 'Обучается', finished: 'Завершил обучение', lost: 'Отказ' };
  const CL_SOURCE = { site: 'Сайт kursy-spb.com', phone: 'Звонок', referral: 'Рекомендация', employer: 'От работодателя', other: 'Другое' };
  const CL_EDU = { '': 'Не указано', school: 'Среднее общее', spo: 'Среднее профессиональное', higher: 'Высшее', student: 'Получает СПО или высшее' };
  const K_STATUS = { draft: 'Черновик', active: 'Действует', done: 'Исполнен', terminated: 'Расторгнут' };
  const K_PAYER = { client: 'Сам клиент', organization: 'Организация' };
  const P_KIND = { payment: 'Оплата', refund: 'Возврат' };
  const P_METHOD = { online: 'Онлайн-оплата', card: 'Картой в центре', invoice: 'По счёту (безналичный)', cash: 'Наличными' };
  const EV_KIND = { note: 'Заметка', call: 'Звонок', meeting: 'Встреча', message: 'Письмо или сообщение', system: 'Событие' };
  const cents = x => Math.round((Number(x) || 0) * 100);
  const r2 = x => Math.round((Number(x) || 0) * 100) / 100;
  const rubTxt = v => r2(v).toLocaleString('ru-RU', { maximumFractionDigits: 2 }).replace(/ /g, ' ') + ' ₽';
  const clName = c => [c.last_name, c.first_name, c.middle_name].filter(Boolean).join(' ');
  const todayStr = () => ymd(Date.now());
  function addMonths(s, n) {
    const [y, m, d] = s.split('-').map(Number), base = new Date(y, m - 1 + n, 1);
    const last = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
    return ymd(new Date(base.getFullYear(), base.getMonth(), Math.min(d, last)));
  }
  function parseMoney(d, name, required = true, allowZero = false) {
    const raw = d[name];
    if (raw === undefined || raw === null || raw === '') { if (required) throw invalid({ [name]: 'Обязательное поле' }); return null; }
    const v = r2(parseFloat(String(raw).replace(/\s/g, '').replace(',', '.')));
    if (isNaN(v)) throw invalid({ [name]: 'Введите сумму числом' });
    if (v < 0 || (v === 0 && !allowZero)) throw invalid({ [name]: 'Сумма должна быть больше нуля' });
    return v;
  }
  function parseDay(d, name, def = null) {
    if (!d[name]) return def;
    const v = String(d[name]).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw invalid({ [name]: 'Дата в формате ГГГГ-ММ-ДД' });
    return v;
  }
  const crmEvent = (clientId, text, me, kind = 'system') => insert('events', { client: clientId, kind, text, author: me ? me.id : null, created_at: iso(now()) });

  function contractMoney(k, today = todayStr()) {
    const pays = where('payments', p => p.contract === k.id);
    const paidC = pays.reduce((s, p) => s + (p.kind === 'payment' ? cents(p.amount) : -cents(p.amount)), 0);
    const refC = pays.filter(p => p.kind === 'refund').reduce((s, p) => s + cents(p.amount), 0);
    const sched = where('schedule', s => s.contract === k.id).sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id - b.id);
    let cum = 0, next = null, overdueSince = null;
    const schedule = sched.map(s => {
      cum += cents(s.amount);
      const covered = paidC >= cum;
      if (!covered) {
        if (!next) next = { due_date: s.due_date, amount: Math.min(cents(s.amount), cum - paidC) / 100 };
        if (s.due_date < today && !overdueSince) overdueSince = s.due_date;
      }
      return { due_date: s.due_date, amount: r2(s.amount), paid: covered, overdue: !covered && s.due_date < today };
    });
    const dueNow = sched.filter(s => s.due_date < today).reduce((x, s) => x + cents(s.amount), 0);
    const closed = k.status === 'terminated' || k.status === 'draft';
    const debtC = closed ? 0 : Math.max(0, Math.min(dueNow, cents(k.total)) - paidC);
    const st = paidC >= cents(k.total) ? ['paid', 'Оплачен'] : paidC > 0 ? ['partial', 'Оплачен частично'] : ['unpaid', 'Не оплачен'];
    return { paid: paidC / 100, refunded: refC / 100, remaining: Math.max(0, cents(k.total) - paidC) / 100, debt: debtC / 100,
      overdue_since: debtC && overdueSince ? overdueSince : null, next_payment: closed ? null : next,
      payment_status: st[0], payment_status_label: st[1], schedule };
  }
  function paymentJson(p, withContract = true) {
    const data = { id: p.id, kind: p.kind, kind_label: P_KIND[p.kind], amount: r2(p.amount), method: p.method, method_label: P_METHOD[p.method],
      paid_at: p.paid_at, external_id: p.external_id, comment: p.comment, created_by: person(p.created_by) };
    if (withContract) {
      const k = get('contracts', p.contract), cl = get('clients', k.client), org = k.organization ? get('organizations', k.organization) : null;
      data.contract = { id: k.id, number: k.number, course: get('courses', k.course).title };
      data.client = { id: cl.id, name: clName(cl) };
      data.payer = org ? org.name : clName(cl);
    }
    return data;
  }
  const paymentsOf = kId => where('payments', p => p.contract === kId).sort((a, b) => b.paid_at.localeCompare(a.paid_at) || b.id - a.id);
  function contractJson(k, withPayments = true) {
    const cl = get('clients', k.client), org = k.organization ? get('organizations', k.organization) : null, promo = k.promo ? get('promos', k.promo) : null;
    const data = Object.assign({ id: k.id, number: k.number, signed_at: k.signed_at, client: { id: cl.id, name: clName(cl) },
      course: { id: k.course, title: get('courses', k.course).title }, payer: k.payer, payer_label: K_PAYER[k.payer],
      organization: org ? { id: org.id, name: org.name } : null, price: r2(k.price), discount: r2(k.discount), promo: promo ? promo.code : null,
      total: r2(k.total), status: k.status, status_label: K_STATUS[k.status], enrollment_id: k.enrollment, comment: k.comment }, contractMoney(k));
    data.financing=k.financing || (data.schedule.length>1 ? 'internal' : 'full');
    if (withPayments) data.payments = paymentsOf(k.id).map(p => paymentJson(p, false));
    return data;
  }
  const clientContracts = cl => where('contracts', k => k.client === cl.id).sort((a, b) => b.signed_at.localeCompare(a.signed_at) || b.id - a.id);
  function clientAgeGroup(cl) {
    if (!cl.birth_date) return cl.age_group_hint || 'adult';
    return cl.birth_date > addMonths(todayStr(), -216) ? 'child' : 'adult';
  }
  function clientShort(cl) {
    const ks = clientContracts(cl), ms = ks.map(k => contractMoney(k)), org = cl.organization ? get('organizations', cl.organization) : null;
    return { id: cl.id, age_group: clientAgeGroup(cl), full_name: clName(cl), phone: cl.phone, email: cl.email, status: cl.status, status_label: CL_STATUS[cl.status],
      source: cl.source, source_label: CL_SOURCE[cl.source], organization: org ? { id: org.id, name: org.name } : null,
      manager: person(cl.manager), has_account: !!cl.user, courses: ks.map(k => get('courses', k.course).title), created_at: cl.created_at,
      contracts: ks.length, total: r2(ks.filter(k => k.status !== 'terminated').reduce((s, k) => s + k.total, 0)),
      paid: r2(ms.reduce((s, m) => s + m.paid, 0)), debt: r2(ms.reduce((s, m) => s + m.debt, 0)) };
  }
  function clientFull(cl) {
    const data = clientShort(cl), u = cl.user ? get('users', cl.user) : null;
    data.guardians = (cl.guardians || []).map(id => get('users', id)).filter(Boolean)
      .map(u => ({ id: u.id, name: fullName(u), username: u.username }));
    Object.assign(data, { last_name: cl.last_name, first_name: cl.first_name, middle_name: cl.middle_name, birth_date: cl.birth_date,
      snils: cl.snils, education: cl.education, education_label: CL_EDU[cl.education], workplace: cl.workplace, consent_pd_at: cl.consent_pd_at,
      consent_ads: cl.consent_ads, notes: cl.notes, notes_pinned:!!cl.notes_pinned, updated_at: cl.updated_at,
      account: u ? { id: u.id, username: u.username, is_active: u.is_active, last_login: u.last_login } : null,
      contracts: clientContracts(cl).map(k => contractJson(k)),
      events: where('events', e => e.client === cl.id).sort((a, b) => Number(!!b.pinned)-Number(!!a.pinned) || b.created_at.localeCompare(a.created_at) || b.id - a.id).slice(0, 100)
        .map(e => ({ id: e.id, kind: e.kind, kind_label: EV_KIND[e.kind], pinned:!!e.pinned, text: e.text, author: person(e.author), created_at: e.created_at })),
      learning: u ? where('enrollments', e => e.student === u.id).map(e => ({ enrollment_id: e.id, course: get('courses', e.course).title,
        status_label: ESTATUS[e.status], teacher: person(effectiveTeacher(e)), access_until: e.access_until,
        progress: studentProgress(u.id, get('courses', e.course)) })) : [] });
    return data;
  }
  function advanceStatus(cl, st) {
    const order = ['new', 'in_work', 'contract', 'studying'];
    if (order.slice(0, order.indexOf(st)).includes(cl.status)) cl.status = st;
  }
  function applyClientFields(cl, d) {
    for (const f of ['last_name', 'first_name', 'middle_name', 'phone', 'email', 'workplace', 'notes']) if (f in d) cl[f] = String(d[f] || '').trim();
    if ('notes_pinned' in d) cl.notes_pinned=d.notes_pinned===true;
    if (!cl.notes) cl.notes_pinned=false;
    if ('snils' in d) {
      const g = String(d.snils || '').replace(/\D/g, '');
      if (g && g.length !== 11) throw invalid({ snils: 'СНИЛС — 11 цифр' });
      cl.snils = g ? `${g.slice(0, 3)}-${g.slice(3, 6)}-${g.slice(6, 9)} ${g.slice(9)}` : '';
    }
    if ('age_group' in d && !['adult', 'child'].includes(d.age_group)) throw invalid({ age_group: 'Выберите группу клиентов' });
    if ('age_group' in d || 'birth_date' in d) cl.age_group_hint = d.age_group || clientAgeGroup(cl);
    if ('birth_date' in d) {
      cl.birth_date = parseDay(d, 'birth_date');
      if (cl.birth_date && cl.birth_date > todayStr()) throw invalid({ birth_date: 'Дата рождения не может быть в будущем' });
    }
    for (const [f, map] of [['status', CL_STATUS], ['source', CL_SOURCE], ['education', CL_EDU]]) if (f in d) {
      if (!(d[f] in map)) throw invalid({ [f]: 'Неизвестное значение' });
      cl[f] = d[f];
    }
    if ('organization' in d) { if (d.organization && !get('organizations', d.organization)) throw notFound(); cl.organization = d.organization ? Number(d.organization) : null; }
    if ('manager' in d) {
      if (d.manager) { const m = get('users', d.manager); if (!m || (!isManager(m) && m.role !== 'employee')) throw notFound(); cl.manager = m.id; } else cl.manager = null;
    }
    if ('consent_ads' in d) cl.consent_ads = !!d.consent_ads;
    if (d.consent_pd && !cl.consent_pd_at) cl.consent_pd_at = iso(now());
    if (!cl.last_name || !cl.first_name) throw invalid({ last_name: 'Укажите фамилию и имя' });
    if (!cl.phone && !cl.email) throw invalid({ phone: 'Нужен телефон или e-mail, иначе с клиентом не связаться' });
  }
  const getClient = id => { const c = get('clients', id); if (!c) throw notFound(); return c; };
  const getContract = id => { const k = get('contracts', id); if (!k) throw notFound(); return k; };

  route('GET', 'crm/clients', (me, d, q) => {
    requireManager(me, 'clients');
    let list = db.clients.slice().sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
    const group = q.get('age_group');
    if (group && !['adult', 'child'].includes(group)) throw invalid({ age_group: 'Выберите группу клиентов' });
    if (group) list = list.filter(c => clientAgeGroup(c) === group);
    const s = (q.get('q') || '').trim().toLowerCase();
    if (s) list = list.filter(c => [c.last_name, c.first_name, c.phone, c.email].some(v => (v || '').toLowerCase().includes(s))
      || [c.organization, ...clientContracts(c).map(k => k.organization)].some(o => o && get('organizations', o).name.toLowerCase().includes(s)));
    if (q.get('status')) list = list.filter(c => c.status === q.get('status'));
    if (q.get('manager')) list = list.filter(c => String(c.manager) === q.get('manager'));
    let rows = list.map(clientShort);
    if (q.get('debt')) rows = rows.filter(r => r.debt > 0);
    return rows;
  });
  route('POST', 'crm/clients', (me, d) => {
    requireManager(me, 'clients', true);
    const cl = { user: null, last_name: '', first_name: '', middle_name: '', phone: '', email: '', birth_date: null, snils: '', education: '',
      workplace: '', organization: null, status: 'new', source: 'other', manager: me.id, consent_pd_at: null, consent_ads: false, notes: '',
      created_at: iso(now()), updated_at: iso(now()) };
    applyClientFields(cl, d);
    insert('clients', cl);
    crmEvent(cl.id, `Клиент добавлен: ${CL_SOURCE[cl.source].toLowerCase()}`, me);
    audit(me, 'client.create', 'Client', cl.id);
    return [201, clientFull(cl)];
  });
  route('GET', 'crm/clients/:id', (me, d, q, id) => { requireManager(me, 'clients'); return clientFull(getClient(id)); });
  route('PATCH', 'crm/clients/:id', (me, d, q, id) => {
    requireManager(me, 'clients', true);
    const cl = getClient(id), old = cl.status;
    const edited = { ...cl };
    applyClientFields(edited, d);
    Object.assign(cl, edited);
    cl.updated_at = iso(now());
    if (cl.user) { const u = get('users', cl.user); Object.assign(u, { last_name: cl.last_name, first_name: cl.first_name, middle_name: cl.middle_name, phone: cl.phone, email: cl.email }); }
    if (old !== cl.status) crmEvent(cl.id, `Статус: ${CL_STATUS[old]} → ${CL_STATUS[cl.status]}`, me);
    audit(me, 'client.update', 'Client', cl.id, { fields: Object.keys(d).filter(k => k !== 'consent_pd').sort() });
    return clientFull(cl);
  });
  route('POST', 'crm/clients/:id/account', (me, d, q, id) => {
    requireManager(me);
    const cl = getClient(id);
    if (cl.user) throw invalid({ detail: 'У клиента уже есть учётная запись' });
    const username = field(d, 'username').toLowerCase(), password = field(d, 'password');
    checkPassword(password);
    if (db.users.some(u => u.username === username)) throw invalid({ username: 'Такой логин уже есть' });
    const u = insert('users', { username, role: 'student', first_name: cl.first_name, last_name: cl.last_name, middle_name: cl.middle_name,
      email: cl.email, phone: cl.phone, is_active: true, password, last_login: null });
    cl.user = u.id;
    crmEvent(cl.id, `Создана учётная запись ученика: ${u.username}`, me);
    audit(me, 'client.account', 'Client', cl.id, { user: u.id });
    return [201, clientFull(cl)];
  });
  route('POST', 'crm/clients/:id/events', (me, d, q, id) => {
    requireManager(me, 'clients', true);
    const cl = getClient(id), kind = d.kind || 'note';
    if (!EV_KIND[kind] || kind === 'system') throw invalid({ kind: 'Неизвестный тип' });
    crmEvent(cl.id, field(d, 'text'), me, kind);
    return [201, clientFull(cl)];
  });

  const orgJson = o => ({ id: o.id, name: o.name, inn: o.inn, kpp: o.kpp, contact_name: o.contact_name, phone: o.phone, email: o.email,
    employees: where('clients', c => c.organization === o.id).length, contracts: where('contracts', k => k.organization === o.id).length });
  route('GET', 'crm/organizations', me => { requireManager(me, 'clients'); return db.organizations.slice().sort((a, b) => a.name.localeCompare(b.name, 'ru')).map(orgJson); });
  route('POST', 'crm/organizations', (me, d) => {
    requireManager(me, 'clients', true);
    const inn = String(d.inn || '').replace(/\D/g, '');
    if (inn && ![10, 12].includes(inn.length)) throw invalid({ inn: 'ИНН — 10 цифр у организации или 12 у ИП' });
    const o = insert('organizations', { name: field(d, 'name'), inn, kpp: String(d.kpp || '').replace(/\D/g, '').slice(0, 9),
      contact_name: field(d, 'contact_name', false), phone: field(d, 'phone', false), email: field(d, 'email', false) });
    audit(me, 'organization.create', 'Organization', o.id);
    return [201, orgJson(o)];
  });

  const promoJson = p => ({ id: p.id, code: p.code, percent: p.percent, amount: p.amount ? r2(p.amount) : null, valid_until: p.valid_until,
    max_uses: p.max_uses, uses: where('contracts', k => k.promo === p.id).length, is_active: p.is_active });
  route('GET', 'crm/promocodes', me => { requireManager(me, 'finance'); return db.promos.slice().sort((a, b) => b.is_active - a.is_active || a.code.localeCompare(b.code, 'ru')).map(promoJson); });
  route('POST', 'crm/promocodes', (me, d) => {
    requireManager(me, 'finance', true);
    const code = field(d, 'code').toUpperCase().replace(/\s/g, '');
    const percent = d.percent ? parseInt(d.percent, 10) : null, amount = parseMoney(d, 'amount', false);
    if ((percent === null) === (amount === null)) throw invalid({ percent: 'Укажите скидку в процентах или в рублях (что-то одно)' });
    if (percent !== null && !(percent >= 1 && percent <= 100)) throw invalid({ percent: 'Скидка от 1 до 100 %' });
    if (db.promos.some(p => p.code === code)) throw invalid({ code: 'Такой промокод уже есть' });
    const p = insert('promos', { code, percent, amount, valid_until: parseDay(d, 'valid_until'), max_uses: d.max_uses ? parseInt(d.max_uses, 10) : null, is_active: true });
    audit(me, 'promo.create', 'PromoCode', p.id, { code });
    return [201, promoJson(p)];
  });
  route('PATCH', 'crm/promocodes/:id', (me, d, q, id) => {
    requireManager(me, 'finance', true);
    const p = get('promos', id); if (!p) throw notFound();
    if ('is_active' in d) p.is_active = !!d.is_active;
    audit(me, 'promo.update', 'PromoCode', p.id, { is_active: p.is_active });
    return promoJson(p);
  });
  function findPromo(code, day) {
    const p = db.promos.find(x => x.code === String(code).trim().toUpperCase());
    if (!p || !p.is_active) throw invalid({ promo: 'Промокод не найден или отключён' });
    if (p.valid_until && p.valid_until < day) throw invalid({ promo: 'Срок действия промокода истёк' });
    if (p.max_uses !== null && where('contracts', k => k.promo === p.id).length >= p.max_uses) throw invalid({ promo: 'Промокод уже использован максимальное число раз' });
    return p;
  }

  route('POST', 'crm/contracts', (me, d) => {
    requireManager(me, 'clients', true);
    const cl = getClient(d.client), course = get('courses', d.course); if (!course) throw notFound();
    const signed = parseDay(d, 'signed_at', todayStr()), payer = d.payer || 'client';
    if (!K_PAYER[payer]) throw invalid({ payer: 'Неизвестный плательщик' });
    let org = null;
    if (payer === 'organization') {
      if (!d.organization) throw invalid({ organization: 'Выберите организацию-плательщика' });
      org = get('organizations', d.organization); if (!org) throw notFound();
    }
    const price = course.price || 0;
    if (!price && !course.plan) throw invalid({ course: 'У курса не указана стоимость. Укажите её в конструкторе курса.' });
    const promo = d.promo ? findPromo(d.promo, signed) : null;
    const discount = promo ? (promo.percent ? r2(price * promo.percent / 100) : Math.min(price, promo.amount)) : (parseMoney(d, 'discount', false, true) || 0);
    if (discount > price) throw invalid({ discount: 'Скидка больше цены курса' });
    const total = r2(price - discount), parts = whole(d.installments || 1,1,12);
    const financing=d.financing || (parts>1?'internal':'full');
    if (!(course.plan && !price ? ['full'] : course.plan?.methods || legacyMethods).includes(financing) || (financing==='internal' ? parts<2 : parts!==1)) throw bad('Проверьте способ оплаты и график курса.');
    if (!(parts >= 1 && parts <= 12)) throw invalid({ installments: 'Рассрочка от 1 до 12 платежей' });
    const firstDue = parseDay(d, 'first_due', signed);
    const k = insert('contracts', { number: '', client: cl.id, course: course.id, payer, financing, organization: org ? org.id : null, signed_at: signed,
      price, discount, promo: promo ? promo.id : null, total, status: 'active', enrollment: null, comment: field(d, 'comment', false), created_at: iso(now()) });
    k.number = `ТР-${signed.slice(0, 4)}-${String(k.id).padStart(5, '0')}`;
    const part = Math.floor(cents(total) / parts);
    for (let i = 0; i < parts; i++) insert('schedule', { contract: k.id, due_date: addMonths(firstDue, i), amount: (i === parts - 1 ? cents(total) - part * (parts - 1) : part) / 100 });
    advanceStatus(cl, 'contract');
    const plan = parts === 1 ? financingNames[financing] : parts < 5 ? `рассрочка на ${parts} платежа` : `рассрочка на ${parts} платежей`;
    crmEvent(cl.id, `Договор ${k.number}: «${course.title}», ${rubTxt(total)}, ${plan}`, me);
    audit(me, 'contract.create', 'Contract', k.id, { client: cl.id, course: course.id, total: String(total) });
    return [201, contractJson(k)];
  });
  route('PATCH', 'crm/contracts/:id', (me, d, q, id) => {
    requireManager(me, 'clients', true);
    const k = getContract(id);
    if ('status' in d) {
      if (!K_STATUS[d.status]) throw invalid({ status: 'Неизвестный статус' });
      if (d.status !== k.status) crmEvent(k.client, `Договор ${k.number}: ${K_STATUS[k.status].toLowerCase()} → ${K_STATUS[d.status].toLowerCase()}`, me);
      k.status = d.status;
    }
    if ('comment' in d) k.comment = String(d.comment).trim();
    audit(me, 'contract.update', 'Contract', k.id, { status: k.status });
    return contractJson(k);
  });
  route('POST', 'crm/contracts/:id/payments', (me, d, q, id) => {
    requireManager(me, 'clients');
    requireManager(me, 'finance', true);
    const k = getContract(id), ext = String(d.external_id || '').trim() || null;
    if (ext) {
      const dup = db.payments.find(p => p.external_id === ext);
      if (dup) {
        if (dup.contract !== k.id) throw invalid({ external_id: 'Операция с этим номером уже записана по другому договору' });
        return { duplicate: true, payment: paymentJson(dup), contract: contractJson(k) };
      }
    }
    const kind = d.kind || 'payment', method = d.method || 'card';
    if (!P_KIND[kind]) throw invalid({ kind: 'Неизвестный вид' });
    if (!P_METHOD[method]) throw invalid({ method: 'Неизвестный способ оплаты' });
    if (k.status === 'draft') throw invalid({ detail: 'Договор ещё черновик: сначала переведите его в «Действует»' });
    const amount = parseMoney(d, 'amount'), paid = contractMoney(k).paid;
    if (kind === 'payment' && cents(amount) > cents(k.total) - cents(paid)) throw invalid({ amount: `Больше остатка по договору (${(r2(k.total - paid)).toFixed(2)} ₽)` });
    if (kind === 'refund' && cents(amount) > cents(paid)) throw invalid({ amount: `Вернуть можно не больше оплаченного (${paid.toFixed(2)} ₽)` });
    if (kind === 'refund' && !String(d.comment || '').trim()) throw invalid({ comment: 'Укажите причину возврата' });
    const p = insert('payments', { contract: k.id, kind, amount, method, paid_at: parseDay(d, 'paid_at', todayStr()), external_id: ext,
      comment: field(d, 'comment', false), created_by: me.id, created_at: iso(now()) });
    crmEvent(k.client, `${kind === 'payment' ? 'Оплата' : 'Возврат'} ${rubTxt(amount)} по договору ${k.number}, ${P_METHOD[method].toLowerCase()}`, me);
    audit(me, 'payment.' + kind, 'Payment', p.id, { contract: k.id, amount: String(amount) });
    return [201, { duplicate: false, payment: paymentJson(p), contract: contractJson(k) }];
  });
  route('POST', 'crm/contracts/:id/enroll', (me, d, q, id) => {
    requireManager(me, 'clients');
    requireManager(me, 'enroll', true);
    const k = getContract(id), cl = get('clients', k.client);
    if (k.enrollment) throw invalid({ detail: 'По этому договору ученик уже зачислен' });
    if (k.status !== 'active') throw invalid({ detail: 'Зачислить можно только по действующему договору' });
    if (!cl.user) throw invalid({ detail: 'Сначала создайте клиенту учётную запись ученика' });
    const unpaid = k.total > 0 && contractMoney(k).paid <= 0;
    if (unpaid && !d.force) throw invalid({ detail: 'По договору нет оплаты. Зачисление без оплаты нужно подтвердить.', need_confirm: true });
    let teacher = null, group = null;
    if (d.teacher) { const t = get('users', d.teacher); if (!t || t.role !== 'teacher') throw notFound(); teacher = t.id; }
    if (d.group) { const g = get('groups', d.group); if (!g) throw notFound(); group = g.id; }
    checkCourseAssignment(get('courses',k.course),teacher,group);
    if (db.enrollments.some(e => e.student === cl.user && e.course === k.course)) throw invalid({ detail: 'Ученик уже зачислен на этот курс' });
    const days = parseInt(d.days || 0, 10) || 0, t = now(), course = get('courses', k.course);
    const e = insert('enrollments', { student: cl.user, course: k.course, teacher, group, status: 'active', access_from: iso(t),
      access_until: days ? iso(t.getTime() + days * DAY) : null, course_version: course.version, created_at: iso(t) });
    k.enrollment = e.id;
    advanceStatus(cl, 'studying');
    crmEvent(cl.id, `Зачислен на «${course.title}»` + (unpaid ? ' без оплаты, по решению сотрудника' : ''), me);
    audit(me, 'contract.enroll', 'Contract', k.id, { enrollment: e.id, forced: !!d.force });
    return [201, contractJson(k)];
  });

  function paymentsFiltered(q) {
    return db.payments.filter(p => (!q.get('from') || p.paid_at >= q.get('from')) && (!q.get('to') || p.paid_at <= q.get('to'))
      && (!q.get('kind') || p.kind === q.get('kind')) && (!q.get('method') || p.method === q.get('method')))
      .sort((a, b) => b.paid_at.localeCompare(a.paid_at) || b.id - a.id);
  }
  route('GET', 'crm/payments', (me, d, q) => {
    requireManager(me, 'finance');
    const rows = paymentsFiltered(q).slice(0, 500).map(p => paymentJson(p));
    const income = r2(rows.filter(r => r.kind === 'payment').reduce((s, r) => s + r.amount, 0));
    const refunds = r2(rows.filter(r => r.kind === 'refund').reduce((s, r) => s + r.amount, 0));
    return { rows, income, refunds, net: r2(income - refunds) };
  });
  route('GET', 'crm/summary', me => {
    requireManager(me, 'finance');
    const today = todayStr(), monthStart = today.slice(0, 8) + '01';
    const in30 = ymd(Date.now() + 30 * DAY);
    const month = db.payments.filter(p => p.paid_at >= monthStart && p.paid_at <= today);
    const income = r2(month.filter(p => p.kind === 'payment').reduce((s, p) => s + p.amount, 0));
    const refunds = r2(month.filter(p => p.kind === 'refund').reduce((s, p) => s + p.amount, 0));
    const debtors = [], byCourse = {};
    let expected = 0;
    for (const k of db.contracts) {
      const m = contractMoney(k, today), cl = get('clients', k.client), course = get('courses', k.course), org = k.organization ? get('organizations', k.organization) : null;
      if (k.status !== 'terminated') {
        const row = byCourse[k.course] = byCourse[k.course] || { course: course.title, contracts: 0, total: 0, paid: 0, debt: 0 };
        row.contracts++; row.total = r2(row.total + k.total); row.paid = r2(row.paid + m.paid); row.debt = r2(row.debt + m.debt);
      }
      if (m.debt > 0) debtors.push({ client: { id: cl.id, name: clName(cl), phone: cl.phone }, contract: { id: k.id, number: k.number, course: course.title },
        payer: org ? org.name : 'сам клиент', debt: m.debt, overdue_since: m.overdue_since });
      if (k.status === 'active') for (const s of m.schedule) if (!s.paid && s.due_date >= today && s.due_date <= in30) expected += s.amount;
    }
    debtors.sort((a, b) => (a.overdue_since || '').localeCompare(b.overdue_since || ''));
    return { month: { from: monthStart, income, refunds, net: r2(income - refunds) }, debt_total: r2(debtors.reduce((s, x) => s + x.debt, 0)), debtors,
      expected_30d: r2(expected), by_course: Object.values(byCourse).sort((a, b) => b.total - a.total),
      clients_by_status: Object.entries(CL_STATUS).map(([status, label]) => ({ status, label, count: where('clients', c => c.status === status).length })) };
  });
  route('GET', 'crm/export', (me, d, q) => {
    requireManager(me, q.get('kind') === 'payments' ? 'finance' : null);
    const kind = q.get('kind');
    let columns, rows;
    if (kind === 'clients') {
      if (me.role !== 'superadmin') throw denied('Клиентскую базу выгружает только суперадминистратор');
      columns = ['ФИО', 'Телефон', 'E-mail', 'Статус', 'Источник', 'Организация', 'Договоров', 'К оплате', 'Оплачено', 'Долг', 'Создан'];
      rows = db.clients.map(clientShort).map(r => [r.full_name, r.phone, r.email, r.status_label, r.source_label, r.organization ? r.organization.name : '',
        r.contracts, r.total, r.paid, r.debt, (r.created_at || '').slice(0, 10)]);
    } else if (kind === 'payments') {
      columns = ['Дата', 'Вид', 'Сумма', 'Способ', 'Клиент', 'Плательщик', 'Договор', 'Курс', 'Номер операции', 'Комментарий'];
      rows = paymentsFiltered(q).map(p => paymentJson(p)).map(r => [r.paid_at, r.kind_label, r.amount, r.method_label, r.client.name, r.payer,
        r.contract.number, r.contract.course, r.external_id || '', r.comment]);
    } else throw invalid({ kind: 'clients или payments' });
    audit(me, 'export.' + kind, '', '', { rows: rows.length });
    return { filename: `${kind}-${todayStr()}.csv`, columns, rows };
  });
  route('POST', 'crm/clients/:id/guardians', (me, d, q, id) => {
    requireManager(me);
    const child = getClient(id), parent = get('users', d.parent);
    if (!parent || parent.role !== 'parent') throw notFound();
    const links = new Set(child.guardians || []);
    if (d.action === 'link') {
      if (clientAgeGroup(child) !== 'child' || !parent.is_active) throw invalid({ detail: 'Выберите ребёнка и активного родителя' });
      links.add(parent.id);
    } else if (d.action === 'unlink') links.delete(parent.id);
    else throw invalid({ action: 'Неизвестное действие' });
    child.guardians = [...links];
    audit(me, 'guardian.' + d.action, 'Client', child.id, { parent: parent.id });
    return { ok: true };
  });
  const linkedChild = (c, me) => clientAgeGroup(c) === 'child' && (c.guardians || []).includes(me.id);
  route('GET', 'parent/children', me => {
    requireRoles(me, 'parent');
    return db.clients.filter(c => linkedChild(c, me)).map(c => ({ id: c.id, name: clName(c) }));
  });
  route('GET', 'parent/children/:id', (me, d, q, id) => {
    requireRoles(me, 'parent');
    const child = getClient(id);
    if (!linkedChild(child, me)) throw notFound();
    const overview = child.user ? studentOverview(get('users', child.user), Infinity) : { courses: [], upcoming: [], submissions: [] };
    const courses = overview.courses.map(e => ({ title: e.course.title, progress: e.progress }));
    const pending = new Set(overview.upcoming.map(a => a.assignment.id));
    const assignments = overview.upcoming.map(a => ({ title: a.assignment.title, description: a.assignment.description, course: a.course, due: a.due, status: a.status_label, score: null }));
    for (const s of overview.submissions) if (!pending.has(s.assignment.id)) {
      assignments.push({ title: s.assignment.title, description: s.assignment.description, course: s.course.title, due: null, status: s.status_label, score: s.score });
    }
    const contracts = clientContracts(child).filter(k => k.status !== 'draft').map(k => {
      const { paid, remaining, debt, schedule } = familyTerms(contractMoney(k),k.financing);
      return { financing:k.financing, number: k.number, course: get('courses', k.course).title, total: k.total, paid, remaining, debt, schedule,
        payments: paymentsOf(k.id).map(p => ({ date: p.paid_at, amount: p.amount, kind: P_KIND[p.kind] })) };
    });
    const quiz_results = db.quizAttempts.filter(a => a.student === child.user && (!a.paper || assessmentResult(a).state !== 'active')).slice().reverse().map(a => {
      const quiz = get('quizzes', a.quiz);
      return { ...attemptResult(a, quiz), title: quiz.title, course: get('courses', quiz.course).title };
    });
    return { courses, assignments, contracts, quiz_results };
  });
  function familyTerms(data,financing) {
    if(['credit','split'].includes(financing)){
      Object.assign(data,{debt:0,overdue_since:null,next_payment:null,schedule:[],financing});
      if(data.remaining>0)data.payment_status_label='Ожидается перевод партнёра';
    }
    return data;
  }
  route('GET', 'student/payments', me => {
    requireRoles(me, 'student');
    const cl = db.clients.find(c => c.user === me.id);
    if (!cl) return { contracts: [] };
    return { contracts: clientContracts(cl).filter(k => k.status !== 'draft').map(k => {
      const data = familyTerms(contractJson(k),k.financing);
      delete data.comment;
      data.payments.forEach(p => { delete p.created_by; delete p.external_id; });
      return data;
    }) };
  });

  if (!db.familyDemoAdded) {
    if (!db.users.some(u => ['parent', 'family.demo.child'].includes(u.username))) {
      const account = (role, username, first_name, last_name) => insert('users', {
        role, username, first_name, last_name, password: DEMO_PASSWORD, middle_name: '', email: '',
        phone: '', is_active: true, last_login: null
      });
      const parent = account('parent', 'parent', 'Мария', 'Орлова');
      const pupil = account('student', 'family.demo.child', 'Софья', 'Орлова');
      const child = insert('clients', { first_name: pupil.first_name, last_name: pupil.last_name, middle_name: '',
        user: pupil.id, guardians: [parent.id], age_group_hint: 'child', birth_date: null, phone: '', email: 'family.demo@example.org',
        source: 'site', status: 'studying', education: '', workplace: '', notes: '', snils: '', consent_ads: false,
        created_at: iso(now()), updated_at: iso(now()) });
      const course = insert('courses', { title: 'Основы рисунка', direction: 'Творчество', description: '',
        price: 6000, access_mode: 'all', status: 'published', version: 1, published_at: iso(now()), created_at: iso(now()) });
      const mod = insert('modules', { course: course.id, title: 'Форма и свет', order: 1 });
      const lesson = title => insert('lessons', { module: mod.id, title, order: db.lessons.length + 1, body: title,
        video_url: '', video_duration: 0, is_archived: false, opens_at: null });
      const intro = lesson('Геометрические формы'), practice = lesson('Свет и тень');
      insert('progress', { student: pupil.id, lesson: intro.id, completed_at: iso(now()), position: 0, watched_seconds: 0, watched_ranges: [] });
      insert('assignments', { lesson: practice.id, title: 'Нарисовать тень от куба', description: 'Приложите фотографию рисунка.',
        due_days: 7, max_score: 5, is_archived: false });
      const enr = insert('enrollments', { student: pupil.id, course: course.id, status: 'active', access_from: iso(now()),
        access_until: null, group: null, teacher: null, course_version: 1, created_at: iso(now()) });
      const k = insert('contracts', { client: child.id, course: course.id, enrollment: enr.id, total: 6000, price: 6000,
        discount: 0, signed_at: todayStr(), number: 'ДЕМО-СЕМЬЯ', status: 'active', payer: 'client', created_at: iso(now()) });
      for (const months of [0, 1]) insert('schedule', { contract: k.id, due_date: addMonths(todayStr(), months), amount: 3000 });
      insert('payments', { contract: k.id, amount: 3000, paid_at: todayStr(), kind: 'payment', method: 'invoice', created_at: iso(now()) });
    }
    db.familyDemoAdded = true;
    save();
  }

  if (!db.quizzes) {
    db.quizzes = [];
    db.quizAttempts = [];
    const contract = db.contracts.find(k => k.number === 'ДЕМО-СЕМЬЯ');
    const enrollment = contract && get('enrollments', contract.enrollment);
    const teacher = db.users.find(u => u.username === 'viktor' && u.role === 'teacher');
    if (enrollment && teacher && !effectiveTeacher(enrollment)) enrollment.teacher = teacher.id;
    save();
  }

  function quizInfo(quiz) {
    return { id: quiz.id, title: quiz.title, course: get('courses', quiz.course).title,
      pass_percent: quiz.pass_percent, max_attempts: quiz.max_attempts, question_count: quiz.settings?.draw || quiz.questions.length, settings: quiz.settings || {}, module: quiz.module ? get("modules", quiz.module).title : null };
  }
  function attemptResult(a, quiz) {
    if (a.paper) return assessmentResult(a);
    return { number: a.number, correct_count: a.correct_count, passed: a.passed,
      total: quiz.questions.length, submitted_at: a.submitted_at };
  }
  function quizInt(value, min, max, message) {
    if (!Number.isInteger(value) || value < min || value > max) throw invalid({ detail: message });
    return value;
  }
  function quizText(value, limit) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > limit)
      throw invalid({ detail: 'Проверьте длину текста вопроса, названия и вариантов.' });
    return value.trim();
  }
  const quizCourses = me => db.courses.filter(c => c.status === 'published' && teacherEnrollments(me).some(e => e.course === c.id));
  const quizAvailable = (me, quiz) => {
    const enrollment = studentEnrollment(me, get('courses', quiz.course));
    return enrollment && effectiveTeacher(enrollment) === quiz.author;
  };
  const ownAttempts = (me, quiz) => db.quizAttempts.filter(a => a.student === me.id && a.quiz === quiz.id);
  route('GET', 'teacher/quizzes', me => {
    requireRoles(me, 'teacher');
    return { courses: quizCourses(me).map(c => ({ id: c.id, title: c.title })),
      modules: db.modules.filter(m => quizCourses(me).some(c=>c.id===m.course)).map(m=>({id:m.id, title:m.title, course_id:m.course})),
      bank: [...(db.questionBank || []).filter(b=>b.author===me.id).map(b=>({source:'Мой банк',question:b.question})), ...db.quizzes.filter(q=>q.author===me.id).flatMap(q=>q.questions.map(v=>({source:q.title,
        question:q.settings ? v : {...v, kind:'single', points:1, correct:v.choices[v.correct]}})))],
      quizzes: db.quizzes.filter(q => q.author === me.id).slice().reverse().map(quizInfo) };
  });
  route('GET', 'teacher/quizzes/:id/results', (me, d, query, id) => {
    requireRoles(me, 'teacher');
    const quiz = get('quizzes', id);
    if (!quiz || quiz.author !== me.id) throw notFound();
    const course = get('courses', quiz.course);
    const scores = new Map();
    for (const a of db.quizAttempts) {
      if (a.quiz !== quiz.id) continue;
      const stats = scores.get(a.student) || { used: 0, best: 0, passed: false };
      stats.used++;
      if (quiz.settings) {
        const r = assessmentResult(a);
        if (!stats.possible) stats.best = null;
        if (r.state === 'graded' && (!stats.possible || r.earned / r.possible > stats.best / stats.possible)) {
          stats.best = r.earned; stats.possible = r.possible;
        }
        stats.state = r.state;
      } else stats.best = Math.max(stats.best, a.correct_count);
      stats.passed ||= a.passed;
      scores.set(a.student, stats);
    }
    const students = teacherEnrollments(me)
      .filter(e => e.course === course.id && (scores.has(e.student) || (course.status === 'published' && isOpen(e))))
      .map(e => ({ enrollment: e.id, name: fullName(get('users', e.student)), ...(scores.get(e.student) || { used: 0, best: null, passed: false }) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    return { quiz: quizInfo(quiz), students };
  });
  route('GET', 'teacher/quizzes/:id/history', (me, d, query, id) => {
    requireRoles(me, 'teacher');
    const quiz = get('quizzes', id);
    if (!quiz || quiz.author !== me.id) throw notFound();
    const enrollment = teacherEnrollments(me).find(e => e.id === Number(query.get('enrollment')) && e.course === quiz.course);
    if (!enrollment) throw notFound();
    const attempts = db.quizAttempts.filter(a => a.quiz === quiz.id && a.student === enrollment.student)
      .sort((a, b) => b.number - a.number)
      .map(a => ({ ...attemptResult(a, quiz), answers: a.answers }));
    if (quiz.settings) return {attempts: ownAttempts(get('users',enrollment.student),quiz).slice().reverse().map(assessmentDetail)};
    return { questions: quiz.questions, attempts };
  });
  route('POST', 'teacher/quizzes', (me, d) => {
    requireRoles(me, 'teacher');
    if (!quizCourses(me).some(c => c.id === d.course)) throw notFound();
    if (!Array.isArray(d.questions) || !d.questions.length || d.questions.length > 50)
      throw invalid({ detail: 'Добавьте от 1 до 50 вопросов.' });
    const questions = d.settings ? d.questions.map(assessmentQuestion) : d.questions.map(q => {
      if (!q || !Array.isArray(q.choices) || q.choices.length < 2 || q.choices.length > 8)
        throw invalid({ detail: 'Укажите от 2 до 8 вариантов ответа.' });
      return { text: quizText(q.text, 1000), choices: q.choices.map(v => quizText(v, 500)),
        correct: quizInt(q.correct, 0, q.choices.length-1, 'Отметьте правильный ответ.') };
    });
    const settings = d.settings ? assessmentSettings(d.settings, questions.length) : null;
    if (d.module != null && (!settings || get('modules',d.module)?.course !== d.course)) throw notFound();
    const quiz = insert('quizzes', { settings, module:d.module || null, course: d.course, author: me.id, title: quizText(d.title, 200), questions,
      pass_percent: quizInt(d.pass_percent, 1, 100, 'Проходной балл — от 1 до 100%.'),
      max_attempts: quizInt(d.max_attempts, 1, 100, 'Число попыток — от 1 до 100.') });
    return [201, quizInfo(quiz)];
  });
  route('GET', 'student/quizzes', me => {
    requireRoles(me, 'student');
    return db.quizzes.filter(q => quizAvailable(me, q)).slice().reverse().map(q => q.settings ? studentAssessment(me,q) : ({
      ...quizInfo(q), questions: q.questions.map(v => ({ text: v.text, choices: v.choices })),
      attempts: ownAttempts(me, q).map(a => attemptResult(a, q))
    }));
  });
  route('POST', 'student/quizzes/:id/attempts', (me, d, query, id) => {
    requireRoles(me, 'student');
    const quiz = get('quizzes', id);
    if (!quiz || !quizAvailable(me, quiz)) throw notFound();
    if (quiz.settings) return finishAssessment(me,quiz,d);
    if (!Array.isArray(d.answers) || d.answers.length !== quiz.questions.length) throw invalid({ detail: 'Ответьте на все вопросы.' });
    d.answers.forEach((a,i) => quizInt(a, 0, quiz.questions[i].choices.length-1, 'Выберите один из предложенных ответов.'));
    const number = quizInt(d.number, 1, quiz.max_attempts, 'Лимит попыток исчерпан или номер неверен.');
    const attempts = ownAttempts(me, quiz);
    const previous = attempts.find(a => a.number === number);
    if (previous) {
      if (JSON.stringify(previous.answers) === JSON.stringify(d.answers)) return attemptResult(previous, quiz);
      throw httpError(409, { detail: 'Эта попытка уже отправлена. Обновите список тестов.' });
    }
    if (attempts.some(a => a.passed) || number !== attempts.length + 1)
      throw invalid({ detail: 'Тест уже сдан или номер попытки устарел.' });
    const score = d.answers.filter((a,i) => a === quiz.questions[i].correct).length;
    const a = insert('quizAttempts', { student: me.id, quiz: quiz.id, number, answers: d.answers,
      correct_count: score, passed: score * 100 >= quiz.pass_percent * d.answers.length, submitted_at: iso(now()) });
    return [201, attemptResult(a, quiz)];
  });

  function laterModule(left,right) {
    const a = get('modules',left), b = get('modules',right);
    return a.order > b.order || (a.order === b.order && a.id > b.id);
  }
  function firstGate(student,course) {
    const e = db.enrollments.find(e=>e.student===student && e.course===course.id);
    if (!e) return null;
    return (db.quizzes || []).filter(q=>q.module && q.course===course.id && q.author===effectiveTeacher(e) &&
      !db.quizAttempts.some(a=>a.quiz===q.id && a.student===student && a.passed))
      .sort((a,b)=>get('modules',a.module).order-get('modules',b.module).order || a.module-b.module || a.id-b.id)[0];
  }
  function assessmentLock(me,quiz) {
    if (!quiz.module) return '';
    const course = get('courses',quiz.course), gate = firstGate(me.id,course);
    if (gate && laterModule(quiz.module,gate.module)) return 'Сначала сдайте тест «'+gate.title+'».';
    return lessonStates(me.id,course).some(s=>s.lesson.module===quiz.module && !s.done) ?
      'Сначала завершите уроки модуля «'+get('modules',quiz.module).title+'».' : '';
  }
  function assessmentFail(detail) {throw invalid({detail});}
  function choicesList(v) {
    if (!Array.isArray(v) || v.length<2 || v.length>16) assessmentFail('Укажите от 2 до 16 вариантов.');
    const strings = v.map(s=>quizText(s,500));
    if (new Set(strings).size!==strings.length) assessmentFail('Варианты должны различаться.');
    return strings;
  }
  function decimalValue(v) {
    const text = quizText(v,80).replace(',','.').toLowerCase();
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/.test(text)) assessmentFail('Введите конечное число.');
    const [base, exponent='0'] = text.split('e');
    const [whole,fraction=''] = base.replace(/^[+-]/,'').split('.');
    const digits = (whole+fraction).replace(/^0+/,'');
    if (!digits) return '0';
    const reduced = digits.replace(/0+$/,'');
    return (text.startsWith('-')?'-':'')+reduced+'e'+String(BigInt(exponent)+BigInt(digits.length-reduced.length-fraction.length));
  }
  function assessedAnswer(q,v) {
    if (q.kind==='number') {decimalValue(v); return v.trim();}
    if (q.kind==='text') return quizText(v,5000);
    if (['single','boolean','image'].includes(q.kind)) {
      if (!q.choices.includes(v)) assessmentFail('Выберите ответ из списка.');
      return v;
    }
    if (!Array.isArray(v) || !v.length || v.some(s=>!q.choices.includes(s)) || new Set(v).size!==v.length ||
        (q.kind!=='multiple' && v.length!==q.choices.length)) assessmentFail('Проверьте выбранные варианты и их порядок.');
    return q.kind==='multiple' ? [...v].sort() : v;
  }
  function assessmentQuestion(item) {
    const kind=item?.kind;
    if (!['single','multiple','boolean','match','order','number','text','image'].includes(kind)) assessmentFail('Выберите тип вопроса.');
    const q={kind,text:quizText(item.text,1000),points:quizInt(item.points,1,100,'Проверьте баллы за вопрос.')};
    if (kind==='text') return q;
    if (kind!=='number') q.choices=kind==='boolean'?['Верно','Неверно']:choicesList(item.choices);
    if (kind==='image') {
      q.image=quizText(item.image,2000);
      let url; try {url=new URL(q.image);} catch {assessmentFail('Укажите HTTPS-ссылку на изображение.');}
      if (url.protocol!=='https:') assessmentFail('Укажите HTTPS-ссылку на изображение.');
    }
    if (kind==='match') {
      q.prompts=choicesList(item.prompts);
      if (q.prompts.length!==q.choices.length) assessmentFail('Для каждой строки нужна пара.');
    }
    q.correct=assessedAnswer(q,item.correct);
    return q;
  }
  function assessmentSettings(s,count) {
    if (!['never','after_attempt','after_finish'].includes(s.feedback)) assessmentFail('Выберите правило показа ответов.');
    return {minutes:quizInt(s.minutes,0,240,'Время — до 240 минут.'),
      draw:quizInt(s.draw,1,count,'Число вопросов в попытке должно укладываться в размер набора.'),
      shuffle_questions:!!s.shuffle_questions,shuffle_answers:!!s.shuffle_answers,feedback:s.feedback};
  }
  function shuffle(items) {
    const result=items.slice();
    for(let i=result.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[result[i],result[j]]=[result[j],result[i]];}
    return result;
  }
  function drawQuestions(q) {
    const ids=shuffle(q.questions.map((v,i)=>i)).slice(0,q.settings.draw);
    if(!q.settings.shuffle_questions) ids.sort((a,b)=>a-b);
    return ids.map(i=>{
      const item={...q.questions[i]};
      if(item.choices && (q.settings.shuffle_answers || ['order','match'].includes(item.kind))) item.choices=shuffle(item.choices);
      return item;
    });
  }
  function assessmentResult(a) {
    const state=a.state==='active' && a.deadline && new Date(a.deadline)<=now()?'expired':a.state;
    const earned=a.marks.reduce((sum,v)=>sum+(v || 0),0), possible=a.paper.reduce((sum,q)=>sum+q.points,0);
    return {id:a.id,number:a.number,correct_count:a.correct_count,total:a.paper.length,passed:a.passed,
      earned,possible,percent:Math.floor(earned*100/possible),submitted_at:a.submitted_at,state};
  }
  function assessmentDetail(a) {return {...assessmentResult(a),paper:a.paper,answers:a.answers,marks:a.marks};}
  function studentAssessment(me,q) {
    const rows=ownAttempts(me,q), last=rows.at(-1);
    const finished=last && (last.passed || (rows.length>=q.max_attempts && ['expired','graded'].includes(assessmentResult(last).state)));
    return {...quizInfo(q),locked:assessmentLock(me,q),attempts:rows.map(a=>{
      const r=assessmentResult(a);
      if (r.state==='graded' && (q.settings.feedback==='after_attempt' || (finished && q.settings.feedback==='after_finish'))) r.feedback=assessmentDetail(a);
      return r;
    })};
  }
  route('POST','student/quizzes/:id/start',(me,d,query,id)=>{
    requireRoles(me,'student');
    const q=get('quizzes',id);
    if(!q?.settings || !quizAvailable(me,q)) throw notFound();
    const reason=assessmentLock(me,q); if(reason) assessmentFail(reason);
    const number=quizInt(d.number,1,q.max_attempts,'Лимит попыток исчерпан.');
    const rows=ownAttempts(me,q);
    let a=rows.at(-1);
    if(!(a && a.number===number && assessmentResult(a).state==='active')) {
      if(number!==rows.length+1 || (a && (a.passed || ['pending','active'].includes(assessmentResult(a).state)))) assessmentFail('Попытка недоступна.');
      a=insert('quizAttempts',{quiz:q.id,student:me.id,number,paper:drawQuestions(q),answers:[],marks:[],state:'active',
        submitted_at:iso(now()),correct_count:0,passed:false,deadline:q.settings.minutes?new Date(Date.now()+q.settings.minutes*60000).toISOString():null});
    }
    return {number:a.number,deadline:a.deadline,questions:a.paper.map(({correct,...item})=>item)};
  });
  function setGrades(q,a,marks) {
    a.marks=marks; a.state=marks.includes(null)?'pending':'graded';
    a.correct_count=marks.filter((m,i)=>m===a.paper[i].points).length;
    const r=assessmentResult(a);
    a.passed=a.state==='graded' && r.earned*100>=q.pass_percent*r.possible;
  }
  function finishAssessment(me,q,d) {
    const a=ownAttempts(me,q).find(a=>a.number===d.number);
    if(!a) throw notFound();
    if(!Array.isArray(d.answers) || d.answers.length!==a.paper.length) assessmentFail('Ответьте на все вопросы.');
    const answers=a.paper.map((v,i)=>assessedAnswer(v,d.answers[i]));
    if(['pending','graded'].includes(a.state) && JSON.stringify(a.answers)===JSON.stringify(answers)) return assessmentResult(a);
    if(assessmentResult(a).state!=='active') assessmentFail('Попытка завершена или время истекло.');
    const marks=a.paper.map((v,i)=>{
      if(v.kind==='text') return null;
      const ok=v.kind==='number'?decimalValue(answers[i])===decimalValue(v.correct):JSON.stringify(answers[i])===JSON.stringify(v.correct);
      return ok?v.points:0;
    });
    a.answers=answers; a.submitted_at=iso(now()); setGrades(q,a,marks);
    return assessmentResult(a);
  }
  route('POST','teacher/question-bank',(me,d)=>{
    requireRoles(me,'teacher');
    const question=assessmentQuestion(d);
    db.questionBank ||= [];
    if (!db.questionBank.some(b=>b.author===me.id && JSON.stringify(b.question)===JSON.stringify(question)))
      insert('questionBank',{author:me.id,question});
    return {source:'Мой банк',question};
  });
  route('POST','teacher/attempts/:id/review',(me,d,query,id)=>{
    requireRoles(me,'teacher');
    const a=get('quizAttempts',id), q=a && get('quizzes',a.quiz);
    if(!a || q.author!==me.id || !teacherEnrollments(me).some(e=>e.course===q.course && e.student===a.student)) throw notFound();
    if(a.state!=='pending' || !Array.isArray(d.scores) || d.scores.length!==a.paper.filter(v=>v.kind==='text').length)
      assessmentFail('Укажите баллы для всех открытых ответов ожидающей попытки.');
    let i=0;
    const marks=a.paper.map((v,j)=>v.kind==='text'?quizInt(d.scores[i++],0,v.points,'Оценка за пределами диапазона.'):a.marks[j]);
    setGrades(q,a,marks); return assessmentResult(a);
  });

  const financingNames = {full:'Полная оплата', credit:'Банковский кредит', split:'Сплит', internal:'Внутренняя рассрочка'};
  const legacyMethods = ['full','internal'];
  const planDefaults = {audience:'all', delivery:'online', hours:0, weeks:0, starts:null, ends:null, timetable:'',
    methods:legacyMethods, installments:3, teachers:[], groups:[], practices:[]};
  function planJson(c) {
    return {...planDefaults, ...c.plan, id:c.id, title:c.title, price:c.price || 0, direction:c.direction,
      description:c.description, access_mode:c.access_mode};
  }
  const bad = detail => invalid({detail});
  function whole(value, min, max) {
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) throw bad('Проверьте числовые значения.');
    return n;
  }
  function line(value, max, required = false) {
    const s = String(value ?? '').trim();
    if (s.length > max || (required && !s)) throw bad('Проверьте заполнение и длину полей.');
    return s;
  }
  function courseAssignments(course) {
    const groups=(course.plan?.groups || []).map(row=>row.group);
    const teachers=new Set(course.plan?.teachers || []);
    for(const id of groups){const t=get('groups',id)?.teacher;if(t)teachers.add(t);}
    return {group_ids:groups,teacher_ids:[...teachers]};
  }
  function checkCourseAssignment(course,teacher,group) {
    const {teacher_ids,group_ids}=courseAssignments(course);
    if(teacher && teacher_ids.length && !teacher_ids.includes(teacher))throw bad('Этот преподаватель не назначен на курс.');
    if(group && group_ids.length && !group_ids.includes(group))throw bad('Эта группа не назначена на курс.');
  }
  function saveCoursePlan(me, d, id) {
    requireManager(me,'courses',true);
    let c = id ? get('courses',id) : null;
    if (id && !c) throw notFound();
    if (!['all','adult','child'].includes(d.audience) || !['online','onsite','mixed'].includes(d.delivery) ||
        !Object.hasOwn(ACCESS,d.access_mode) || !Array.isArray(d.methods) || !d.methods.length ||
        d.methods.some(k=>!Object.hasOwn(financingNames,k))) throw bad('Проверьте аудиторию, формат и варианты оплаты.');
    const starts = d.starts ? parseDay(d,'starts') : null, ends = d.ends ? parseDay(d,'ends') : null;
    if (starts && ends && ends < starts) throw bad('Окончание курса должно быть не раньше начала.');
    const title=line(d.title,200,true), price=parsePrice(d), direction=line(d.direction,150), description=line(d.description,10000);
    if (!Number.isFinite(price) || price > 9999999999.99) throw bad('Проверьте стоимость.');
    const teachers=[...new Set(d.teachers.map(Number))];
    if (teachers.some(i=>{const u=get('users',i);return u?.role!=='teacher' || (!u.is_active && !c?.plan?.teachers.includes(i));})) throw bad('Выберите действующего преподавателя.');
    const groups = [], practices=[];
    for (const row of d.groups) {
      let g = get('groups',row.group);
      if (!row.group) {
        requireManager(me,'groups',true);
        const name=line(row.name,100,true);
        if (db.groups.some(v=>v.name.toLowerCase()===name.toLowerCase())) throw bad('Группа уже есть. Выберите её из списка.');
        if (row.teacher && !db.users.some(u=>u.id===row.teacher && u.role==='teacher' && u.is_active)) throw bad('Преподаватель недоступен.');
        g=insert('groups',{name,teacher:row.teacher || null,archived:false});
      }
      if (!g || (g.archived && !c?.plan?.groups.some(row=>row.group===g.id)) || groups.some(row=>row.group===g.id)) throw bad('Проверьте список групп.');
      groups.push({group:g.id,timetable:line(row.timetable,240)});
    }
    for (const row of d.practices) {
      let org=get('organizations',row.company);
      if (!row.company) {
        requireManager(me,'clients',true);
        const name=line(row.name,255,true);
        org=db.organizations.find(o=>o.name.toLowerCase()===name.toLowerCase()) || insert('organizations',{name,inn:'',kpp:'',phone:'',email:'',contact_name:''});
      }
      if (!org) throw bad('Выберите компанию.');
      practices.push({title:line(row.title,200,true),company:org.id,confirmed:row.confirmed===true,hours:whole(row.hours,0,100000),details:line(row.details,500)});
    }
    const plan={audience:d.audience,delivery:d.delivery,starts,ends,hours:whole(d.hours,0,100000),weeks:whole(d.weeks,0,1000),
      timetable:line(d.timetable,240),methods:[...new Set(d.methods)],installments:whole(d.installments,2,12),teachers,groups,practices};
    if (!c) c=insert('courses',{status:'draft',version:0,published_at:null,created_at:iso(now())});
    Object.assign(c,{title,direction,description,price,access_mode:d.access_mode,plan});
    audit(me,'course.plan','Course',c.id);
    return planJson(c);
  }
  route('GET','crm/course-options',me=>{
    requireManager(me,'courses');
    return {teachers:db.users.filter(u=>u.role==='teacher').map(u=>({id:u.id,name:fullName(u),active:u.is_active})),
      groups:db.groups.map(({id,name,teacher,archived})=>({id,name,teacher,archived})),
      companies:db.organizations.map(({id,name})=>({id,name}))};
  });
  route('GET','crm/course-plans/:id',(me,d,q,id)=>{requireManager(me,'courses');const c=get('courses',id);if(!c)throw notFound();return planJson(c);});
  route('PUT','crm/course-plans/:id',(me,d,q,id)=>saveCoursePlan(me,d,id));
  route('POST','crm/course-plans',(me,d)=>[201,saveCoursePlan(me,d)]);
  route('PATCH','crm/events/:id/pin',(me,d,q,id)=>{
    requireManager(me,'clients',true);const e=get('events',id);if(!e)throw notFound();
    if(e.kind==='system' || typeof d.pinned!=='boolean')throw bad('Закрепить можно комментарий сотрудника.');
    e.pinned=d.pinned;return {pinned:e.pinned};
  });

  const workStaff = u => u && u.is_active && ['employee','teacher','admin','superadmin'].includes(u.role);
  const chatUser = u => u && u.is_active && (workStaff(u) || ['student','parent'].includes(u.role));
  const isClientRole = u => ['student','parent'].includes(u?.role);
  const workPerson = u => ({id:u.id,name:fullName(u),username:u.username,avatar:u.avatar || '',role:u.job_title || ROLE[u.role],active:!!u.is_active,client:isClientRole(u)});
  // как contacts() на сервере: ученик и родитель видят только своих преподавателей и администрацию
  function chatContacts(me) {
    const teachersOf = ids => where('enrollments', e => ids.includes(e.student)).map(effectiveTeacher).filter(Boolean);
    const admins = u => ['admin','superadmin'].includes(u.role);
    let ok;
    if (me.role === 'student') { const t = teachersOf([me.id]); ok = u => admins(u) || t.includes(u.id); }
    else if (me.role === 'parent') {
      const kids = (db.clients || []).filter(c => (c.guardians || []).includes(me.id) && c.user).map(c => c.user);
      const t = teachersOf(kids); ok = u => admins(u) || t.includes(u.id);
    } else if (isManager(me)) ok = u => workStaff(u) || isClientRole(u);
    else if (me.role === 'teacher') {
      const studs = where('enrollments', e => effectiveTeacher(e) === me.id).map(e => e.student);
      const parents = (db.clients || []).filter(c => studs.includes(c.user)).flatMap(c => c.guardians || []);
      ok = u => workStaff(u) || studs.includes(u.id) || parents.includes(u.id);
    } else ok = workStaff;
    return db.users.filter(u => u.is_active && u.id !== me.id && ok(u));
  }
  const canShare = u => isManager(u) || (u.role==='employee' && Boolean(effectiveGrants(u).clients));
  function needStaff(me) {
    if(!chatUser(me))throw denied();
    db.chats ||= [];db.chatMessages ||= [];
  }
  function roomMember(me,id) {
    needStaff(me);const room=get('chats',id);
    if(!room?.members.includes(me.id))throw notFound();
    return room;
  }
  function selectedPeople(ids,me) {
    if(!Array.isArray(ids))throw bad('Выберите сотрудников.');
    const users=[...new Set(ids.map(Number))].filter(id=>id!==me.id);
    const allowed=new Set(chatContacts(me).map(u=>u.id));
    if(!users.length || users.length>200 || users.some(id=>!allowed.has(id)))throw bad('Выберите собеседников из своего списка контактов.');
    return users;
  }
  function visibleMessage(msg,me) {
    const cl=msg.client && get('clients',msg.client);
    return {id:msg.id,sender:msg.sender,name:fullName(get('users',msg.sender)),mine:me.id===msg.sender,text:msg.text,deleted:msg.deleted,at:msg.at,
      formatted:!!msg.formatted,task:msg.deleted?null:msg.task || null,
      client:!cl?null:canShare(me)?{id:cl.id,name:clName(cl)}:{restricted:true},
      files:(msg.files || []).map(({id,name,size,kind})=>({id,name,size,kind})),
      reactions:Object.entries(msg.reactions).filter(([,ids])=>ids.length).map(([emoji,ids])=>({emoji,count:ids.length,mine:ids.includes(me.id)}))};
  }
  const chatExt = 'weba oga m4a jpg jpeg png webp heic gif mp4 mov webm m4v pdf doc docx odt rtf txt xls xlsx ods csv ppt pptx odp'.split(' ');
  const previewTypes={weba:'audio/webm',oga:'audio/ogg',m4a:'audio/mp4',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',
    mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',webm:'video/webm'};
  const mediaDatabase='tochka-work-files:'+DB_KEY;
  let mediaConnection;
  async function mediaStore(mode,run){
    if(!mediaConnection)mediaConnection=new Promise((ok,fail)=>{
      const req=indexedDB.open(mediaDatabase,1);
      req.onupgradeneeded=()=>req.result.createObjectStore('blobs');
      req.onsuccess=()=>{req.result.onversionchange=()=>{req.result.close();mediaConnection=null;};ok(req.result);};
      req.onerror=()=>fail(req.error);
    }).catch(err=>{mediaConnection=null;throw err;});
    const connection=await mediaConnection;
    return new Promise((ok,fail)=>{
      const tx=connection.transaction('blobs',mode),res=run(tx.objectStore('blobs'));
      tx.oncomplete=()=>ok(res?.result);tx.onabort=()=>fail(tx.error);tx.onerror=()=>fail(tx.error);
    });
  }
  async function storeMedia(changes,entries){
    try{await mediaStore('readwrite',store=>{for(const [key,blob] of entries)store.put(blob,key);});}
    catch{throw bad('Браузер не смог сохранить файл. Проверьте свободное место.');}
    changes.rollback.push(...entries.map(([key])=>key));
  }
  async function discardMedia(keys){
    if(keys.length)await mediaStore('readwrite',store=>{for(const key of keys)store.delete(key);});
  }
  function demoProfile(u){return {...workPerson(u),email:u.email || '',phone:u.phone || ''};}
  route('GET','chat/profile',me=>{needStaff(me);return demoProfile(me);});
  route('POST','chat/profile',async(me,d,q,id,form,changes)=>{
    needStaff(me);const file=form?.get('photo');
    if(!(file instanceof Blob) || file.size>10*1024**2 || !['image/jpeg','image/webp','image/png'].includes(file.type))throw bad('Выберите фото JPG, PNG или WebP до 10 МБ.');
    const old=me.avatar, token=messageToken();
    await storeMedia(changes,[['avatar/'+token,file]]);
    me.avatar=token;if(old)changes.commit.push('avatar/'+old);
    return demoProfile(me);
  });
  function messageToken(){return [...crypto.getRandomValues(new Uint8Array(16))].map(v=>v.toString(16).padStart(2,'0')).join('');}
  route('DELETE','chat/profile',(me,d,q,id,form,changes)=>{
    needStaff(me);if(me.avatar)changes.commit.push('avatar/'+me.avatar);me.avatar='';return demoProfile(me);
  });
  async function readMedia(key){const blob=await mediaStore('readonly',s=>s.get(key));if(!blob)throw notFound();return blob;}
  route('GET','chat/avatars/:id',(me,d,q,id)=>{needStaff(me);const u=get('users',id);
    const seen=u && (u.id===me.id || chatContacts(me).some(x=>x.id===u.id) || db.chats.some(r=>r.members.includes(me.id)&&r.members.includes(u.id)));
    if(!seen||!u.avatar)throw notFound();return readMedia('avatar/'+u.avatar);});
  route('GET','chat/files/:id',(me,d,q,id)=>{
    needStaff(me);const msg=db.chatMessages.find(m=>!m.deleted && m.files?.some(f=>f.id===+id));if(!msg)throw notFound();
    roomMember(me,msg.chat);return readMedia(msg.files.find(f=>f.id===+id).storageKey);
  });
  function tagsUser(message,username){
    const text=message.formatted?message.text.replace(/(\*\*|__|~~|`)([\s\S]+?)\1/g,(_,mark,body)=>mark==='`'?' ':' '+body+' '):message.text;
    return (text.match(/(?:^|\s)[@+][\p{L}\p{N}_.@+-]+/gu)||[])
    .some(t=>t.trim().slice(1).replace(/\.$/,'').toLowerCase()===username.toLowerCase());
  }
  // ---------- контроль обучения и уведомления (notify/*.py) ----------
  scopes.push('control', 'notify');
  const CONTROL_KINDS = {not_started:'Не приступил к обучению', inactive:'Давно не заходил', behind:'Отстаёт от графика',
    failed_quiz:'Не сдал тест', overdue:'Просрочил задание', unreviewed:'Работа ждёт проверки', ending:'Скоро конец доступа', attestation:'Не завершил аттестацию'};
  const CONTROL_DEFAULTS = {not_started_days:3, inactive_days:7, behind_percent:20, unreviewed_days:3, ending_days:7, payment_days:3, repeat_days:3,
    remind_students:true, remind_parents:true, remind_teachers:true};
  const NOTIFY_CHANNELS = {site:'В кабинете', email:'Почта', sms:'SMS'};
  const NOTIFY_EVENTS = {
    registration:['Регистрация','Новому пользователю','Добро пожаловать в «Точку Роста»','Здравствуйте, {name}! Для вас создан личный кабинет. Логин: {username}. Вход: {site}',['site','email'],true],
    course_open:['Открытие курса','Ученику и родителям','Открыт курс «{course}»','{name}, вам открыт доступ к курсу «{course}»{until}. Преподаватель: {teacher}. Начните с первого урока в кабинете.',['site','email'],true],
    new_assignment:['Новое задание','Ученикам курса','Новое задание: {assignment}','В курсе «{course}» появилось задание «{assignment}» к уроку «{lesson}».',['site'],true],
    review:['Проверка работы','Ученику и родителям','Работа «{assignment}» проверена','Преподаватель проверил работу «{assignment}»: {decision}.{score}{comment}',['site','email'],true],
    payment:['Оплата','Ученику и родителям','Оплата получена','Учебный центр получил оплату {amount} по договору № {contract} («{course}»). Спасибо!',['site','email'],true],
    payment_due:['Очередной платёж','Ученику и родителям','Скоро платёж по договору № {contract}','Напоминаем: до {date} нужно оплатить {amount} по договору № {contract} («{course}»).',['site','email','sms'],true],
    lagging:['Отставание','Ученику и родителям','Нужно вернуться к обучению','{name}, по курсу «{course}»: {details}. Откройте кабинет и продолжите обучение — преподаватель поможет, если что-то непонятно.',['site','email'],true],
    ending:['Окончание обучения','Ученику','Доступ к курсу «{course}» скоро закончится','Доступ к курсу «{course}» открыт до {date}. Пройдено {percent}%. Успейте завершить обучение.',['site','email'],true],
    teacher_digest:['Сводка преподавателю','Преподавателю','Ученики, которым нужно внимание','{details}',['email'],true],
    message:['Новое сообщение','Получателю сообщения','Новое сообщение от {sender}','{sender}: {text}',['email'],false],
  };
  const controlDb = () => { db.controlSettings ||= {...CONTROL_DEFAULTS}; db.notifyTemplates ||= {}; db.notifications ||= []; db.deliveries ||= []; return db.controlSettings; };
  const notifyTpl = ev => { const [, , title, body, channels, enabled] = NOTIFY_EVENTS[ev]; return db.notifyTemplates[ev] || {title, body, channels, enabled}; };
  const tplJson = ev => { const [label, recipients] = NOTIFY_EVENTS[ev], t = notifyTpl(ev); return {event:ev, label, recipients, ...t, custom:!!db.notifyTemplates[ev]}; };
  const fill = (text, ctx) => text.replace(/\{(\w+)\}/g, (_, k) => ctx[k] ?? '');
  const noteCabinet = u => ({student:'student/', parent:'parent/', teacher:'teacher/'}[u.role] || 'manage/');
  function demoNotify(user, ev, ctx = {}, key = '') {
    controlDb();
    const t = notifyTpl(ev);
    if (!user || !user.is_active || !t.enabled) return null;
    if (key && db.notifications.some(n => n.user === user.id && n.key === key)) return null;
    const c = {name:user.first_name || fullName(user), username:user.username, site:location.origin, ...ctx};
    const n = insert('notifications', {user:user.id, event:ev, title:fill(t.title, c).slice(0, 200), text:fill(t.body, c), link:'../' + noteCabinet(user),
      key, in_cabinet:t.channels.includes('site'), at:iso(now()), read_at:null});
    for (const ch of t.channels) {
      const address = ch === 'email' ? user.email : ch === 'sms' ? user.phone : '';
      insert('deliveries', {notification:n.id, channel:ch, address:address || '', at:iso(now()),
        status: ch === 'site' ? 'sent' : 'skipped', error: ch === 'site' ? '' : !address ? 'Не указан ' + (ch === 'email' ? 'адрес почты' : 'телефон') : 'В демо-версии письма и SMS не отправляются'});
    }
    return n;
  }
  const daysAgo = (d, n) => Math.floor((n - new Date(d)) / DAY);
  function controlRisks(enrollments, n = now()) {
    const cfg = controlDb(), rows = [];
    for (const e of enrollments) {
      const c = get('courses', e.course), s = get('users', e.student);
      if (!c || !s || e.status !== 'active' || c.status !== 'published' || new Date(e.access_from) > n || (e.access_until && new Date(e.access_until) <= n)) continue;
      const found = [], progress = studentProgress(s.id, c), lessons = courseLessons(c).map(l => l.id);
      const asg = db.assignments.filter(a => lessons.includes(a.lesson) && !a.is_archived);
      const subs = db.submissions.filter(x => x.student === s.id && asg.some(a => a.id === x.assignment));
      const touched = db.progress.some(p => p.student === s.id && lessons.includes(p.lesson)) || subs.some(x => x.status !== 'not_started');
      const enrolled = daysAgo(e.access_from, n);
      if (!touched && enrolled >= cfg.not_started_days) found.push(['not_started', `зачислен ${enrolled} дн. назад, ни одного урока`]);
      const quiet = s.last_login ? daysAgo(s.last_login, n) : enrolled;
      if (quiet >= cfg.inactive_days) found.push(['inactive', s.last_login ? `не заходил ${quiet} дн.` : `ни разу не входил за ${quiet} дн.`]);
      if (e.access_until && progress.lessons_total) {
        const span = new Date(e.access_until) - new Date(e.access_from);
        const expected = span > 0 ? Math.round(Math.min(1, Math.max(0, (n - new Date(e.access_from)) / span)) * 100) : 100;
        if (progress.percent + cfg.behind_percent < expected) found.push(['behind', `пройдено ${progress.percent}% при ожидаемых ${expected}%`]);
      }
      const failed = [], finalOpen = [];
      for (const q of (db.quizzes || []).filter(q => q.course === c.id && q.author === effectiveTeacher(e))) {
        const tries = (db.quizAttempts || []).filter(a => a.quiz === q.id && a.student === s.id && (a.state || 'graded') === 'graded');
        if (tries.some(a => a.passed)) continue;
        if (tries.length) failed.push(`«${q.title}»` + (q.max_attempts ? `, осталось попыток: ${Math.max(0, q.max_attempts - tries.length)}` : ''));
        if (!q.module) finalOpen.push(q.title);
      }
      if (failed.length) found.push(['failed_quiz', failed.join('; ')]);
      const overdue = asg.filter(a => a.due_days).filter(a => {
        const due = new Date(new Date(e.access_from).getTime() + a.due_days * DAY), sub = subs.find(x => x.assignment === a.id);
        return due < n && (!sub || ['not_started', 'in_progress', 'needs_work'].includes(sub.status));
      }).map(a => `«${a.title}»`);
      if (overdue.length) found.push(['overdue', overdue.join(', ')]);
      const waiting = subs.filter(x => ['submitted', 'reviewing'].includes(x.status)).map(x => {
        const v = where('versions', v => v.submission === x.id).sort((a, b) => b.number - a.number)[0];
        return v && daysAgo(v.created_at, n) >= cfg.unreviewed_days ? `«${get('assignments', x.assignment).title}» — ${daysAgo(v.created_at, n)} дн.` : null;
      }).filter(Boolean);
      if (waiting.length) found.push(['unreviewed', waiting.join(', ')]);
      if (e.access_until && new Date(e.access_until) - n <= cfg.ending_days * DAY && progress.percent < 100)
        found.push(['ending', `доступ до ${new Date(e.access_until).toLocaleDateString('ru-RU')}, пройдено ${progress.percent}%`]);
      if (finalOpen.length && progress.lessons_total && progress.percent >= 100) found.push(['attestation', 'итоговый тест не сдан: ' + finalOpen.map(t => `«${t}»`).join(', ')]);
      if (!found.length) continue;
      const t = effectiveTeacher(e) && get('users', effectiveTeacher(e)), g = e.group && get('groups', e.group);
      rows.push({enrollment:e.id, student:{id:s.id, name:fullName(s), username:s.username, last_login:s.last_login || null},
        course:{id:c.id, title:c.title}, teacher:t ? {id:t.id, name:fullName(t)} : null, group:g ? g.name : '', progress:progress.percent,
        access_until:e.access_until || null, problems:found.map(([kind, details]) => ({kind, label:CONTROL_KINDS[kind], details}))});
    }
    const order = Object.keys(CONTROL_KINDS);
    return rows.sort((a, b) => b.problems.length - a.problems.length || Math.min(...a.problems.map(p => order.indexOf(p.kind))) - Math.min(...b.problems.map(p => order.indexOf(p.kind))) || a.student.name.localeCompare(b.student.name, 'ru'));
  }
  const risksFor = me => controlRisks(me.role === 'teacher' ? teacherEnrollments(me) : db.enrollments);
  route('GET', 'control/risks', (me, d, q) => {
    if (me.role !== 'teacher') requireManager(me, 'control');
    const all = risksFor(me), kind = q.get('kind'), counts = Object.fromEntries(Object.keys(CONTROL_KINDS).map(k => [k, 0]));
    all.forEach(r => r.problems.forEach(p => counts[p.kind]++));
    return {rows: kind ? all.filter(r => r.problems.some(p => p.kind === kind)) : all, kinds: CONTROL_KINDS, counts, checked_at: iso(now())};
  });
  route('GET', 'control/settings', me => { requireManager(me, 'control'); return {...controlDb()}; });
  route('PUT', 'control/settings', (me, d) => {
    requireManager(me, 'control', true);
    const cfg = controlDb();
    for (const [k, v] of Object.entries(d)) {
      if (!(k in CONTROL_DEFAULTS)) continue;
      if (k.startsWith('remind')) cfg[k] = v === true;
      else { const x = Number(v); if (!Number.isInteger(x) || x < 1 || x > 365) throw invalid({[k]: 'От 1 до 365'}); cfg[k] = x; }
    }
    audit(me, 'control.settings', '', '', d);
    return {...cfg};
  });
  route('POST', 'control/run', me => {
    requireManager(me, 'control', true);
    const cfg = controlDb(), n = now(), period = Math.floor(n / DAY / Math.max(1, cfg.repeat_days));
    const sent = {lagging:0, ending:0, teacher_digest:0, payment_due:0}, byTeacher = {};
    const studentKinds = ['not_started', 'inactive', 'behind', 'failed_quiz', 'overdue', 'attestation'];
    for (const r of controlRisks(db.enrollments, n)) {
      const st = get('users', r.student.id), people = [];
      if (cfg.remind_students) people.push(st);
      if (cfg.remind_parents) (db.clients || []).filter(c => c.user === st.id).flatMap(c => c.guardians || []).forEach(id => people.push(get('users', id)));
      const part = r.problems.filter(p => studentKinds.includes(p.kind)).map(p => `${p.label.toLowerCase()} (${p.details})`);
      const ending = r.problems.find(p => p.kind === 'ending');
      for (const p of people) {
        if (part.length && demoNotify(p, 'lagging', {course:r.course.title, details:part.join('; ')}, `lagging:${r.enrollment}:${period}`)) sent.lagging++;
        if (ending && demoNotify(p, 'ending', {course:r.course.title, percent:r.progress, date:new Date(r.access_until).toLocaleDateString('ru-RU')}, `ending:${r.enrollment}`)) sent.ending++;
      }
      if (r.teacher) (byTeacher[r.teacher.id] ||= []).push(r);
    }
    if (cfg.remind_teachers) for (const [tid, rows] of Object.entries(byTeacher)) {
      const lines = rows.map(r => `• ${r.student.name}, «${r.course.title}»: ` + r.problems.map(p => p.label.toLowerCase()).join('; '));
      if (demoNotify(get('users', tid), 'teacher_digest', {details:`Учеников, которым нужно внимание: ${lines.length}\n` + lines.join('\n')}, `digest:${tid}:${period}`)) sent.teacher_digest++;
    }
    audit(me, 'control.run', '', '', sent);
    return sent;
  });
  route('GET', 'notify/templates', me => { requireManager(me, 'notify'); controlDb();
    return {templates:Object.keys(NOTIFY_EVENTS).map(tplJson), channels:NOTIFY_CHANNELS,
      placeholders:['name','username','course','teacher','lesson','assignment','decision','score','comment','amount','contract','date','percent','details','site']}; });
  route('PUT', 'notify/templates/([a-z_]+)', (me, d, q, ev) => {
    requireManager(me, 'notify', true); controlDb();
    if (!NOTIFY_EVENTS[ev]) throw notFound();
    const title = String(d.title || '').trim(), body = String(d.body || '').trim();
    if (!title || title.length > 200 || !body || body.length > 4000) throw invalid({title: 'Заполните заголовок и текст'});
    const channels = Array.isArray(d.channels) ? d.channels.filter(c => c in NOTIFY_CHANNELS) : [];
    db.notifyTemplates[ev] = {title, body, channels, enabled: d.enabled === true};
    audit(me, 'notify.template.update', '', '', {event: ev});
    return tplJson(ev);
  });
  route('DELETE', 'notify/templates/([a-z_]+)', (me, d, q, ev) => { requireManager(me, 'notify', true); controlDb(); delete db.notifyTemplates[ev]; return tplJson(ev); });
  route('GET', 'notify/log', (me, d, q) => {
    requireManager(me, 'notify'); controlDb();
    return db.deliveries.slice().reverse().filter(x => (!q.get('status') || x.status === q.get('status')) && (!q.get('channel') || x.channel === q.get('channel'))).slice(0, 300).map(x => {
      const n = get('notifications', x.notification), u = get('users', n.user);
      return {id:x.id, at:x.at, channel:x.channel, channel_label:NOTIFY_CHANNELS[x.channel], status:x.status,
        status_label:{sent:'Отправлено', failed:'Ошибка', skipped:'Не отправлено'}[x.status], error:x.error, address:x.address,
        event:n.event, event_label:NOTIFY_EVENTS[n.event][0], title:n.title, user:{id:u.id, name:fullName(u)}};
    });
  });
  const myNotes = me => { controlDb(); return db.notifications.filter(n => n.user === me.id && n.in_cabinet).slice().reverse(); };
  const notesJson = me => { const mine = myNotes(me);
    return {items: mine.slice(0, 50).map(n => ({id:n.id, event:n.event, title:n.title, text:n.text, link:n.link, at:n.at, read:!!n.read_at})),
      unread: mine.filter(n => !n.read_at).length}; };
  route('GET', 'notifications', me => notesJson(me));
  route('POST', 'notifications', (me, d) => {
    myNotes(me).filter(n => !n.read_at && (!Array.isArray(d.ids) || d.ids.includes(n.id))).forEach(n => { n.read_at = iso(now()); });
    return notesJson(me);
  });

  route('GET','chat/notifications',me=>{
    needStaff(me);const items=[];
    for(const r of db.chats.filter(r=>r.members.includes(me.id))){
      const unseen=where('chatMessages',m=>m.chat===r.id && m.id>(r.read[me.id]||0) && !m.deleted && m.sender!==me.id);
      if(!unseen.length)continue;
      const m=unseen.at(-1),u=get('users',m.sender);
      items.push({room:r.id,title:r.group?r.title:fullName(u),sender:shortName(u),latest:m.id,at:m.at,unread:unseen.length,
        mentions:unseen.filter(m=>m.task?.assignee===me.id || tagsUser(m,me.username)).length});
    }
    items.sort((a,b)=>b.latest-a.latest);
    return {items,unread:items.reduce((n,i)=>n+i.unread,0),mentions:items.reduce((n,i)=>n+i.mentions,0)};
  });

  route('GET','chat/directory',me=>{needStaff(me);return {me:me.id,client:isClientRole(me),can_share:canShare(me),max_files:10,max_mb:200,extensions:chatExt,
    people:chatContacts(me).sort((a,b)=>fullName(a).localeCompare(fullName(b),'ru')).map(workPerson)};});
  route('GET','chat/rooms',me=>{
    needStaff(me);
    return db.chats.filter(r=>r.members.includes(me.id)).map(r=>{
      const msgs=where('chatMessages',m=>m.chat===r.id),last=msgs.at(-1);
      const preview=last?{text:last.deleted?'Сообщение удалено':last.text.slice(0,160) || (last.client?'Карточка клиента':(k=>k.length&&k.every(x=>x==='audio')?'Голосовое сообщение':k.length&&k.every(x=>x==='image')?'Фото':k.length&&k.every(x=>x==='video')?'Видео':'Вложение')((last.files||[]).map(f=>f.kind))),
        at:last.at,author:shortName(get('users',last.sender)),mine:last.sender===me.id}:null;
      return {preview,id:r.id,title:r.group?r.title:fullName(get('users',r.members.find(i=>i!==me.id))),group:r.group,members:r.members.map(id=>workPerson(get('users',id))),
        mentioned:msgs.some(m=>m.id>(r.read[me.id]||0) && !m.deleted && m.sender!==me.id && (m.task?.assignee===me.id || tagsUser(m,me.username))),
        latest:msgs.at(-1)?.id || 0,unread:msgs.filter(m=>m.id>(r.read[me.id]||0) && m.sender!==me.id && !m.deleted).length};
    }).sort((a,b)=>b.latest-a.latest || b.id-a.id);
  });
  route('POST','chat/rooms',(me,d)=>{
    needStaff(me);const ids=selectedPeople(d.members,me),group=d.group===true;
    if(group && isClientRole(me))throw denied();
    if(!group && ids.length!==1)throw bad('Выберите одного собеседника.');
    const old=!group && db.chats.find(r=>!r.group && r.members.includes(me.id) && r.members.includes(ids[0]));
    const room=old || insert('chats',{title:group?line(d.title,120,true):'',group,members:[me.id,...ids],read:{}});
    return [201,{id:room.id}];
  });
  route('POST','chat/rooms/:id/members',(me,d,q,id)=>{
    if(isClientRole(me))throw denied();
    const r=roomMember(me,id);if(!r.group)throw bad('Это личный чат.');
    r.members=[...new Set([...r.members,...selectedPeople(d.members,me)])];return {ok:true};
  });
  route('GET','chat/rooms/:id/messages',(me,d,q,id)=>{
    const r=roomMember(me,id),before=Number(q.get('before'));
    const rows=where('chatMessages',m=>m.chat===r.id && (!before || m.id<before));
    return {messages:rows.slice(-50).map(m=>visibleMessage(m,me)),older:rows.length>50};
  });
  route('POST','chat/rooms/:id/messages',async(me,d,q,id,form,changes)=>{
    if(form)d=Object.fromEntries(form);
    const files=form?.getAll('files') || [];
    const r=roomMember(me,id),text=line(d.text,8000),client=d.client?Number(d.client):null;
    if(!r.group && !get('users',r.members.find(i=>i!==me.id))?.is_active)throw bad('Учётная запись собеседника отключена.');
    if(client){if(!canShare(me))throw denied();getClient(client);}
    if(!text && !client && !files.length)throw bad('Введите сообщение, приложите файл или карточку клиента.');
    if(!/^[a-f0-9-]{36}$/i.test(d.nonce))throw bad('Некорректный идентификатор сообщения.');
    const existing=db.chatMessages.find(m=>m.chat===r.id && m.sender===me.id && m.nonce===d.nonce);
    if(existing)return visibleMessage(existing,me);
    if(files.length>10 || files.some(f=>!(f instanceof File) || !f.size || !chatExt.includes(f.name.split('.').pop().toLowerCase())) ||
       files.reduce((n,f)=>n+f.size,0)>200*1024**2)throw bad('Проверьте формат, число и размер вложений.');
    let task=null;
    if(d.task_assignee!=null){
      if(isClientRole(me))throw denied();
      const assignee=Number(d.task_assignee),due=d.task_due || null;
      if(!text || !r.members.includes(assignee) || !workStaff(get('users',assignee)))throw bad('Проверьте задачу и исполнителя.');
      if(due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || !Number.isFinite(Date.parse(due)) || new Date(due).toISOString().slice(0,10)!==due))throw bad('Проверьте срок.');
      task={assignee,due,done:false};
    }
    const records=files.map(f=>{
      const ext=f.name.split('.').pop().toLowerCase(),type=previewTypes[ext] || 'application/octet-stream';
      db.seq.chatFile=(db.seq.chatFile || 0)+1;
      return {id:db.seq.chatFile,storageKey:'files/'+messageToken(),name:f.name,size:f.size,type,
        kind:previewTypes[ext]?type.split('/')[0]:'document'};
    });
    if(files.length)await storeMedia(changes,records.map((v,i)=>[v.storageKey,files[i].slice(0,files[i].size,v.type)]));
    const msg=insert('chatMessages',{chat:r.id,sender:me.id,nonce:d.nonce,text,client,task,formatted:d.formatted===true || d.formatted==='true',files:records,at:iso(now()),reactions:{},deleted:false});
    return [201,visibleMessage(msg,me)];
  });
  route('POST','chat/rooms/:id/read',(me,d,q,id)=>{
    const r=roomMember(me,id);const msg=get('chatMessages',d.upto);if(msg?.chat!==r.id)throw notFound();
    r.read[me.id]=Math.max(r.read[me.id]||0,msg.id);return {ok:true};
  });
  function ownRoomMessage(me,id){needStaff(me);const m=get('chatMessages',id);if(!m)throw notFound();roomMember(me,m.chat);return m;}
  route('DELETE','chat/messages/:id',(me,d,q,id,form,changes)=>{
    const m=ownRoomMessage(me,id);if(m.sender!==me.id)throw denied();
    changes.commit.push(...(m.files||[]).map(f=>f.storageKey));
    Object.assign(m,{deleted:true,text:'',client:null,files:[],reactions:{}});return {ok:true};
  });
  route('PATCH','chat/messages/:id',(me,d,q,id)=>{
    const m=ownRoomMessage(me,id);if(!m.deleted && 'task_done' in d){
      if(!m.task || ![m.sender,m.task.assignee].includes(me.id))throw denied();
      if(typeof d.task_done!=='boolean')throw bad('Проверьте статус.');
      m.task.done=d.task_done;return {ok:true};
    }
    if(m.deleted || !['👍','❤️','🔥','🎉','✅','👀'].includes(d.emoji))throw bad('Реакция недоступна.');
    const ids=new Set(m.reactions[d.emoji]||[]);if(d.active)ids.add(me.id);else ids.delete(me.id);m.reactions[d.emoji]=[...ids];return {ok:true};
  });

  // ---------- перехват fetch ----------
  const PUBLIC = ['auth/csrf', 'auth/login'];
  async function handle(method, path, query, body, form) {
    const stored = localStorage.getItem(DB_KEY);
    if (stored && stored !== savedSnapshot) {
      db = JSON.parse(stored);
      savedSnapshot = stored;
    }
    const r = routes.find(x => x.method === method && x.re.test(path));
    if (!r) {
      if (routes.some(x => x.re.test(path))) throw httpError(405, { detail: `Метод «${method}» не разрешён.` });
      throw notFound();
    }
    let me = null;
    const sid = localStorage.getItem(SESSION_KEY);
    if (sid) { me = get('users', sid); if (!me || !me.is_active) { localStorage.removeItem(SESSION_KEY); me = null; } }
    if (!me && !PUBLIC.includes(path)) throw httpError(401, { detail: 'Не выполнен вход' });
    const id = (path.match(r.re) || [])[1];
    let res;
    const changes={commit:[],rollback:[]};
    try {
      res = await r.fn(me, body || {}, query, id, form, changes);
      if (method !== 'GET' || JSON.stringify(db) !== stored) save();
    } catch (err) {
      await discardMedia(changes.rollback).catch(()=>{});
      if (stored) { db=JSON.parse(stored); savedSnapshot=stored; }
      throw err;
    }
    await discardMedia(changes.commit).catch(()=>{});
    return Array.isArray(res) && typeof res[0] === 'number' ? res : [200, res];
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = async function (input, opts = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    const i = url.pathname.indexOf('/api/');
    if (url.origin !== location.origin || i < 0) return realFetch(input, opts);
    const path = url.pathname.slice(i + 5).replace(/\/$/, '');
    const method = (opts.method || 'GET').toUpperCase();
    let body = null, form = null;
    if (opts.body instanceof FormData) form = opts.body;
    else if (typeof opts.body === 'string' && opts.body) { try { body = JSON.parse(opts.body); } catch (e) { body = {}; } }
    let status, data;
    try {
      const run = () => handle(method, path, url.searchParams, body, form);
      [status, data] = await (navigator.locks ? navigator.locks.request(DB_KEY, run) : run());
    }
    catch (e) {
      if (e.status) { status = e.status; data = e.data; }
      else { console.error(e); status = 500; data = { detail: 'Ошибка демо-версии: ' + e.message }; }
    }
    await new Promise(r => setTimeout(r, 60)); // как будто сходили на сервер
    if(data instanceof Blob)return new Response(data,{status,headers:{'Content-Type':data.type}});
    return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  };

  // ---------- плашка «демо» ----------
  document.addEventListener('DOMContentLoaded', () => {
    const bar = document.createElement('div');
    bar.className = 'demo-bar';
    bar.innerHTML = '<b>Демо-версия</b> · сервера нет, все данные хранятся только в этом браузере ' +
      '<button type="button" id="demoReset">Сбросить демо</button>';
    document.body.prepend(bar);
    document.getElementById('demoReset').onclick = () => { if (confirm('Удалить все изменения и вернуть демо-данные?')) window.tochkaDemoReset(); };
  });
})();
