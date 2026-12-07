"""Champs génériques livrés à chaque nouveau groupe / projet sans groupe.
`condition` = (index dans cette liste du champ cible, valeurs qui affichent
le champ). Une condition reste dans la même section.

L'amorçage se fait section par section (`catalog.seed_default_catalog`) :
une section qui a déjà au moins un champ, même archivé, n'est pas touchée."""

_PRESTA = ["Par un prestataire", "Mixte"]
_INTERNE = ["En interne", "Mixte"]

DEFAULT_CATALOG = [
    # --- Besoin — métier (formulaire d'envoi) ---
    {"section": "besoin_metier", "label": "Service ou direction à l'origine de la demande",
     "answer_type": "texte_court", "required": True},
    {"section": "besoin_metier", "label": "Décrivez votre besoin", "answer_type": "texte_long", "required": True,
     "help_text": "Pas de données clients nominatives (nom, adresse, téléphone…)."},
    {"section": "besoin_metier", "label": "Quel problème cela résout-il, quel gain en attendez-vous ?",
     "answer_type": "texte_long"},
    {"section": "besoin_metier", "label": "Qui utilisera le résultat ?", "answer_type": "texte_court"},
    {"section": "besoin_metier", "label": "Urgence", "answer_type": "choix_unique",
     "options": ["Faible", "Normale", "Élevée", "Critique"], "required": True},
    {"section": "besoin_metier", "label": "Échéance souhaitée, s'il y en a une", "answer_type": "texte_court"},
    # --- Besoin — projet ---
    {"section": "besoin_projet", "label": "Faisabilité", "answer_type": "choix_unique",
     "options": ["Faisable", "Faisable sous conditions", "Non faisable"]},
    {"section": "besoin_projet", "label": "Charge estimée", "answer_type": "texte_court"},
    {"section": "besoin_projet", "label": "Budget estimé", "answer_type": "texte_court"},
    {"section": "besoin_projet", "label": "Remarques de l'équipe projet", "answer_type": "texte_long"},
    # --- Développement — projet ---
    {"section": "developpement", "label": "Solution retenue", "answer_type": "texte_long"},
    {"section": "developpement", "label": "Date de mise en production", "answer_type": "texte_court"},
    {"section": "developpement", "label": "Budget consommé", "answer_type": "texte_court"},
    {"section": "developpement", "label": "Points d'attention, documentation livrée", "answer_type": "texte_long"},
    # --- Satisfaction — métier ---
    {"section": "satisfaction_metier",
     "label": "Globalement, êtes-vous satisfait de la façon dont le projet a été mené ?",
     "answer_type": "note_5", "required": True},
    {"section": "satisfaction_metier", "label": "Le résultat livré répond-il à votre besoin ?",
     "answer_type": "note_5", "required": True},
    {"section": "satisfaction_metier", "label": "Les délais annoncés ont-ils été respectés ?",
     "answer_type": "oui_non", "required": True},
    {"section": "satisfaction_metier", "label": "Comment jugez-vous la communication pendant le projet ?",
     "answer_type": "note_5", "required": True},
    {"section": "satisfaction_metier", "label": "Recommanderiez-vous l'équipe projet à un collègue ?",
     "answer_type": "nps_10", "required": True},
    {"section": "satisfaction_metier", "label": "Remarques ou suggestions", "answer_type": "texte_long"},
    # --- Satisfaction — projet ---
    {"section": "satisfaction_projet", "label": "Le projet a été réalisé", "answer_type": "choix_unique",
     "options": ["En interne", "Par un prestataire", "Mixte"], "required": True},
    {"section": "satisfaction_projet", "label": "Nom du prestataire", "answer_type": "texte_court",
     "condition": (20, _PRESTA)},
    {"section": "satisfaction_projet",
     "label": "Comment la prestation a-t-elle été gérée (suivi, qualité, respect du contrat) ?",
     "answer_type": "texte_long", "condition": (20, _PRESTA)},
    {"section": "satisfaction_projet", "label": "Note de la prestation", "answer_type": "note_5",
     "condition": (20, _PRESTA)},
    {"section": "satisfaction_projet", "label": "Difficultés rencontrées en interne", "answer_type": "texte_long",
     "condition": (20, _INTERNE)},
    {"section": "satisfaction_projet", "label": "Le budget prévu a-t-il été respecté ?", "answer_type": "oui_non"},
    {"section": "satisfaction_projet", "label": "Le planning prévu a-t-il été respecté ?", "answer_type": "oui_non"},
    {"section": "satisfaction_projet", "label": "Points forts du projet", "answer_type": "texte_long"},
    {"section": "satisfaction_projet", "label": "Axes d'amélioration, retours d'expérience",
     "answer_type": "texte_long"},
]
