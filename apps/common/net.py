"""Garde anti-SSRF pour les requêtes sortantes vers des URL fournies par un
utilisateur (pentest 2026-11-20, AWT-08).

Le seul appel sortant vers une URL libre aujourd'hui est le webhook Power
Automate d'un canal de communication (`teams_webhook_url`), posté côté serveur
par `apps.communication.tasks.send_communication_message`. Sans contrôle, un
`chef_de_projet` peut viser une ressource interne (loopback, lien-local,
plages privées) et en lire la réponse via l'historique de livraison.

La résolution DNS est incluse : un nom public qui résout vers une IP interne
est refusé. Limite connue (documentée) : il reste une petite fenêtre de
DNS-rebinding entre ce contrôle et la connexion réelle de `requests` ; pour la
fermer complètement il faudrait épingler l'IP résolue dans un adaptateur
`requests` dédié — non fait ici (gain marginal pour ce cas, un seul appelant).
"""

import ipaddress
import socket
from urllib.parse import urlsplit

_ALLOWED_SCHEMES = {"http", "https"}


def _ip_is_blocked(value) -> bool:
    try:
        ip = ipaddress.ip_address(value)
    except ValueError:
        # Non analysable → on refuse par précaution.
        return True
    if ip.version == 6 and ip.ipv4_mapped is not None:
        return _ip_is_blocked(str(ip.ipv4_mapped))
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def is_safe_external_url(url: str) -> tuple[bool, str]:
    """Retourne `(ok, raison)`. `ok=False` si l'URL n'est pas http(s) ou si son
    hôte résout vers une adresse interne/réservée."""
    if not url:
        return False, "URL vide."
    try:
        parts = urlsplit(url)
    except ValueError:
        return False, "URL invalide."
    if parts.scheme not in _ALLOWED_SCHEMES:
        return False, "Seules les URL http(s) sont autorisées."
    host = parts.hostname
    if not host:
        return False, "Hôte manquant dans l'URL."
    try:
        port = parts.port or (443 if parts.scheme == "https" else 80)
    except ValueError:
        return False, "Port invalide."
    try:
        infos = socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)
    except socket.gaierror:
        return False, "Hôte introuvable (DNS)."
    for info in infos:
        if _ip_is_blocked(info[4][0]):
            return False, "L'URL pointe vers une adresse interne ou réservée (bloqué)."
    return True, ""
