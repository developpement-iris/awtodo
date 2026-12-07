import hashlib

from rest_framework.throttling import ScopedRateThrottle


class EvaluationSubmitThrottle(ScopedRateThrottle):
    """Envoi d'une fiche ou d'une satisfaction par le métier : 10 / heure
    (réglage `evaluation_submit`), compté par jeton Microsoft plutôt que par
    IP — derrière le réseau de l'entreprise, toute une équipe peut sortir par
    la même adresse. À défaut de jeton, par IP."""

    scope_attr = "throttle_scope"

    def get_cache_key(self, request, view):
        token = request.META.get("HTTP_X_MICROSOFT_ID_TOKEN", "").strip()
        ident = hashlib.sha256(token.encode()).hexdigest() if token else self.get_ident(request)
        return self.cache_format % {"scope": self.scope, "ident": ident}
