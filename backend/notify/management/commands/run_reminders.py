from django.core.management.base import BaseCommand

from notify.reminders import run


class Command(BaseCommand):
    help = 'Напоминания отстающим, о конце доступа и платежах, сводка преподавателям. Запускать раз в день.'

    def handle(self, *args, **options):
        sent = run()
        self.stdout.write('Отправлено: ' + ', '.join(f'{k} — {v}' for k, v in sent.items()))
