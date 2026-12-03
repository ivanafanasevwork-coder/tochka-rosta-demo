function quizSummary(q) {
  return `<p class="meta">${esc(q.course)} · Вопросов: ${q.question_count} · Проходной балл: ${q.pass_percent}% · Попыток: ${q.max_attempts}</p>`;
}

async function loadStudentQuizzes() {
  const box = document.getElementById('quizBox');
  const quizzes = await api('student/quizzes');
  box.innerHTML = quizzes.map(q => {
    if (q.settings && q.settings.draw) return assessmentCard(q);
    const completed = q.attempts.some(a => a.passed);
    const remaining = q.max_attempts - q.attempts.length;
    const history = q.attempts.map(a => `<li>Попытка ${a.number} · ${fmtDateTime(a.submitted_at)} ·
      Правильных ответов: ${a.correct_count} из ${a.total} · ${a.passed ? 'Сдан' : 'Не сдан'}</li>`).join('');
    return `<article class="card quiz-card"><h3>${esc(q.title)}</h3>${quizSummary(q)}
      ${history ? `<ul>${history}</ul>` : ''}
      ${completed ? badge('accepted','Тест сдан') : remaining === 0 ? badge('needs_work','Попытки закончились') :
        `<details><summary>${q.attempts.length ? 'Попробовать ещё раз' : 'Пройти тест'}</summary>
          <form data-quiz="${q.id}"><p class="meta">Осталось попыток: ${remaining}. Попытка засчитывается при отправке ответов.</p>
          ${q.questions.map((v,i) => `<fieldset class="quiz-question"><legend>${i+1}. ${esc(v.text)}</legend>
            ${v.choices.map((label,j) => `<label class="quiz-option"><input type="radio" required name="q${i}" value="${j}">${esc(label)}</label>`).join('')}
            </fieldset>`).join('')}<button type="submit">Отправить ответы</button></form></details>`}</article>`;
  }).join('') || '<p class="card">Преподаватель пока не опубликовал для вас тесты.</p>';
  if (box.dataset.targetQuiz) {
    document.getElementById('assessment-'+box.dataset.targetQuiz)?.focus();
    delete box.dataset.targetQuiz;
  }
  for (const button of box.querySelectorAll('[data-start]')) {
    const quiz = quizzes.find(q => q.id === Number(button.dataset.start));
    button.onclick = safe(async () => {
      button.disabled = true;
      try { await openAssessment(quiz, button.parentElement); }
      finally { button.disabled = false; }
    });
  }
  for (const form of box.querySelectorAll('form[data-quiz]')) {
    const quiz = quizzes.find(q => q.id === Number(form.dataset.quiz));
    form.onsubmit = safe(async event => {
      event.preventDefault();
      const submit = form.querySelector('button');
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        const answers = quiz.questions.map((q,i) => Number(form.elements['q'+i].value));
        const a = await api('student/quizzes/' + quiz.id + '/attempts', { method: 'POST', body: { answers, number: quiz.attempts.length + 1 } });
        toast((a.passed ? 'Тест сдан' : 'Тест не сдан') + ' · ' + a.correct_count + ' из ' + a.total);
        await loadStudentQuizzes();
      } finally { submit.disabled = false; }
    });
  }
}

const questionKinds = {single:'Один ответ', multiple:'Несколько ответов', boolean:'Верно / неверно',
  match:'Соответствия', order:'Последовательность', number:'Числовой ответ', text:'Свободный текст', image:'Вопрос с изображением'};
const choiceKinds = ['single','multiple','image'];
const attemptStates = {active:'В процессе', pending:'На проверке', expired:'Время истекло'};
const stateLabel = a => attemptStates[a.state] || (a.passed ? 'Сдан' : 'Не сдан');
const scoreLabel = a => ['active','expired'].includes(a.state) ? '—' :
  (a.earned ?? a.correct_count) + ' из ' + (a.possible ?? a.total);
