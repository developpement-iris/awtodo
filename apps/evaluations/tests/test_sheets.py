from django.test import TestCase

from apps.accounts.models import Team, TeamMembership
from apps.common.models import AuditLogEntry
from apps.evaluations import catalog, services
from apps.evaluations.definitions import EvaluationPermissionError, EvaluationValidationError
from apps.evaluations.models import SheetQuestion
from apps.projects.models import Project, ProjectMembership
from apps.projects.services import get_project_permissions

from .factories import make_individual_project, make_team_project, make_user


class SheetLifecycleTests(TestCase):
    def setUp(self):
        self.data = make_team_project()
        self.manager = self.data["manager"]
        self.sheet = services.create_sheet(actor=self.manager, project=self.data["project"], title="Bilan v1")

    def _question(self, label):
        return services.sheet_questions(self.sheet).get(label=label)

    def test_creation_copies_the_catalog_with_conditions(self):
        copies = SheetQuestion.all_objects.filter(sheet=self.sheet)
        self.assertEqual(copies.count(), catalog.get_catalog(self.data["team"]).count())
        self.assertEqual(
            set(copies.values_list("section", flat=True)),
            {"besoin_metier", "besoin_projet", "developpement", "satisfaction_metier", "satisfaction_projet"},
        )
        presta = copies.get(label="Nom du prestataire")
        self.assertEqual(presta.condition_on.sheet_id, self.sheet.id)
        self.assertEqual(presta.condition_on.label, "Le projet a été réalisé")
        self.assertEqual(self.sheet.status, "soumise")
        self.assertEqual(self.sheet.team, self.data["team"])
        self.assertTrue(AuditLogEntry.objects.filter(project=self.data["project"], verb="created").exists())

    def test_catalog_changes_do_not_alter_existing_sheets(self):
        question = catalog.get_catalog(self.data["team"], section="satisfaction_metier").first()
        catalog.update_catalog_question(actor=self.data["team_admin"], question=question, label="Nouveau libellé")
        self.assertFalse(services.sheet_questions(self.sheet).filter(label="Nouveau libellé").exists())

    def test_empty_title_is_refused(self):
        with self.assertRaises(EvaluationValidationError):
            services.create_sheet(actor=self.manager, project=self.data["project"], title="  ")

    def test_project_member_cannot_create_nor_see(self):
        with self.assertRaises(EvaluationPermissionError):
            services.create_sheet(actor=self.data["member"], project=self.data["project"], title="X")
        self.assertFalse(services.can_manage_sheets(self.data["member"], self.sheet))
        with self.assertRaises(EvaluationPermissionError):
            services.list_sheets(actor=self.data["member"], project=self.data["project"])

    def test_team_admin_and_team_project_managers_handle_the_sheet(self):
        """Décision du 2026-12-07 : chefs de projet du groupe et admins du groupe."""
        self.assertTrue(services.can_manage_sheets(self.data["team_admin"], self.sheet))
        other_manager = make_user("autre-cp")
        TeamMembership.objects.create(team=self.data["team"], user=other_manager)
        other_project = Project.objects.create(name="Autre", team=self.data["team"])
        ProjectMembership.objects.create(project=other_project, user=other_manager, role="chef_de_projet")
        self.assertTrue(services.can_manage_sheets(other_manager, self.sheet))
        self.assertIn(self.sheet, list(services.list_sheets(actor=other_manager)))

    def test_library_hides_other_groups(self):
        other = make_team_project("Ailleurs")
        self.assertNotIn(self.sheet, list(services.list_sheets(actor=other["manager"])))
        self.assertEqual(services.handled_teams(other["manager"]), [other["team"]])

    def test_library_filters(self):
        services.reject_sheet(actor=self.manager, sheet=self.sheet, reason="Hors périmètre")
        kept = services.create_sheet(actor=self.manager, team=self.data["team"], title="Portail")
        self.assertEqual(list(services.list_sheets(actor=self.manager, statuses=["soumise"])), [kept])
        self.assertEqual(list(services.list_sheets(actor=self.manager, search="porta")), [kept])

    def test_custom_question_rules_by_section(self):
        question = services.add_sheet_question(
            actor=self.manager, sheet=self.sheet, section="satisfaction_metier", label="Spécifique ?",
            answer_type="oui_non",
        )
        self.assertIsNone(question.catalog_question)
        services.update_sheet_question(actor=self.manager, question=question, answer_type="note_5")
        question.refresh_from_db()
        self.assertEqual(question.answer_type, "note_5")
        services.archive_sheet_question(actor=self.manager, question=question)
        self.assertNotIn(question, list(services.sheet_questions(self.sheet)))
        with self.assertRaises(EvaluationValidationError):
            services.add_sheet_question(
                actor=self.manager, sheet=self.sheet, section="besoin_metier", label="Après coup",
                answer_type="texte_court",
            )

    def test_generic_question_is_locked(self):
        generic = services.sheet_questions(self.sheet, section="satisfaction_projet").first()
        with self.assertRaises(EvaluationValidationError):
            services.update_sheet_question(actor=self.manager, question=generic, label="Autre")
        with self.assertRaises(EvaluationValidationError):
            services.archive_sheet_question(actor=self.manager, question=generic)

    def test_generic_questions_can_be_reordered(self):
        first, second = list(services.sheet_questions(self.sheet, section="satisfaction_metier"))[:2]
        services.move_sheet_question(actor=self.manager, question=second, direction="up")
        self.assertEqual(services.sheet_questions(self.sheet, section="satisfaction_metier").first().pk, second.pk)
        self.assertNotEqual(first.pk, second.pk)

    def test_custom_question_can_depend_on_a_generic_one(self):
        root = self._question("Le projet a été réalisé")
        question = services.add_sheet_question(
            actor=self.manager, sheet=self.sheet, section="satisfaction_projet", label="Contrat signé ?",
            answer_type="oui_non", condition_on=root.id, condition_values=["Par un prestataire"],
        )
        self.assertEqual(question.condition_on, root)

    def test_condition_stays_in_its_section(self):
        root = self._question("Le projet a été réalisé")
        with self.assertRaises(EvaluationValidationError):
            services.add_sheet_question(
                actor=self.manager, sheet=self.sheet, section="developpement", label="X",
                answer_type="oui_non", condition_on=root.id, condition_values=["Mixte"],
            )

    def test_full_circuit(self):
        services.advance_sheet(actor=self.manager, sheet=self.sheet)
        self.assertEqual(self.sheet.status, "en_developpement")
        self.assertIsNone(services.public_path(self.sheet))
        services.advance_sheet(actor=self.manager, sheet=self.sheet)
        self.assertEqual(self.sheet.status, "en_satisfaction")
        self.assertEqual(services.public_path(self.sheet), f"/fiche/{self.sheet.public_token}")
        with self.assertRaises(EvaluationValidationError):
            services.add_sheet_question(
                actor=self.manager, sheet=self.sheet, section="satisfaction_metier", label="Tard",
                answer_type="oui_non",
            )
        token = self.sheet.public_token
        services.advance_sheet(actor=self.manager, sheet=self.sheet)
        self.assertEqual(self.sheet.status, "cloturee")
        self.assertIsNone(services.public_path(self.sheet))
        with self.assertRaises(EvaluationValidationError):
            services.advance_sheet(actor=self.manager, sheet=self.sheet)
        services.reopen_sheet(actor=self.manager, sheet=self.sheet)
        self.assertEqual(self.sheet.public_token, token)
        services.advance_sheet(actor=self.manager, sheet=self.sheet)
        services.archive_sheet(actor=self.manager, sheet=self.sheet)
        self.assertEqual(self.sheet.status, "archivee")

    def test_satisfaction_requires_a_metier_question(self):
        other = make_team_project("Vide")
        for question in catalog.get_catalog(other["team"], section="satisfaction_metier"):
            question.status = "archived"
            question.save()
        sheet = services.create_sheet(actor=other["manager"], project=other["project"], title="X")
        services.advance_sheet(actor=other["manager"], sheet=sheet)
        with self.assertRaises(EvaluationValidationError):
            services.advance_sheet(actor=other["manager"], sheet=sheet)
        sheet.refresh_from_db()
        self.assertEqual(sheet.status, "en_developpement")

    def test_reject_requires_a_reason_then_archives(self):
        with self.assertRaises(EvaluationValidationError):
            services.reject_sheet(actor=self.manager, sheet=self.sheet, reason=" ")
        services.reject_sheet(actor=self.manager, sheet=self.sheet, reason="Doublon")
        self.assertEqual(self.sheet.status, "rejetee")
        self.assertEqual(self.sheet.rejection_reason, "Doublon")
        services.archive_sheet(actor=self.manager, sheet=self.sheet)
        self.assertEqual(self.sheet.status, "archivee")

    def test_rotate_link_changes_token(self):
        services.advance_sheet(actor=self.manager, sheet=self.sheet)
        services.advance_sheet(actor=self.manager, sheet=self.sheet)
        token = self.sheet.public_token
        services.rotate_sheet_link(actor=self.manager, sheet=self.sheet)
        self.assertNotEqual(self.sheet.public_token, token)

    def test_internal_answers_are_saved_phase_by_phase(self):
        solution = self._question("Solution retenue")
        budget = self._question("Budget estimé")
        services.save_internal_evaluation(actor=self.manager, sheet=self.sheet, answers={str(budget.id): "10 k€"})
        services.save_internal_evaluation(
            actor=self.manager, sheet=self.sheet, answers={str(solution.id): "Une appli"}
        )
        answers = services.internal_answers(self.sheet)
        self.assertEqual(answers[str(budget.id)], "10 k€")
        self.assertEqual(answers[str(solution.id)], "Une appli")

    def test_project_permissions_expose_flags(self):
        perms = get_project_permissions(self.manager, self.data["project"])
        self.assertTrue(perms["can_manage_evaluations"])
        self.assertTrue(get_project_permissions(self.data["team_admin"], self.data["project"])["can_view_evaluations"])
        self.assertFalse(get_project_permissions(self.data["member"], self.data["project"])["can_view_evaluations"])


