from django.db import migrations


def seed(apps, schema_editor):
    """Rendue inerte le 2026-12-07 : le catalogue par défaut porte désormais
    des sections plus longues que la colonne de 0001 (10 caractères), ce qui
    échouerait sur une base PostgreSQL neuve. L'amorçage des portées
    existantes se fait dans 0003, une fois la colonne élargie. Sur les bases
    où 0002 avait déjà tourné, rien ne change."""


class Migration(migrations.Migration):
    dependencies = [("evaluations", "0001_initial")]
    operations = [migrations.RunPython(seed, migrations.RunPython.noop)]
