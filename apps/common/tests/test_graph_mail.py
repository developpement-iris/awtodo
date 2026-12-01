from unittest import mock

from django.core.mail import EmailMessage, send_mail
from django.test import SimpleTestCase, override_settings

from apps.common import graph_mail

GRAPH_SETTINGS = {
    "EMAIL_BACKEND": "apps.common.graph_mail.GraphEmailBackend",
    "GRAPH_MAIL_TENANT_ID": "tenant",
    "GRAPH_MAIL_CLIENT_ID": "client",
    "GRAPH_MAIL_CLIENT_SECRET": "secret",
    "GRAPH_MAIL_SENDER": "no-reply@exemple.fr",
    "BACKGROUND_THREAD_TASKS": False,
}


@override_settings(**GRAPH_SETTINGS)
class GraphEmailBackendTests(SimpleTestCase):
    def setUp(self):
        token = mock.patch.object(graph_mail, "_access_token", return_value="jeton")
        token.start()
        self.addCleanup(token.stop)
        post = mock.patch.object(graph_mail.requests, "post")
        self.post = post.start()
        self.addCleanup(post.stop)
        self.post.return_value = mock.Mock(status_code=202, text="")

    def test_send_mail_goes_through_graph_from_the_shared_mailbox(self):
        sent = send_mail(
            subject="Invitation",
            message="texte",
            from_email=None,
            recipient_list=["alice@exemple.fr"],
            html_message="<p>html</p>",
        )
        self.assertEqual(sent, 1)
        url = self.post.call_args.args[0]
        self.assertEqual(url, "https://graph.microsoft.com/v1.0/users/no-reply@exemple.fr/sendMail")
        payload = self.post.call_args.kwargs["json"]
        self.assertEqual(payload["message"]["subject"], "Invitation")
        self.assertEqual(payload["message"]["body"], {"contentType": "HTML", "content": "<p>html</p>"})
        self.assertEqual(payload["message"]["toRecipients"], [{"emailAddress": {"address": "alice@exemple.fr"}}])
        self.assertFalse(payload["saveToSentItems"])
        self.assertEqual(self.post.call_args.kwargs["headers"]["Authorization"], "Bearer jeton")

    def test_plain_text_message(self):
        EmailMessage("Notif", "corps", to=["bob@exemple.fr"], cc=["c@exemple.fr"]).send()
        payload = self.post.call_args.kwargs["json"]["message"]
        self.assertEqual(payload["body"], {"contentType": "Text", "content": "corps"})
        self.assertEqual(payload["ccRecipients"], [{"emailAddress": {"address": "c@exemple.fr"}}])

    def test_graph_error_is_swallowed_when_fail_silently(self):
        self.post.return_value = mock.Mock(status_code=403, text="ErrorAccessDenied")
        sent = send_mail("S", "m", None, ["alice@exemple.fr"], fail_silently=True)
        self.assertEqual(sent, 0)

    def test_graph_error_raises_otherwise(self):
        self.post.return_value = mock.Mock(status_code=403, text="ErrorAccessDenied")
        with self.assertRaises(graph_mail.GraphMailError):
            send_mail("S", "m", None, ["alice@exemple.fr"])

    @override_settings(GRAPH_MAIL_SENDER="")
    def test_missing_configuration_is_reported(self):
        with self.assertRaises(graph_mail.GraphMailError):
            send_mail("S", "m", None, ["alice@exemple.fr"])

    @override_settings(BACKGROUND_THREAD_TASKS=True)
    def test_background_mode_hands_off_to_the_background_thread(self):
        with mock.patch.object(graph_mail, "call_in_background") as call:
            sent = send_mail("S", "m", None, ["alice@exemple.fr"])
        self.assertEqual(sent, 1)
        call.assert_called_once()
        self.post.assert_not_called()