const optionsHtml = options => options.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
const asLines = value => value.split('\n').map(v => v.trim()).filter(Boolean);

function editQuestion(container, saved = {}) {
  if (container.children.length >= 50) return toast('Можно добавить до 50 вопросов.', true);
  const field = document.createElement('fieldset');
  field.className = 'quiz-question';
  field.innerHTML = `<legend>Вопрос</legend><div class="form-grid">
    <label>Тип вопроса<select class="kind">${Object.entries(questionKinds).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label>
    <label>Баллы<input class="points" type="number" min="1" max="100" required value="${saved.points || 1}"></label>
    <label class="wide">Текст вопроса<input class="prompt" required maxlength="1000" value="${esc(saved.text || '')}"></label>
    </div><div class="question-inputs"></div>
    <button type="button" class="secondary small save-bank">Сохранить в банк</button>
    <button type="button" class="secondary small remove-question">Удалить вопрос</button>`;
  const kind = field.querySelector('.kind');
  kind.value = saved.kind || 'single';
  function inputs(seed = {}) {
    const type = kind.value;
    let html = '';
    if (type === 'image') html += `<label>HTTPS-ссылка на изображение<input type="url" class="image-url" required value="${esc(seed.image)}"></label>`;
    if (choiceKinds.includes(type)) {
      html += `<p class="meta">Отметьте правильные варианты.</p><div class="choices"></div>
        <button class="secondary small add-choice" type="button">Добавить вариант</button>`;
    } else if (type === 'boolean') {
      html = '<label>Правильный ответ<select class="key"><option>Верно</option><option>Неверно</option></select></label>';
    } else if (type === 'match') {
      html = `<label>Пары, по одной на строку в формате «термин = значение»<textarea class="pairs" required>${esc((seed.prompts || []).map((p,i)=>p+' = '+seed.correct[i]).join('\n'))}</textarea></label>`;
    } else if (type === 'order') {
      html = `<label>Элементы в правильном порядке, по одному на строку<textarea class="sequence" required>${esc((seed.correct || []).join('\n'))}</textarea></label>`;
    } else if (type === 'number') {
      html = `<label>Правильное число<input class="key" required inputmode="decimal" value="${esc(seed.correct)}"></label>`;
    } else html = '<p class="meta">После отправки ответ появится в журнале для ручной проверки.</p>';
    field.querySelector('.question-inputs').innerHTML = html;
    if (type === 'boolean' && seed.correct) field.querySelector('.key').value = seed.correct;
    if (!choiceKinds.includes(type)) return;
    const wrap = field.querySelector('.choices');
    function add(value='', checked=false) {
      if (wrap.children.length >= 16) return toast('До 16 вариантов.', true);
      const row = document.createElement('label');
      row.className = 'quiz-option';
      row.innerHTML = `<input aria-label="Правильный ответ" type="${type === 'multiple' ? 'checkbox':'radio'}" name="key${serial}" ${checked?'checked':''}>
        <input aria-label="Вариант ответа" type="text" maxlength="500" required value="${esc(value)}"><button type="button" aria-label="Удалить вариант" class="small secondary">×</button>`;
      row.querySelector('button').onclick = () => { if (wrap.children.length > 2) row.remove(); };
      wrap.append(row);
    }
    const serial = ++editQuestion.serial;
    (seed.choices || ['','']).forEach(v=>add(v, Array.isArray(seed.correct) ? seed.correct.includes(v) : seed.correct === v));
    field.querySelector('.add-choice').onclick = () => add();
  }
  const save = field.querySelector('.save-bank');
  save.onclick = safe(async () => {
    if (save.disabled) return;
    save.disabled = true;
    try {
      const entry = await api('teacher/question-bank', {method:'POST', body:readQuestion(field)});
      container.dispatchEvent(new CustomEvent('bank-saved', {detail:entry}));
      toast('Вопрос сохранён в личный банк');
    } finally {save.disabled=false;}
  });
  kind.onchange = () => inputs();
  inputs(saved);
  field.querySelector('.remove-question').onclick = () => {field.remove(); renumber();};
  container.append(field);
  function renumber() {
    [...container.children].forEach((f,i)=>{f.querySelector('legend').textContent='Вопрос '+(i+1);});
  }
  renumber();
}
editQuestion.serial = 0;

