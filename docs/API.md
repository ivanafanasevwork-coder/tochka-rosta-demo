# REST API

Все адреса начинаются с `/api/`. Обмен в JSON, загрузка файлов — `multipart/form-data`.

**Авторизация.** Сессия (cookie). Перед первым запросом вызовите `GET auth/csrf`. Во всех запросах, кроме GET, передавайте заголовок `X-CSRFToken` со значением cookie `csrftoken`.

**Ошибки:**
- `400` — неверные данные, в ответе `{"поле": "что не так"}` или `{"detail": "..."}`;
- `401/403` — нет входа или прав;
- `404` — объекта нет **или он чужой** (намеренно не различаются);
- `429` — слишком много попыток входа.

## Вход
| Метод | Адрес | Кто | Что делает |
|---|---|---|---|
| GET | `auth/csrf` | все | выдаёт cookie `csrftoken` |
| POST | `auth/login` | все | `{username, password}` → пользователь. Не больше 10 попыток в минуту на логин |
| POST | `auth/logout` | вошедший | выход |
| GET | `auth/me` | вошедший | текущий пользователь и роль |

## Администратор (роли admin и superadmin)
| Метод | Адрес | Что делает |
|---|---|---|
| GET, POST | `admin/users` | список (`?role=`) и создание `{username, password, role, first_name, last_name, email, phone}`. Администраторов создаёт только superadmin |
| PATCH | `admin/users/{id}` | `is_active` (блокировка завершает сеансы), `password` (смена завершает сеансы), ФИО и контакты |
| POST | `admin/users/{id}/revoke-sessions` | завершить все сеансы пользователя |
| GET, POST | `admin/groups` | группы `{name, teacher}` |
| GET | `admin/audit` | журнал действий сотрудников (последние 200) |
| GET, POST | `admin/courses` | курсы `{title, direction, description, access_mode: all/sequential/schedule}` |
| GET, PATCH | `admin/courses/{id}` | дерево курса и правка |
| POST | `admin/courses/{id}/publish` | опубликовать, версия +1 |
| POST | `admin/courses/{id}/modules` | модуль `{title}` |
| POST | `admin/modules/{id}/lessons` | урок `{title, body, video_url, video_duration, opens_at}` |
| PATCH, DELETE | `admin/lessons/{id}` | правка; удаление (урок с результатами уходит в архив) |
| POST | `admin/lessons/{id}/assignments` | задание `{title, description, max_score, due_days}` |
| GET, POST | `admin/enrollments` | зачисление `{student, course, teacher, group, days}` |
| PATCH | `admin/enrollments/{id}` | `extend_days`, `status: active/suspended/finished`, `teacher` |

## Ученик
| Метод | Адрес | Что делает |
|---|---|---|
| GET | `student/quizzes` | тесты своего преподавателя на доступных курсах, вопросы и история своих попыток |
| POST | `student/quizzes/{id}/start` | `{number}` создаёт или продолжает текущую попытку. Возвращает сохранённую подборку вопросов без ключей и серверный срок окончания `deadline` |
| POST | `student/quizzes/{id}/attempts` | `{number, answers}`. Для нового теста ответы идут в порядке полученной подборки: строки для одиночного выбора, числа и текста, массивы строк для остальных типов. Для старого теста сохраняется формат индексов с 0 |
| GET | `student/dashboard` | курсы с прогрессом и «продолжить обучение», ближайшие задания, комментарии, все работы |
| GET | `student/courses/{id}` | структура курса с отметками «открыт» и «пройден» |
| GET | `lessons/{id}` | урок, задания, свои работы с историей, место остановки видео. Закрытый урок → 403 |
| POST | `lessons/{id}/progress` | `{position, segments: [[от, до], ...], duration}` — события плеера |
| POST | `lessons/{id}/complete` | отметить изученным урок без видео |
| POST | `assignments/{id}/draft` | `{text}` — черновик, статус «Выполняется» |
| POST | `assignments/{id}/submit` | multipart: `text`, `files` (до 10) — новая версия работы |

## Работы и файлы (ученик, его преподаватель, администратор)
| Метод | Адрес | Что делает |
|---|---|---|
| GET | `submissions/{id}` | работа со всеми версиями и проверками |
| POST | `submissions/{id}/take` | преподаватель взял в проверку → «На проверке» |
| POST | `submissions/{id}/review` | `{decision: accepted/needs_work/rejected, score, comment}`. Для доработки комментарий обязателен |
| GET | `files/{id}` | файл из работы, только при доступе к работе |

