"""Retrait du planning projet (session du 2026-12-01) : la commande annule
les entrées encore actives et retire leurs copies Outlook."""

from io import StringIO
from unittest.mock import patch

from django.core.management import call_command
from django.test import TestCase

from apps.accounts.models import User
from apps.communication.models import O365Connection
from apps.planning.models import ProjectPlanningEntry, ProjectPlanningEntryOutlookSync
from apps.projects.models import Project


class RetireProjectPlanningTests(TestCase):
    def setUp(self):
        self.project = Project.objects.create(name="P", project_type="collaboratif")
        self.alice = User.objects.create_user(
            username="alice", email="alice@reparstores.com", outlook_calendar_sync_enabled=True
        )
        O365Connection.objects.create(
            organisation=self.alice.organisation,
            tenant_id="t",
            client_id="c",
            client_secret="s",
            is_enabled=True,
        )
        self.entry = ProjectPlanningEntry.objects.create(
            project=self.project,
            title="Revue",
            start="2026-10-10T09:00:00+02:00",
            end="2026-10-10T10:00:00+02:00",
        )
        self.entry.assignees.add(self.alice)
        ProjectPlanningEntryOutlookSync.objects.create(entry=self.entry, user=self.alice, outlook_event_id="graph-1")
        self.cancelled = ProjectPlanningEntry.objects.create(
            project=self.project,
            title="Déjà annulée",
            start="2026-10-11T09:00:00+02:00",
            end="2026-10-11T10:00:00+02:00",
            status="annule",
        )

    @patch("apps.planning.tasks.delete_graph_event")
    def test_cancels_active_entries_and_removes_outlook_copies(self, mock_delete):
        out = StringIO()
        with self.captureOnCommitCallbacks(execute=True):
            call_command("retire_project_planning", stdout=out)

        self.assertIn("1 entrée", out.getvalue())
        self.entry.refresh_from_db()
        self.assertEqual(self.entry.status, "annule")
        mock_delete.assert_called_once()
        self.assertTrue(ProjectPlanningEntry.all_objects.filter(id=self.cancelled.id).exists())

    @patch("apps.planning.tasks.delete_graph_event")
    def test_second_run_does_nothing(self, mock_delete):
        with self.captureOnCommitCallbacks(execute=True):
            call_command("retire_project_planning", stdout=StringIO())
        mock_delete.reset_mock()
        out = StringIO()
        with self.captureOnCommitCallbacks(execute=True):
            call_command("retire_project_planning", stdout=out)
        self.assertIn("0 entrée", out.getvalue())
        mock_delete.assert_not_called()
