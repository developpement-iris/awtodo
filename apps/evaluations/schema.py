"""Documentation OpenAPI des fiches projets — voir apps/common/schema.py."""

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_view, inline_serializer
from rest_framework import serializers as _s

from .serializers import (
    AnswersSerializer,
    CreateProjectFromSheetSerializer,
    LinkProjectSerializer,
    MySheetSerializer,
    PublicNeedFormSerializer,
    PublicNeedSubmitSerializer,
    RejectSerializer,
    ResponseItemSerializer,
    SheetResultsSerializer,
    CatalogListSerializer,
    CatalogQuestionCreateSerializer,
    CatalogQuestionSerializer,
    EvaluationMessageSerializer,
    MoveSerializer,
    PublicSheetSerializer,
    QuestionDefinitionInputSerializer,
    QuestionDefinitionUpdateSerializer,
    SheetCreateSerializer,
    SheetDetailSerializer,
    SheetQuestionSerializer,
    SheetSummarySerializer,
    SheetUpdateSerializer,
)


_TEAMS_RESPONSE = inline_serializer(
    "SheetTeam",
    fields={"id": _s.UUIDField(), "name": _s.CharField(), "can_manage_catalog": _s.BooleanField()},
    many=True,
)

_SCOPE_DOC = (
    "Portée du catalogue : `team` (groupe) ou `project`. Un projet rattaché à un groupe "
    "renvoie vers le catalogue du groupe."
)

catalog_schema = extend_schema_view(
    list=extend_schema(
        description=_SCOPE_DOC,
        parameters=[
            OpenApiParameter("team", OpenApiTypes.UUID, description="Groupe"),
            OpenApiParameter("project", OpenApiTypes.UUID, description="Projet"),
            OpenApiParameter("include_archived", OpenApiTypes.BOOL, description="Inclut les questions archivées"),
        ],
        responses=CatalogListSerializer,
    ),
    create=extend_schema(
        description=_SCOPE_DOC, request=CatalogQuestionCreateSerializer, responses={201: CatalogQuestionSerializer}
    ),
    partial_update=extend_schema(
        description="Le type de réponse (`answer_type`) ne change pas après la création.",
        request=QuestionDefinitionUpdateSerializer,
        responses=CatalogQuestionSerializer,
    ),
    archive=extend_schema(request=None, responses=CatalogQuestionSerializer),
    restore=extend_schema(request=None, responses=CatalogQuestionSerializer),
    move=extend_schema(request=MoveSerializer, responses=CatalogQuestionSerializer),
)


def _sheet_action(request=None):
    return extend_schema(request=request, responses=SheetDetailSerializer)


_QUESTION_ID = OpenApiParameter("question_id", OpenApiTypes.UUID, OpenApiParameter.PATH)
_RESPONSE_ID = OpenApiParameter("response_id", OpenApiTypes.UUID, OpenApiParameter.PATH)


def _question_action(request=None):
    return extend_schema(request=request, responses=SheetQuestionSerializer, parameters=[_QUESTION_ID])


