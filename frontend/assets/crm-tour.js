// The tour navigates with the same tabs as the CRM. Only explicitly marked controls
// can receive clicks through the spotlight. No step submits a form.
(() => {
  const launcher = document.getElementById('startCrmTour');
  const step = (page, selector, title, text, interactive = false) => ({page, selector, title, text, interactive});
  const overview = [
    step(null, 'nav [data-tab="clients"]', 'Откройте клиентов', 'Нажмите подсвеченную вкладку «Клиенты». Здесь находятся заявки, контакты и договоры.', true),
    step('clients', '[data-segment="child"]', 'Переключитесь на детей', 'Нажмите «Дети», чтобы увидеть детские карточки. Соседняя кнопка возвращает список взрослых.', true),
    step('clients', '#toggleNewClient', 'Откройте форму клиента', 'Эта кнопка раскрывает форму для выбранной возрастной группы. Нажмите её или перейдите дальше.', true),
    step('clients', '#newClientForm [name="last_name"]', 'Данные нового клиента', 'Здесь начинается карточка. При оформлении заполните фамилию, имя и контакт, затем укажите полученное согласие. Для обучения достаточно нажать «Далее».'),
    step('clients', '#clientFilters [name="q"]', 'Найдите существующего клиента', 'В этой строке ищут по ФИО, телефону или почте. В результатах нажмите строку клиента, чтобы открыть его карточку. В карточке доступен отдельный маршрут со стрелками.'),
    step(null, 'nav [data-tab="finance"]', 'Перейдите к оплатам', 'Нажмите «Оплаты», чтобы посмотреть поступления, должников и журнал платежей.', true),
    step('finance', '#payFilters [name="from"]', 'Задайте период отчёта', 'Выберите начальную и конечную даты, затем нажмите «Показать». Рядом с фильтрами находится выгрузка CSV. Платёж или возврат вносится в договоре клиента.'),
    step('users', '#userForm [name="role"]', 'Выберите роль пользователя', 'При создании аккаунта здесь выбирают роль. Для доступа родителя создайте аккаунт «Родитель», затем свяжите его с ребёнком в карточке клиента.'),
    step('groups', '#groupForm [name="teacher"]', 'Назначьте преподавателя группы', 'Здесь выбирают преподавателя новой группы. После создания группу можно указать при зачислении.'),
    step('courses', 'nav [data-tab="courses"]', 'Подготовьте курс', 'Во вкладке «Курсы» откройте конструктор, добавьте модули и уроки, затем опубликуйте курс.'),
    step('enroll', '#enrollForm [name="course"]', 'Зачислите ученика', 'В этой форме выберите ученика, опубликованный курс, преподавателя или группу и срок доступа. Ниже можно продлить действующее зачисление.'),
    step('audit', '#audit h2', 'Проверьте историю действий', 'В журнале видно, кто и когда выполнил операцию. Чтобы повторить маршрут, снова нажмите «Обучение со стрелками».')
  ];
  const clientCard = [
    step('clients', '#clientCard .client-head h2', 'Карточка клиента', 'Здесь указаны имя и контакты выбранного клиента. Сводка под именем показывает стоимость договоров, оплаты и просроченный долг.'),
    step('clients', '#clientStatus', 'Статус работы с клиентом', 'Здесь сотрудник меняет этап работы с заявкой. Во время экскурсии переключатель служит ориентиром.'),
    step('clients', '#clientEdit [name="phone"]', 'Контактные данные', 'Здесь можно уточнить телефон. В этом же блоке редактируются данные клиента и сохраняются изменения.'),
    step('clients', '#guardianForm select', 'Доступ родителя', 'Выберите ранее созданный аккаунт родителя и нажмите «Открыть доступ», когда нужно связать его с этим ребёнком.'),
    step('clients', '#eventForm', 'История общения', 'В этой форме добавляют запись о звонке, встрече или другом событии.'),
    step('clients', '#contractForm [name="course"]', 'Договор и оплата', 'Здесь выбирают курс для нового договора. В блоке выше отображаются уже оформленные договоры с платежами и зачислением.')
  ];

  launcher.onclick = () => {
    if (document.querySelector('.crm-tour')) return;
    const onCard = document.querySelector('#clients.active #clientCard:not([hidden])');
    const returnTo = document.activeElement?.id === 'startCardTour' ? document.activeElement : launcher;
    const staffRoute = () => [...document.querySelectorAll('.crm-nav [data-tab]:not([hidden])')].map(button => {
      const tab = button.dataset.tab;
      const settings = staffSections[tab];
      return step(tab, 'nav [data-tab="' + tab + '"]', button.textContent.trim(),
        settings ? settings[1] + (crmCan(tab, true) ? ' Вы можете вносить изменения.' : ' Вам доступен просмотр.') : 'Здесь собраны показатели центра.');
    });
    const steps = onCard ? clientCard.filter(s => document.querySelector(s.selector)?.getClientRects().length)
      : crmMe.role === 'employee' ? staffRoute() : overview;
    const form = document.getElementById('newClientForm');
    const initiallyHidden = form.hidden;
    runPlatformTour({steps, label:onCard ? 'Карточка клиента' : 'Обучение в CRM', returnTo,
      beforeStep(s) {
        if (s.selector.startsWith('#newClientForm') && form.hidden) document.getElementById('toggleNewClient').click();
      },
      onFinish() {if (initiallyHidden) form.hidden = true;}
    });
  };
})();