function readQuestion(field) {
  const val = sel => field.querySelector(sel).value.trim();
  const q = {kind:val('.kind'), text:val('.prompt'), points:Number(val('.points'))};
  if (choiceKinds.includes(q.kind)) {
    const rows = [...field.querySelectorAll('.quiz-option')];
    q.choices = rows.map(row=>row.querySelector('[type=text]').value.trim());
    const correct = q.choices.filter((_,i)=>rows[i].querySelector('input').checked);
    if (!correct.length) throw Error('Укажите правильный ответ для вопроса «'+q.text+'».');
    q.correct = q.kind === 'multiple' ? correct : correct[0];
    if (q.kind === 'image') q.image = val('.image-url');
  } else if (q.kind === 'match') {
    const pairs = asLines(val('.pairs')).map(s=>s.split('=').map(v=>v.trim()));
    if (pairs.some(p=>p.length !== 2 || !p[0] || !p[1])) throw Error('Для каждой пары укажите термин = значение.');
    q.prompts = pairs.map(p=>p[0]); q.choices = q.correct = pairs.map(p=>p[1]);
  } else if (q.kind === 'order') q.choices = q.correct = asLines(val('.sequence'));
  else if (q.kind !== 'text') q.correct = val('.key');
  return q;
}

async function loadTeacherQuizzes() {
  const box = document.getElementById('quizBox');
  const {courses, modules, bank, quizzes} = await api('teacher/quizzes');
  box.innerHTML = (courses.length ? `<details class="card quiz-card" ${quizzes.length?'':'open'}>
    <summary>Создать тест</summary><form><div class="form-grid">
    <label class="wide">Название теста<input name="title" maxlength="200" required></label>
    <label>Курс<select name="course">${courses.map(c=>`<option value="${c.id}">${esc(c.title)}</option>`).join('')}</select></label>
    <label>Модуль<select name="module"></select></label>
    <label>Проходной балл, %<input name="threshold" type="number" min="1" max="100" value="70" required></label>
    <label>Количество попыток<input name="limit" type="number" min="1" max="100" value="2" required></label>
    <label>Время на попытку, минут<input name="minutes" type="number" min="1" max="240" placeholder="Без ограничения"></label>
    <label>Вопросов из набора на попытку<input name="draw" type="number" min="1" max="50" placeholder="Все вопросы"></label>
    <label>Показ ответов и ошибок<select name="feedback"><option value="never">Только балл</option><option value="after_attempt">После проверки каждой попытки</option><option value="after_finish">После сдачи или исчерпания попыток</option></select></label></div>
    <label class="quiz-option"><input type="checkbox" name="shuffleQuestions">Перемешивать вопросы</label>
    <label class="quiz-option"><input type="checkbox" name="shuffleAnswers">Перемешивать варианты ответов</label>
    <div class="questions"></div><div class="quiz-actions"><button type="button" class="secondary add-question">Добавить вопрос</button>
    <label>Банк вопросов<select class="bank"><option value="">Выберите вопрос</option>${bank.map((b,i)=>`<option value="${i}">${esc(b.source)} · ${esc(b.question.text)}</option>`).join('')}</select></label><button type="button" class="secondary from-bank">Добавить из банка</button>
    <button type="submit">Опубликовать тест</button></div></form></details>` :
    '<p class="card">Для создания теста нужен опубликованный курс с закреплёнными учениками.</p>') +
    '<h3>Опубликованные тесты</h3>' + (quizzes.map(q=>`<article class="card"><h3>${esc(q.title)}</h3>${quizSummary(q)}</article>`).join('') || '<p>Тестов пока нет.</p>');
  const form = box.querySelector('form');
  if (!form) return;
  const f = form.elements, questions = form.querySelector('.questions');
  f.course.onchange = () => {
    f.module.replaceChildren(new Option('Без привязки к модулю',''),
      ...modules.filter(m=>m.course_id === Number(f.course.value)).map(m=>new Option(m.title,m.id)));
  };
  f.course.onchange();
  editQuestion(questions);
  form.querySelector('.add-question').onclick = () => editQuestion(questions);
  const bankSelect = form.querySelector('.bank');
  questions.addEventListener('bank-saved', ({detail})=>{
    if (bank.some(b=>b.source===detail.source && JSON.stringify(b.question)===JSON.stringify(detail.question))) return;
    bank.push(detail);
    bankSelect.add(new Option(detail.source+' · '+detail.question.text, bank.length-1));
  });
  const fromBank = form.querySelector('.from-bank');
  if (fromBank) fromBank.onclick = () => {
    const i = form.querySelector('.bank').value;
    if (i === '') return;
    if (questions.children.length === 1 && !questions.querySelector('.prompt').value &&
        ![...questions.querySelectorAll('.choices input[type=text]')].some(input=>input.value)) questions.replaceChildren();
    editQuestion(questions, bank[Number(i)].question);
  };
  form.onsubmit = safe(async e => {
    e.preventDefault();
    const items = [...questions.children].map(readQuestion);
    const submit = form.querySelector('[type=submit]');
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      await api('teacher/quizzes', {method:'POST',body:{title:f.title.value, course:Number(f.course.value),
        module:f.module.value ? Number(f.module.value) : null, questions:items, pass_percent:Number(f.threshold.value),
        max_attempts:Number(f.limit.value), settings:{minutes:Number(f.minutes.value), draw:Number(f.draw.value || items.length),
          shuffle_questions:f.shuffleQuestions.checked, shuffle_answers:f.shuffleAnswers.checked, feedback:f.feedback.value}}});
      toast('Тест опубликован'); await loadTeacherQuizzes();
    } finally {submit.disabled = false;}
  });
}

