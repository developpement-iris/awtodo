from unittest import mock

from django.core.cache import cache
from rest_framework.test import APITestCase

from apps.accounts.models import User
from apps.accounts.sso import MicrosoftTokenError
from apps.evaluations import catalog, services
from apps.evaluations.models import Answer, ClientResponse, EvaluationSheet
from apps.evaluations.throttles import EvaluationSubmitThrottle

from .factories import make_team_project

BASE = "/api/v1/evaluations/public"
CLAIMS = {"oid": "oid-martin", "name": "Claire Martin", "preferred_username": "c.martin@reparstores.com"}


def fake_verify(token):
    if token == "invalide":
        raise MicrosoftTokenError("Jeton Microsoft invalide.")
    if token == "autre":
        return {"oid": "oid-durand", "name": "Paul Durand", "email": "p.durand@reparstores.com"}
    return CLAIMS


@mock.patch("apps.evaluations.views.verify_microsoft_id_token", side_effect=fake_verify)
class PublicNeedTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.data = make_team_project()
        self.team = self.data["team"]
        self.questions = list(catalog.get_catalog(self.team, section="besoin_metier"))

    def _headers(self, token="jeton"):
        return {"HTTP_X_MICROSOFT_ID_TOKEN": token}

    def _answers(self):
        values = {"texte_court": "Direction technique", "texte_long": "Un outil", "choix_unique": "Normale"}
        return {str(q.id): values[q.answer_type] for q in self.questions}

    def _submit(self, **overrides):
        body = {"team": str(self.team.id), "title": "Suivi des interventions", "answers": self._answers()}
        body.update(overrides)
        return self.client.post(f"{BASE}/need/", body, format="json", **self._headers())

    def test_token_is_required(self, _verify):
        self.assertEqual(self.client.get(f"{BASE}/need-form/").status_code, 401)
        r = self.client.get(f"{BASE}/need-form/", **self._headers("invalide"))
        self.assertEqual(r.status_code, 401)

    def test_form_lists_groups_then_need_fields(self, _verify):
        r = self.client.get(f"{BASE}/need-form/", **self._headers())
        self.assertEqual(r.status_code, 200)
        self.assertIn(str(self.team.id), [t["id"] for t in r.data["teams"]])
        self.assertEqual(r.data["questions"], [])
        r = self.client.get(f"{BASE}/need-form/?team={self.team.id}", **self._headers())
        self.assertEqual({q["id"] for q in r.data["questions"]}, {str(q.id) for q in self.questions})

    def test_submit_creates_a_sheet_without_any_account(self, _verify):
        users_before = User.objects.count()
        r = self._submit()
        self.assertEqual(r.status_code, 201)
        self.assertEqual(User.objects.count(), users_before)
        sheet = EvaluationSheet.all_objects.get(pk=r.data["id"])
        self.assertEqual(sheet.status, "soumise")
        self.assertEqual(sheet.team, self.team)
        self.assertIsNone(sheet.project)
        self.assertEqual(sheet.submitted_by_name, "Claire Martin")
        self.assertEqual(sheet.submitted_by_email, "c.martin@reparstores.com")
        response = ClientResponse.all_objects.get(sheet=sheet, phase="besoin")
        self.assertEqual(Answer.objects.filter(client_response=response).count(), len(self.questions))

    def test_required_need_field_is_enforced(self, _verify):
        answers = self._answers()
        required = next(q for q in self.questions if q.required)
        answers.pop(str(required.id))
        r = self._submit(answers=answers)
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.data["question"], str(required.id))

    def test_unknown_group_is_refused(self, _verify):
        self.assertEqual(self._submit(team="00000000-0000-0000-0000-000000000000").status_code, 400)

    def test_mine_lists_only_own_sheets(self, _verify):
        self._submit()
        r = self.client.get(f"{BASE}/mine/", **self._headers())
        self.assertEqual([s["title"] for s in r.data], ["Suivi des interventions"])
        self.assertEqual(r.data[0]["status_label"], "Soumise")
        self.assertEqual(self.client.get(f"{BASE}/mine/", **self._headers("autre")).data, [])

    def test_submission_is_throttled_per_token(self, _verify):
        with mock.patch.object(EvaluationSubmitThrottle, "THROTTLE_RATES", {"evaluation_submit": "2/hour"}):
            self.assertEqual(self._submit().status_code, 201)
            self.assertEqual(self._submit().status_code, 201)
            self.assertEqual(self._submit().status_code, 429)
            other = self.client.post(
                f"{BASE}/need/", {"team": str(self.team.id), "title": "X", "answers": self._answers()},
                format="json", **self._headers("autre"),
            )
            self.assertEqual(other.status_code, 201)


