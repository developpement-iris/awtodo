"""Envoi des emails par Microsoft Graph depuis une boîte partagée (session du
2026-11-16) : invitations, réinitialisation de mot de passe, notifications.

Backend Django (`EMAIL_BACKEND = "apps.common.graph_mail.GraphEmailBackend"`) :
`send_mail` et le reste du code ne changent pas. Application Entra dédiée,
distincte de la synchro Outlook, flux client credentials. Son droit d'envoi
est limité côté Exchange à la seule boîte expéditrice (RBAC for Applications) :
c'est ce qui écarte le risque qui avait fait abandonner l'envoi d'emails le
2026-09-28 (une application capable d'écrire au nom de tout le tenant).

Réglages : `GRAPH_MAIL_TENANT_ID`, `GRAPH_MAIL_CLIENT_ID`,
`GRAPH_MAIL_CLIENT_SECRET`, `GRAPH_MAIL_SENDER` (adresse de la boîte partagée).
L'expéditeur est toujours cette boîte, quel que soit `from_email` ; son nom
affiché est celui de la boîte dans Exchange.
"""

import logging
import threading

import requests
from django.conf import settings
from django.core.mail.backends.base import BaseEmailBackend
from msal import ConfidentialClientApplication

from .background import call_in_background

logger = logging.getLogger(__name__)

GRAPH_BASE_URL = "https://graph.microsoft.com/v1.0"
GRAPH_SCOPE = ["https://graph.microsoft.com/.default"]
REQUEST_TIMEOUT = 10

_msal_app = None
_msal_key = None
_msal_lock = threading.Lock()


class GraphMailError(Exception):
    pass


def _config():
    config = {
        "tenant_id": getattr(settings, "GRAPH_MAIL_TENANT_ID", ""),
        "client_id": getattr(settings, "GRAPH_MAIL_CLIENT_ID", ""),
        "client_secret": getattr(settings, "GRAPH_MAIL_CLIENT_SECRET", ""),
        "sender": getattr(settings, "GRAPH_MAIL_SENDER", ""),
    }
    missing = [key for key, value in config.items() if not value]
    if missing:
        raise GraphMailError(f"Envoi d'emails Graph non configuré (manque : {', '.join(missing)}).")
    return config


def _access_token(config):
    """L'application MSAL garde le jeton en cache jusqu'à son expiration."""
    global _msal_app, _msal_key
    key = (config["tenant_id"], config["client_id"], config["client_secret"])
    with _msal_lock:
        if _msal_app is None or _msal_key != key:
            _msal_app = ConfidentialClientApplication(
                client_id=config["client_id"],
                client_credential=config["client_secret"],
                authority=f"https://login.microsoftonline.com/{config['tenant_id']}",
            )
            _msal_key = key
        result = _msal_app.acquire_token_for_client(scopes=GRAPH_SCOPE)
    if "access_token" not in result:
        raise GraphMailError(result.get("error_description", "Authentification Microsoft Graph impossible."))
    return result["access_token"]


def _recipients(addresses):
    return [{"emailAddress": {"address": address}} for address in addresses]


def message_payload(message):
    """Traduit un `EmailMessage` Django en corps `sendMail` Graph (HTML si le
    message a une alternative HTML, texte sinon)."""
    content_type, content = "Text", message.body
    for alternative in getattr(message, "alternatives", []) or []:
        alt_content, mimetype = alternative[0], alternative[1]
        if mimetype == "text/html":
            content_type, content = "HTML", alt_content
            break
    if getattr(message, "content_subtype", "plain") == "html":
        content_type = "HTML"
    graph_message = {
        "subject": message.subject,
        "body": {"contentType": content_type, "content": content},
        "toRecipients": _recipients(message.to),
    }
    if message.cc:
        graph_message["ccRecipients"] = _recipients(message.cc)
    if message.bcc:
        graph_message["bccRecipients"] = _recipients(message.bcc)
    if message.reply_to:
        graph_message["replyTo"] = _recipients(message.reply_to)
    return {"message": graph_message, "saveToSentItems": False}


def send_graph_payloads(payloads):
    config = _config()
    headers = {"Authorization": f"Bearer {_access_token(config)}", "Content-Type": "application/json"}
    url = f"{GRAPH_BASE_URL}/users/{config['sender']}/sendMail"
    for payload in payloads:
        response = requests.post(url, json=payload, headers=headers, timeout=REQUEST_TIMEOUT)
        if response.status_code != 202:
            raise GraphMailError(f"Graph sendMail {response.status_code} : {response.text[:300]}")


def _send_logged(payloads):
    try:
        send_graph_payloads(payloads)
    except Exception:
        logger.exception("Envoi d'email par Graph en échec")


class GraphEmailBackend(BaseEmailBackend):
    def send_messages(self, email_messages):
        payloads = [message_payload(message) for message in email_messages if message.recipients()]
        if not payloads:
            return 0
        if getattr(settings, "BACKGROUND_THREAD_TASKS", False):
            # Règle n°2 de CLAUDE.md : pas d'appel externe dans la requête.
            # Le résultat n'est connu qu'après coup, il est journalisé.
            call_in_background(_send_logged, payloads)
            return len(payloads)
        try:
            send_graph_payloads(payloads)
        except Exception:
            if not self.fail_silently:
                raise
            logger.exception("Envoi d'email par Graph en échec")
            return 0
        return len(payloads)