function answerLabel(q, value) {
  if (value == null) return '—';
  if (!Array.isArray(value)) return String(value);
  return value.map((v,i)=>q.kind === 'match' ? q.prompts[i]+' — '+v : v).join(q.kind === 'order' ? ' → ' : ', ');
}

function assessmentReview(a) {
  return a.paper.map((q,i)=>{
    const mark = a.marks[i];
    const status = mark == null ? 'Ожидает проверки' : mark === q.points ? 'Верно' : mark ? 'Частично верно' : 'Ошибка';
    return `<li><strong>${esc(q.text)}</strong> · ${status}
      ${q.image?`<img class="quiz-image" src="${esc(q.image)}" alt="Иллюстрация к вопросу" referrerpolicy="no-referrer">`:''}
      <p>Ответ ученика: ${esc(answerLabel(q,a.answers[i]))}</p>
      ${mark !== q.points && q.correct !== undefined?`<p>Правильный ответ: ${esc(answerLabel(q,q.correct))}</p>`:''}
      <p class="meta">Баллы: ${mark ?? '—'} из ${q.points}</p></li>`;
  }).join('');
}

function assessmentCard(q) {
  const last = q.attempts.at(-1);
  const canStart = !q.locked && !last?.passed && last?.state !== 'pending' &&
    (last?.state === 'active' || q.attempts.length < q.max_attempts);
  return `<article class="card quiz-card" id="assessment-${q.id}" tabindex="-1"><h3>${esc(q.title)}</h3>${quizSummary(q)}
    <p class="meta">${q.module ? 'Модуль «'+esc(q.module)+'» · ' : ''}${q.settings.minutes ? q.settings.minutes+' мин на попытку' : 'Без ограничения времени'}</p>
    ${q.attempts.map(a=>`<div>Попытка ${a.number} · ${stateLabel(a)} · Баллы: ${scoreLabel(a)}
      ${a.feedback?`<details><summary>Разбор ответов</summary><ol>${assessmentReview(a.feedback)}</ol></details>`:''}</div>`).join('')}
    ${canStart ? `<button data-start="${q.id}">${last?.state === 'active'?'Продолжить попытку':'Начать попытку'}</button>` :
      `<p>${esc(q.locked || (last?.passed?'Тест сдан':last?.state==='pending'?'Ответ отправлен преподавателю.':'Попытки закончились.'))}</p>`}</article>`;
}