sheet_schema = extend_schema_view(
    list=extend_schema(
        description=(
            "Bibliothèque des fiches projets visibles (chefs de projet du groupe, administrateurs du groupe "
            "et de l'organisation). `project` : fiches d'un projet."
        ),
        parameters=[
            OpenApiParameter("project", OpenApiTypes.UUID, description="Projet"),
            OpenApiParameter("team", OpenApiTypes.UUID, description="Groupe"),
            OpenApiParameter(
                "status", OpenApiTypes.STR, many=True,
                description="soumise, en_developpement, en_satisfaction, cloturee, rejetee, archivee",
            ),
            OpenApiParameter("q", OpenApiTypes.STR, description="Recherche dans le titre et l'émetteur"),
        ],
        responses=SheetSummarySerializer(many=True),
    ),
    teams=extend_schema(
        description="Groupes dont l'utilisateur suit les fiches, et s'il en gère les champs.",
        responses=_TEAMS_RESPONSE,
    ),
    create=extend_schema(request=SheetCreateSerializer, responses={201: SheetDetailSerializer}),
    retrieve=extend_schema(responses=SheetDetailSerializer),
    partial_update=_sheet_action(SheetUpdateSerializer),
    add_question=extend_schema(
        description=(
            "Champ propre à la fiche. Besoin métier : jamais ; satisfaction métier : avant l'ouverture du "
            "formulaire ; champs projet : tant que la fiche est en cours."
        ),
        request=QuestionDefinitionInputSerializer,
        responses={201: SheetQuestionSerializer},
    ),
    question_detail=_question_action(QuestionDefinitionUpdateSerializer),
    question_archive=_question_action(),
    question_move=_question_action(MoveSerializer),
    advance=extend_schema(
        description=(
            "Étape suivante : soumise -> en_developpement -> en_satisfaction (génère le lien du formulaire "
            "de satisfaction) -> cloturee."
        ),
        request=None,
        responses=SheetDetailSerializer,
    ),
    reopen=extend_schema(description="cloturee -> en_satisfaction.", request=None, responses=SheetDetailSerializer),
    reject=extend_schema(
        description="soumise / en_developpement -> rejetee, avec un motif.",
        request=RejectSerializer,
        responses=SheetDetailSerializer,
    ),
    archive=extend_schema(
        description="cloturee / rejetee -> archivee.", request=None, responses=SheetDetailSerializer
    ),
    link_project=extend_schema(
        description="Rattache la fiche à un projet existant du même groupe (chef de ce projet).",
        request=LinkProjectSerializer,
        responses=SheetDetailSerializer,
    ),
    create_project=extend_schema(
        description=(
            "Crée un projet collaboratif dans le groupe de la fiche (nom : celui de la fiche par défaut) ; "
            "l'appelant en devient chef de projet et la fiche y est rattachée."
        ),
        request=CreateProjectFromSheetSerializer,
        responses={201: SheetDetailSerializer},
    ),
    rotate_link=extend_schema(
        description="Nouveau jeton : l'ancien lien cesse de fonctionner.", request=None, responses=SheetDetailSerializer
    ),
    internal=extend_schema(
        description=(
            "Champs projet (besoin projet, développement, satisfaction projet) : une seule saisie par fiche, "
            "partagée, enregistrement partiel ; les réponses envoyées complètent les précédentes. "
            "`answers` : {id de champ projet : valeur}."
        ),
        request=AnswersSerializer,
        responses=SheetDetailSerializer,
    ),
    results=extend_schema(responses=SheetResultsSerializer),
    responses=extend_schema(responses=ResponseItemSerializer(many=True)),
    response_discard=extend_schema(
        description="Écarte une réponse (spam, test) : elle sort des résultats, de l'export et des statistiques.",
        request=None,
        responses=ResponseItemSerializer(many=True),
        parameters=[_RESPONSE_ID],
    ),
    response_restore=extend_schema(
        request=None, responses=ResponseItemSerializer(many=True), parameters=[_RESPONSE_ID]
    ),
    export=extend_schema(
        description="Export CSV (séparateur « ; », encodage UTF-8 avec BOM pour Excel).",
        responses={(200, "text/csv"): OpenApiTypes.STR},
    ),
)


_ID_TOKEN = OpenApiParameter(
    "X-Microsoft-Id-Token", OpenApiTypes.STR, OpenApiParameter.HEADER, required=True,
    description="Jeton d'identité Microsoft (Entra ID) d'une personne du tenant, obtenu par MSAL.",
)
_PUBLIC_DOC = (
    "Formulaire du métier, sans compte Awtodo. Chaque appel exige un jeton d'identité Microsoft du tenant "
    "(401 sinon) ; seuls le nom, l'email et l'identifiant Microsoft en sont gardés."
)

public_need_form_schema = extend_schema(
    description=f"{_PUBLIC_DOC} Liste des groupes ; avec `team`, champs du besoin métier de ce groupe.",
    parameters=[_ID_TOKEN, OpenApiParameter("team", OpenApiTypes.UUID, description="Groupe")],
    responses=PublicNeedFormSerializer,
)

public_need_submit_schema = extend_schema(
    description=(
        f"{_PUBLIC_DOC} Envoie une fiche projet au groupe choisi. `answers` : {{id du champ du catalogue : "
        "valeur}}. Limité à 10 envois par heure."
    ),
    parameters=[_ID_TOKEN],
    request=PublicNeedSubmitSerializer,
    responses={201: EvaluationMessageSerializer},
)

public_mine_schema = extend_schema(
    description=f"{_PUBLIC_DOC} Fiches envoyées par la personne connectée, avec leur état.",
    parameters=[_ID_TOKEN],
    responses=MySheetSerializer(many=True),
)

public_satisfaction_get_schema = extend_schema(
    description=(
        f"{_PUBLIC_DOC} Formulaire de satisfaction d'une fiche, avec la réponse déjà donnée par cette personne. "
        "`closed` est vrai si la fiche est clôturée. 404 si le lien est inconnu ou révoqué."
    ),
    parameters=[_ID_TOKEN],
    responses=PublicSheetSerializer,
)

public_satisfaction_submit_schema = extend_schema(
    description=(
        f"{_PUBLIC_DOC} Envoie (ou remplace) la réponse de satisfaction de la personne connectée. "
        "Limité à 10 envois par heure. 410 si la fiche n'accepte plus de réponses."
    ),
    parameters=[_ID_TOKEN],
    request=AnswersSerializer,
    responses={201: EvaluationMessageSerializer},
)
