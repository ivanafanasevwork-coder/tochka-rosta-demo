"""Published questions are immutable. Each started attempt stores its own drawn paper."""
import math
import random
from decimal import Decimal, InvalidOperation
from urllib.parse import urlsplit

from django.utils import timezone
from rest_framework.exceptions import ValidationError

KINDS = ('single', 'multiple', 'boolean', 'match', 'order', 'number', 'text', 'image')


def fail(message):
    raise ValidationError({'detail': message})


def bounded(value, low, high, label):
    if type(value) is not int or not low <= value <= high:
        fail(f'{label}: укажите целое число от {low} до {high}.')
    return value


def string(value, limit=1000):
    if not isinstance(value, str) or not 0 < len(value.strip()) <= limit:
        fail(f'Введите текст длиной от 1 до {limit} символов.')
    return value.strip()


def lines(value):
    if not isinstance(value, list) or not 2 <= len(value) <= 16:
        fail('Требуется от 2 до 16 вариантов.')
    values = [string(v, 500) for v in value]
    if len(set(values)) != len(values):
        fail('Варианты должны различаться.')
    return values


def numeric(value):
    try:
        number = Decimal(string(value, 80).replace(',', '.'))
        if number.is_finite():
            return number
    except InvalidOperation:
        pass
    fail('Введите конечное число.')


def question(item):
    if not isinstance(item, dict) or item.get('kind') not in KINDS:
        fail('Выберите тип вопроса.')
    kind = item['kind']
    q = dict(kind=kind, text=string(item.get('text')), points=bounded(item.get('points'), 1, 100, 'Баллы'))
    key = item.get('correct')
    if kind == 'text':
        return q
    if kind == 'number':
        numeric(key)
        q['correct'] = key.strip()
        return q
    choices = ['Верно', 'Неверно'] if kind == 'boolean' else lines(item.get('choices'))
    q['choices'] = choices
    if kind == 'match':
        q['prompts'] = lines(item.get('prompts'))
        if len(q['prompts']) != len(choices):
            fail('Для каждой строки соответствия нужна пара.')
    if kind == 'image':
        url = string(item.get('image'), 2000)
        try:
            parsed = urlsplit(url)
            valid = parsed.scheme == 'https' and bool(parsed.hostname)
        except ValueError:
            valid = False
        if not valid:
            fail('Укажите HTTPS-ссылку на изображение.')
        q['image'] = url
    q['correct'] = answer(q, key)
    return q


def answer(q, value):
    kind = q['kind']
    if kind == 'text':
        return string(value, 5000)
    if kind == 'number':
        numeric(value)
        return value.strip()
    choices = q['choices']
    if kind in ('single', 'boolean', 'image'):
        if value not in choices:
            fail('Выберите ответ из списка.')
        return value
    if not isinstance(value, list) or not value or any(type(v) is not str or v not in choices for v in value):
        fail('Проверьте варианты ответа.')
    if len(value) != len(set(value)) or (kind != 'multiple' and len(value) != len(choices)):
        fail('Используйте каждый вариант один раз.')
    return sorted(value) if kind == 'multiple' else value


def settings(data, count):
    if not isinstance(data, dict):
        fail('Некорректные настройки.')
    feedback = data.get('feedback', 'never')
    if feedback not in ('never', 'after_attempt', 'after_finish'):
        fail('Выберите правило показа ошибок.')
    for key in ('shuffle_questions', 'shuffle_answers'):
        if type(data.get(key, False)) is not bool:
            fail('Некорректный параметр перемешивания.')
    return dict(minutes=bounded(data.get('minutes', 0), 0, 240, 'Минуты'),
                draw=bounded(data.get('draw', count), 1, count, 'Вопросов в попытке'),
                shuffle_questions=data.get('shuffle_questions', False),
                shuffle_answers=data.get('shuffle_answers', False), feedback=feedback)


def draw(quiz):
    rng = random.SystemRandom()
    opts = quiz.settings
    indices = rng.sample(range(len(quiz.questions)), opts['draw'])
    if not opts['shuffle_questions']:
        indices.sort()
    paper = []
    for index in indices:
        q = dict(quiz.questions[index])
        if 'choices' in q:
            # Order and matching tasks must never reveal the key through their initial order.
            choices = sorted(q['choices']) if q['kind'] in ('match', 'order') else list(q['choices'])
            if opts['shuffle_answers'] or q['kind'] in ('match', 'order'):
                rng.shuffle(choices)
            q['choices'] = choices
        paper.append(q)
    return paper


def grade(q, response):
    if q['kind'] == 'text':
        return None
    correct = numeric(response) == numeric(q['correct']) if q['kind'] == 'number' else response == q['correct']
    return q['points'] if correct else 0


def state(a):
    if a.state == 'active' and a.deadline and a.deadline <= timezone.now():
        return 'expired'
    return a.state


def summary(a):
    status = state(a)
    possible = sum(q['points'] for q in a.paper)
    earned = sum(m or 0 for m in a.marks)
    return dict(id=a.pk, number=a.number, state=status, passed=a.passed, correct_count=a.correct_count,
                total=len(a.paper), earned=earned, possible=possible,
                percent=math.floor(earned * 100 / possible), submitted_at=a.submitted_at.isoformat())


def detail(a):
    return dict(summary(a), paper=a.paper, answers=a.answers, marks=a.marks)


def public_paper(a):
    return dict(number=a.number, deadline=a.deadline.isoformat() if a.deadline else None,
                questions=[{k: v for k, v in q.items() if k != 'correct'} for q in a.paper])