class TeamSheetTests(TestCase):
    def setUp(self):
        self.data = make_team_project()
        self.manager = self.data["manager"]
        self.sheet = services.create_sheet(actor=self.manager, team=self.data["team"], title="Demande")

    def test_team_sheet_has_no_project(self):
        self.assertIsNone(self.sheet.project)
        self.assertEqual(self.sheet.team, self.data["team"])
        self.assertTrue(services.can_manage_sheets(self.data["team_admin"], self.sheet))
        self.assertFalse(services.can_manage_sheets(self.data["member"], self.sheet))

    def test_member_cannot_create_for_the_team(self):
        with self.assertRaises(EvaluationPermissionError):
            services.create_sheet(actor=self.data["member"], team=self.data["team"], title="X")

    def test_link_to_a_project_of_the_same_group(self):
        services.link_project(actor=self.manager, sheet=self.sheet, project=self.data["project"])
        self.assertEqual(self.sheet.project, self.data["project"])
        self.assertIn(self.sheet, list(services.list_sheets(actor=self.manager, project=self.data["project"])))

    def test_link_refuses_a_project_of_another_group(self):
        other = make_team_project("Ailleurs")
        with self.assertRaises(EvaluationValidationError):
            services.link_project(actor=self.manager, sheet=self.sheet, project=other["project"])

    def test_create_project_from_sheet(self):
        project = services.create_project_from_sheet(actor=self.manager, sheet=self.sheet)
        self.assertEqual(project.name, "Demande")
        self.assertEqual(project.team, self.data["team"])
        self.assertTrue(
            ProjectMembership.objects.filter(project=project, user=self.manager, role="chef_de_projet").exists()
        )
        self.assertEqual(self.sheet.project, project)
        with self.assertRaises(EvaluationValidationError):
            services.create_project_from_sheet(actor=self.manager, sheet=self.sheet)