## Преподаватель
| Метод | Адрес | Что делает |
|---|---|---|
| GET | `teacher/queue?status=pending/needs_work/accepted/all` | работы своих учеников |
| GET | `teacher/quizzes` | доступные курсы и опубликованные преподавателем тесты |
| GET | `teacher/quizzes/{id}/results` | журнал своего теста по закреплённым ученикам курса. Для каждого ученика возвращает лучший балл, число попыток и признак сдачи |
| GET | `teacher/quizzes/{id}/history?enrollment={id}` | вопросы, ключи и ответы в каждой попытке ученика. Идентификатор зачисления берётся из строки журнала. Доступен автору теста для закреплённого за ним ученика на этом курсе |
| POST | `teacher/quizzes` | публикация теста. Поля `course, module, title, pass_percent, max_attempts, settings, questions`. Модуль необязателен. Настройки включают `minutes, draw, shuffle_questions, shuffle_answers, feedback`. Варианты обратной связи: `never, after_attempt, after_finish` |
| POST | `teacher/question-bank` | сохранить вопрос в личный банк. Поля `kind, text, points`, варианты и ключ зависят от типа. Для изображения передаётся HTTPS-ссылка, для соответствий — левые части `prompts`, варианты справа и ключ в порядке левых частей |
| POST | `teacher/attempts/{id}/review` | `{scores: [...]} ` — ручные баллы в порядке открытых вопросов. Доступно преподавателю ученика для собственной попытки теста в статусе `pending` |
| GET | `teacher/students` | свои ученики: последний вход, прогресс, минуты видео, просрочки |

## CRM: клиенты, договоры, оплаты
Только суперадминистратор и администратор. Преподавателю и ученику отвечает 403 (п. 5 ТЗ: преподаватель не видит клиентскую базу и финансы). Суммы в рублях, даты в формате `ГГГГ-ММ-ДД`.

| Метод | Адрес | Что делает |
|---|---|---|
| GET | `crm/clients?q=&status=&debt=1&manager=` | список клиентов: статус, источник, курсы, к оплате, оплачено, просроченный долг. `q` ищет по ФИО, телефону, почте и организации |
| POST | `crm/clients` | новый клиент `{last_name, first_name, middle_name, phone, email, source, notes, consent_pd}`. Нужен телефон или почта |
| GET, PATCH | `crm/clients/{id}` | карточка: все поля, учётная запись, договоры с графиком и платежами, обучение с прогрессом, история. PATCH меняет поля и статус, ФИО и контакты копируются в учётную запись ученика |
| POST | `crm/clients/{id}/account` | создать ученику логин `{username, password}` |
| POST | `crm/clients/{id}/events` | запись в историю `{kind: note/call/meeting/message, text}` |
| GET, POST | `crm/organizations` | организации-плательщики `{name, inn, kpp, contact_name, phone, email}`. ИНН — 10 или 12 цифр |
| GET, POST | `crm/promocodes` | промокоды `{code, percent или amount, valid_until, max_uses}` |
| PATCH | `crm/promocodes/{id}` | `{is_active}` |
| POST | `crm/contracts` | договор `{client, course, signed_at, payer: client/organization, organization, promo, discount, installments: 1–12, first_due}`. Цена берётся из курса и фиксируется в договоре, график строится помесячно |
| PATCH | `crm/contracts/{id}` | `{status: draft/active/done/terminated, comment}` |
| POST | `crm/contracts/{id}/payments` | оплата или возврат `{kind: payment/refund, amount, method: online/card/invoice/cash, paid_at, external_id, comment}`. Повтор с тем же `external_id` возвращает `duplicate: true` и ничего не добавляет. Оплата не больше остатка, возврат не больше оплаченного и только с причиной |
| POST | `crm/contracts/{id}/enroll` | зачислить по договору `{teacher, group, days}`. Без оплаты отвечает 400 с `need_confirm`, повтор с `force: true` зачисляет и пишет это в журнал |
| GET | `crm/payments?from=&to=&kind=&method=` | журнал платежей и итоги за период |
| GET | `crm/summary` | поступления за месяц, долги и должники, ожидаемые платежи на 30 дней, продажи по курсам, клиенты по статусам |
| GET | `crm/export?kind=clients/payments` | данные для CSV. Клиентскую базу выгружает только суперадминистратор. Каждая выгрузка пишется в журнал действий |
| POST | `crm/clients/{id}/guardians` | администратор привязывает или отвязывает родителя: `{parent: id, action: link/unlink}` |
| GET | `parent/children` | список связанных с вошедшим родителем детских карточек CRM |
| GET | `parent/children/{id}` | прогресс, задания, результаты попыток в тестах и финансовая сводка одного ребёнка. Возвращает 404 для чужой или взрослой карточки |
| GET | `student/payments` | ученик: свои договоры, график и платежи (без служебных полей) |

**Как считается долг.** Оплачено = платежи − возвраты. Просроченный долг = сумма строк графика со сроком до сегодня − оплачено (не меньше нуля). У расторгнутых договоров и черновиков долга нет.
