"""Jalons d'un projet (session du 2026-12-01) : des dates clés nommées,
saisies par le chef de projet et marquées sur la feuille de route."""

import datetime

from rest_framework.test import APITestCase

from apps.accounts.models import User
from apps.common.models import AuditLogEntry

from .. import services
from ..models import Project, ProjectMembership, ProjectMilestone

D = datetime.date


class ProjectMilestoneServiceTests(APITestCase):
    def setUp(self):
        self.manager = User.objects.create_user(username="jalons-cdp")
        self.member = User.objects.create_user(username="jalons-membre")
        self.project = Project.objects.create(name="Projet jalons")
        ProjectMembership.objects.create(project=self.project, user=self.manager, role="chef_de_projet")
        ProjectMembership.objects.create(project=self.project, user=self.member, role="membre")

    def save(self, milestones, actor=None):
        return services.save_project_milestones(
            actor=actor or self.manager, project=self.project, milestones=milestones
        )

    def test_sorted_by_date_and_same_day_allowed(self):
        self.save(
            [
                {"name": "Mise en production", "date": D(2027, 3, 1)},
                {"name": "Comité", "date": D(2027, 1, 15)},
                {"name": "Démo", "date": D(2027, 1, 15)},
            ]
        )
        self.assertEqual(
            [m.name for m in services.active_milestones(self.project)], ["Comité", "Démo", "Mise en production"]
        )

    def test_update_rename_and_archive(self):
        comite, prod = self.save([{"name": "Comité", "date": D(2027, 1, 15)}, {"name": "Prod", "date": D(2027, 3, 1)}])
        self.save([{"id": prod.id, "name": "Mise en production", "date": D(2027, 3, 8)}])
        self.assertEqual(
            [(m.name, m.date) for m in services.active_milestones(self.project)],
            [("Mise en production", D(2027, 3, 8))],
        )
        # Archivé, jamais supprimé.
        self.assertEqual(ProjectMilestone.all_objects.get(id=comite.id).status, "archived")

    def test_validation(self):
        with self.assertRaises(services.ProjectValidationError):
            self.save([{"name": "  ", "date": D(2027, 1, 15)}])
        with self.assertRaises(services.ProjectValidationError):
            self.save([{"name": "Sans date", "date": None}])
        with self.assertRaises(services.ProjectValidationError):
            self.save([{"id": "00000000-0000-0000-0000-000000000000", "name": "X", "date": D(2027, 1, 15)}])

    def test_member_cannot_edit_milestones(self):
        with self.assertRaises(services.ProjectPermissionError):
            self.save([{"name": "Comité", "date": D(2027, 1, 15)}], actor=self.member)

    def test_changes_are_audited(self):
        self.save([{"name": "Comité", "date": D(2027, 1, 15)}])
        entry = AuditLogEntry.objects.get(project=self.project, verb="milestones_updated")
        self.assertIn("Comité (15/01/2027)", entry.new_value)


class ProjectMilestoneApiTests(APITestCase):
    def setUp(self):
        self.manager = User.objects.create_user(username="jalons-cdp-api")
        self.member = User.objects.create_user(username="jalons-membre-api")
        self.project = Project.objects.create(name="Projet API jalons")
        ProjectMembership.objects.create(project=self.project, user=self.manager, role="chef_de_projet")
        ProjectMembership.objects.create(project=self.project, user=self.member, role="membre")
        self.url = f"/api/v1/projects/{self.project.id}/milestones/"

    def test_manager_saves_milestones_and_reads_them_back(self):
        self.client.force_authenticate(self.manager)
        response = self.client.put(
            self.url, {"milestones": [{"name": "Comité", "date": "2027-01-15"}]}, format="json"
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["milestones"][0]["name"], "Comité")
        listed = self.client.get("/api/v1/projects/")
        row = next(p for p in listed.data if p["id"] == str(self.project.id))
        self.assertEqual(row["milestones"][0]["date"], "2027-01-15")

    def test_member_is_refused(self):
        self.client.force_authenticate(self.member)
        response = self.client.put(self.url, {"milestones": []}, format="json")
        self.assertEqual(response.status_code, 403)

    def test_invalid_payload(self):
        self.client.force_authenticate(self.manager)
        response = self.client.put(self.url, {"milestones": [{"name": "A"}]}, format="json")
        self.assertEqual(response.status_code, 400)