class ProjectFromSubmittedNeedTests(TestCase):
    def test_project_description_carries_the_need(self):
        data = make_team_project()
        identity = services.MetierIdentity(oid="oid-1", name="Claire Martin", email="c.martin@reparstores.com")
        catalog_questions = list(catalog.get_catalog(data["team"], section="besoin_metier"))
        values = {"texte_court": "Direction technique", "texte_long": "Un outil de suivi", "choix_unique": "Normale"}
        sheet = services.submit_need(
            identity=identity, team_id=str(data["team"].id), title="Suivi des interventions",
            answers={str(q.id): values[q.answer_type] for q in catalog_questions},
        )
        project = services.create_project_from_sheet(actor=data["manager"], sheet=sheet)
        self.assertIn("Créé depuis la fiche projet « Suivi des interventions », envoyée par Claire Martin", project.description)
        self.assertIn("Besoin exprimé par le métier :", project.description)
        first = catalog_questions[0]
        self.assertIn(f"- {first.label} : {values[first.answer_type]}", project.description)


class IndividualProjectSheetTests(TestCase):
    def test_project_without_group_uses_its_own_catalog(self):
        data = make_individual_project()
        sheet = services.create_sheet(actor=data["manager"], project=data["project"], title="Bilan")
        self.assertIsNone(sheet.team)
        self.assertTrue(services.can_manage_sheets(data["manager"], sheet))
        self.assertTrue(services.sheet_questions(sheet, section="besoin_projet").exists())
        self.assertIn(sheet, list(services.list_sheets(actor=data["manager"])))

    def test_seed_is_per_section(self):
        team = Team.objects.create(name="Neuf")
        for question in catalog.get_catalog(team, section="developpement"):
            question.status = "archived"
            question.save()
        before = catalog.get_catalog(team, include_archived=True).count()
        catalog.seed_default_catalog(team)
        self.assertEqual(catalog.get_catalog(team, include_archived=True).count(), before)