function questionInput(q,i) {
  if (q.kind === 'text') return '<textarea aria-label="Ответ" maxlength="5000" required></textarea>';
  if (q.kind === 'number') return '<input aria-label="Числовой ответ" inputmode="decimal" required>';
  if (q.kind === 'match' || q.kind === 'order') {
    const labels = q.kind === 'match' ? q.prompts : q.choices.map((_,j)=>'Позиция '+(j+1));
    return labels.map(v=>`<label>${esc(v)}<select required><option value="">Выберите вариант</option>${optionsHtml(q.choices)}</select></label>`).join('');
  }
  return q.choices.map((v,j)=>`<label class="quiz-option"><input type="${q.kind==='multiple'?'checkbox':'radio'}" name="q${i}" value="${j}" ${q.kind==='multiple'?'':'required'}>${esc(v)}</label>`).join('');
}

async function openAssessment(q, card) {
  const last = q.attempts.at(-1);
  const number = last?.state === 'active' ? last.number : q.attempts.length + 1;
  const paper = await api('student/quizzes/'+q.id+'/start',{method:'POST',body:{number}});
  card.innerHTML = `<h3>${esc(q.title)} · Попытка ${number}</h3><p class="timer" role="timer"></p>
    <form>${paper.questions.map((v,i)=>`<fieldset class="quiz-question"><legend>${i+1}. ${esc(v.text)} · ${v.points} б.</legend>
      ${v.image?`<img class="quiz-image" src="${esc(v.image)}" alt="Иллюстрация к вопросу" referrerpolicy="no-referrer">`:''}
      ${questionInput(v,i)}</fieldset>`).join('')}<button type="submit">Отправить ответы</button></form>`;
  if (paper.deadline) {
    const timer = card.querySelector('.timer');
    function tick() {
      if (!timer.isConnected) return;
      const seconds = Math.max(0, Math.ceil((new Date(paper.deadline)-Date.now())/1000));
      timer.textContent = 'Осталось '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
      if (seconds) setTimeout(tick, 500);
      else {card.querySelector('form').remove(); timer.textContent='Время истекло.'; safe(loadStudentQuizzes)();}
    }
    tick();
  }
  const form = card.querySelector('form');
  if (!form) return;
  form.onsubmit = safe(async e=>{
    e.preventDefault();
    const answers = [...form.querySelectorAll('fieldset')].map((f,i)=>{
      const v=paper.questions[i];
      if (v.kind==='text' || v.kind==='number') return f.querySelector('textarea,input').value.trim();
      if (v.kind==='order' || v.kind==='match') return [...f.querySelectorAll('select')].map(s=>s.value);
      const selected = [...f.querySelectorAll('input:checked')].map(input=>v.choices[Number(input.value)]);
      return v.kind==='multiple'?selected:selected[0];
    });
    const btn = form.querySelector('button');
    if (btn.disabled) return;
    btn.disabled=true;
    try {
      const a = await api('student/quizzes/'+q.id+'/attempts',{method:'POST',body:{number,answers}});
      toast(stateLabel(a)); await loadStudentQuizzes();
    } finally {btn.disabled=false;}
  });
}
