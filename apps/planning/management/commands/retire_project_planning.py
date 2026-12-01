from django.core.management.base import BaseCommand

from apps.planning.services import retire_project_planning


class Command(BaseCommand):
    help = (
        "Annule toutes les entrées du planning projet (onglet retiré le 2026-12-01) "
        "et retire leurs copies des agendas Outlook des assignés. Sans suppression en base."
    )

    def handle(self, *args, **options):
        count = retire_project_planning()
        self.stdout.write(self.style.SUCCESS(f"{count} entrée(s) du planning projet annulée(s)."))