@mock.patch("apps.evaluations.views.verify_microsoft_id_token", side_effect=fake_verify)
class PublicSatisfactionTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.data = make_team_project()
        manager = self.data["manager"]
        self.sheet = services.create_sheet(actor=manager, project=self.data["project"], title="Bilan")
        services.advance_sheet(actor=manager, sheet=self.sheet)
        services.advance_sheet(actor=manager, sheet=self.sheet)
        self.url = f"{BASE}/satisfaction/{self.sheet.public_token}/"
        self.questions = list(services.sheet_questions(self.sheet, section="satisfaction_metier"))

    def _answers(self, note=4):
        values = {"note_5": note, "nps_10": 9, "oui_non": "oui", "texte_long": "Très bien"}
        return {str(q.id): values[q.answer_type] for q in self.questions}

    def _submit(self, token="jeton", answers=None):
        answers = self._answers() if answers is None else answers
        return self.client.post(self.url, {"answers": answers}, format="json", HTTP_X_MICROSOFT_ID_TOKEN=token)

    def test_get_exposes_only_metier_satisfaction_fields(self, _verify):
        r = self.client.get(self.url, HTTP_X_MICROSOFT_ID_TOKEN="jeton")
        self.assertEqual(r.status_code, 200)
        self.assertEqual({q["id"] for q in r.data["questions"]}, {str(q.id) for q in self.questions})
        self.assertEqual(r.data["project_name"], self.data["project"].name)
        self.assertEqual(r.data["answers"], {})

    def test_token_is_required(self, _verify):
        self.assertEqual(self.client.get(self.url).status_code, 401)

    def test_unknown_link_is_404(self, _verify):
        r = self.client.get(f"{BASE}/satisfaction/inconnu/", HTTP_X_MICROSOFT_ID_TOKEN="jeton")
        self.assertEqual(r.status_code, 404)

    def test_one_response_per_person_replaced_on_resubmit(self, _verify):
        self.assertEqual(self._submit().status_code, 201)
        self.assertEqual(self._submit(answers=self._answers(note=2)).status_code, 201)
        self.assertEqual(self._submit(token="autre").status_code, 201)
        responses = ClientResponse.all_objects.filter(sheet=self.sheet, phase="satisfaction")
        self.assertEqual(responses.count(), 2)
        mine = responses.get(respondent_oid="oid-martin")
        note = next(q for q in self.questions if q.answer_type == "note_5")
        self.assertEqual(Answer.objects.get(client_response=mine, question=note).value, 2)
        r = self.client.get(self.url, HTTP_X_MICROSOFT_ID_TOKEN="jeton")
        self.assertEqual(r.data["answers"][str(note.id)], 2)

    def test_projet_field_cannot_be_answered(self, _verify):
        internal = services.sheet_questions(self.sheet, section="satisfaction_projet").first()
        r = self._submit(answers={**self._answers(), str(internal.id): "En interne"})
        self.assertEqual(r.status_code, 400)

    def test_closed_sheet_refuses_answers(self, _verify):
        services.advance_sheet(actor=self.data["manager"], sheet=self.sheet)
        self.assertTrue(self.client.get(self.url, HTTP_X_MICROSOFT_ID_TOKEN="jeton").data["closed"])
        self.assertEqual(self._submit().status_code, 410)

    def test_rotated_token_invalidates_old_link(self, _verify):
        services.rotate_sheet_link(actor=self.data["manager"], sheet=self.sheet)
        self.assertEqual(self.client.get(self.url, HTTP_X_MICROSOFT_ID_TOKEN="jeton").status_code, 404)
