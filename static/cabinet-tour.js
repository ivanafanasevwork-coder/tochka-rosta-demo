(() => {
  const launcher = document.getElementById('startCabinetTour');
  const role = document.querySelector('[data-guide]').dataset.guide;
  const firstVisible = selector => [...document.querySelectorAll(selector)].find(el => el.getClientRects().length);
  const visible = selector => !!firstVisible(selector);
  const point = (selector, title, text, fallback) => ({selector, title, text, fallback});
  const section = (page, selector, title, text, fallback) => ({page, ...point(selector, title, text, fallback)});
  const openTab = (tab, title, text) => ({...point('nav [data-tab="'+tab+'"]',title,text), interactive:true});

  function studentRoute() {
    if (visible('#lessonBox h2')) {
      return [
        point('#lessonBox h2', 'Материалы урока', 'Здесь открыты материалы выбранного урока. Вверху страницы указаны курс и модуль.'),
        point('#lessonBox #video', 'Видеоурок', 'Плеер запоминает просмотренные отрезки и место остановки.'),
        point('#lessonBox .hw-desc', 'Прочитайте задание', 'В этом блоке преподаватель описал, что нужно выполнить.'),
        point('#lessonBox textarea', 'Подготовьте ответ', 'Введите текст и при необходимости приложите файлы. Чтобы вернуться к тексту позже, сохраните черновик.'),
        point('#lessonBox [type="submit"]', 'Отправка работы', 'Этой кнопкой вы отправляете готовый ответ преподавателю. Для прохождения экскурсии нажмите «Далее».'),
        point('#backBtn', 'Вернуться к курсу', 'После урока эта кнопка откроет список модулей и уроков.')
      ].filter(s=>visible(s.selector));
    }
    const openQuiz = firstVisible('#quizzes.active form:has(.quiz-question)');
    if (openQuiz) {
      const card = openQuiz.closest('article');
      const form = card.id ? '#'+CSS.escape(card.id)+' form' : 'form[data-quiz="'+openQuiz.dataset.quiz+'"]';
      return [point(form+' legend','Ответы на вопросы','Читайте условие и выбирайте или вводите ответ указанного типа.'),
        point(form+' [type=submit]', 'Проверка ответов', 'Когда будете готовы, отправьте ответы. Если у попытки есть таймер, он продолжает отсчёт во время обучения.')];
    }
    return [
      openTab('home','Главная страница','Нажмите «Главная», чтобы увидеть текущий курс, ближайшие задания и комментарии преподавателя.'),
      section('home','#continueBtn','Продолжить обучение','Если есть доступный урок, эта кнопка возвращает к нему. Во вкладке «Мои курсы» можно выбрать другой урок.', 'nav [data-tab="home"]'),
      openTab('courses','Откройте свои курсы','Нажмите «Мои курсы». Уроки сгруппированы по модулям.'),
      section('courses','#courseBox .lesson-item','Уроки и задания','В строке урока указаны его материалы и задания. Откройте доступный урок, чтобы прочитать условие и отправить работу.', 'nav [data-tab="courses"]'),
      openTab('quizzes','Найдите учебные тесты','Нажмите «Тесты», чтобы посмотреть опубликованные для вас тесты.'),
      section('quizzes','#quizBox .quiz-card h3','Условия попытки','До старта проверьте проходной балл, число попыток и ограничение времени. Здесь же появятся баллы и статус проверки.', '#quizzes h2'),
      section('works','#worksBox [data-lesson]','Проверенные работы','В разделе «Мои работы» находятся отправленные задания. Кнопка «Открыть» ведёт к оценке, комментариям и истории версий.', '#works h2'),
      section('payments','#paymentsBox .row','Договоры и оплата','В карточке договора указаны оплаченная сумма и остаток. Ниже можно посмотреть график и историю платежей.', '#payments h2')
    ];
  }

  function teacherRoute() {
    if (visible('#quizzes.active form [name=title]')) {
      const form = '#quizBox form ';
      return [
        point(form+'[name=title]', 'Название теста','Введите название, выберите курс и, если нужен переход между модулями, привяжите тест к модулю.'),
        point(form+'[name=threshold]', 'Проходной балл','Здесь задают порог сдачи. Рядом находятся число попыток, время и условие показа ошибок.'),
        point(form+'.questions .kind', 'Вопросы и баллы','Выберите тип вопроса и укажите баллы. Для закрытого вопроса отметьте правильный ответ.'),
        point(form+'.bank', 'Банк вопросов','Из списка можно взять готовый вопрос. Чтобы сохранить собственный, используйте «Сохранить в банк» в его карточке.'),
        point(form+'[type=submit]', 'Опубликовать тест','После публикации тест появится у учеников курса. Сохраните изменения, когда закончите редактирование.')
      ].filter(s=>visible(s.selector));
    }
    const reviewForm = ['#review.active .grade-form','#quizResults.active .journal-history form'].find(visible);
    if (reviewForm) return [
      point(reviewForm+' :is(select,input)', 'Оцените ответ','Выберите решение для практической работы или укажите баллы за открытые вопросы теста.'),
      point(reviewForm+' [type=submit]', 'Сохраните результат','Эта кнопка передаёт ученику результат проверки. Во время экскурсии решение остаётся в форме.')
    ];
    return [
      openTab('review','Откройте очередь проверки','Нажмите «Проверка», чтобы найти практические работы, ожидающие решения.'),
      section('review','#statusFilter','Отберите работы по статусу','Выберите «Ждут проверки» для новых ответов. В строке работы кнопка «Проверить» откроет материалы, оценку и комментарий.'),
      section('students','#studentsBox table thead','Посмотрите своих учеников','В таблице видны курс, прогресс, время просмотра видео и просроченные задания закреплённых учеников.', '#students h2'),
      openTab('quizzes','Перейдите к тестам','Нажмите «Тесты», чтобы увидеть свои тесты и конструктор.'),
      section('quizzes','#quizBox summary','Создайте тест','В конструкторе выбирают курс, добавляют вопросы из банка и настраивают попытки. Доступ к созданию появляется при наличии курса с закреплёнными учениками.', '#quizzes h2'),
      openTab('quizResults','Откройте журнал тестов','Нажмите «Журнал тестов», чтобы посмотреть результаты по ученикам.'),
      section('quizResults','#journalQuiz','Выберите тест','Для опубликованного теста журнал показывает, кто сдал, сколько баллов набрал и сколько попыток использовал.', '#quizResults h2'),
      section('quizResults','#journalRows [data-enrollment]','Разберите попытки','Когда ученик отправит ответы, нажмите «Открыть попытки» в его строке. В попытке можно разобрать ошибки и выставить баллы за свободный ответ.', '#quizResults h2')
    ];
  }

  function parentRoute() {
    const title = 'main h1';
    if (!visible('#childSelect')) return [
      point(title, 'Мои дети', 'Когда администратор свяжет ваш аккаунт с карточкой ребёнка, здесь появится его имя.'),
      point('#familyContent', 'Доступ к данным ребёнка', 'Список привязанных детей и сведения о доступе отображаются здесь. Если ребёнка нет в списке, обратитесь к администратору центра.', title)
    ];
    const steps = [
      {...point('#childSelect', 'Выберите ребёнка', 'Если к аккаунту привязаны несколько детей, выберите имя. Все разделы ниже относятся к выбранному ребёнку. Чтобы оставить текущий выбор, нажмите «Далее».',title), interactive:'change'},
      point('#familyProgress', 'Прогресс по курсам','Под каждым курсом указаны процент прохождения и количество завершённых уроков.',title),
      point('#familyAssignments', 'Задания ребёнка','Здесь можно прочитать условие, посмотреть статус, срок и оценку, если она выставлена.',title),
      point('#familyResults', 'Результаты тестов','Найдите название теста, номер попытки и баллы. Статус «На проверке» означает, что преподаватель ещё оценивает ответ.',title),
      point('#familyPayments','Оплаты и договоры','В карточке договора указаны оплаченная сумма, остаток и задолженность. Раскройте график или историю оплат, чтобы увидеть даты и суммы.',title)
    ];
    if (visible('[data-payment-schedule]')) {
      steps.push({...point('[data-payment-schedule]', 'График платежей',
        'Нажмите на строку «График платежей», чтобы свернуть или раскрыть даты, суммы и отметки об оплате.', title), interactive:true});
    }
    return steps;
  }
  const routes = {student: studentRoute, teacher: teacherRoute, parent: parentRoute};
  const labels = {student:'Кабинет ученика', teacher:'Кабинет преподавателя', parent:'Кабинет родителя'};
  launcher.onclick = () => runPlatformTour({steps:routes[role](), label:labels[role], returnTo:launcher});
})();
