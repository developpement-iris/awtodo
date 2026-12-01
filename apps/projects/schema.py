from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, extend_schema_view

from apps.common.schema import FILE_UPLOAD, file_response, no_body
from apps.common.serializers import ProjectHistoryEntrySerializer

from .serializers import (
    ProjectCategoriesSerializer,
    ProjectConvertToCollaborativeSerializer,
    ProjectCreateSerializer,
    ProjectDetailsUpdateSerializer,
    ProjectInviteExternalSerializer,
    ProjectMemberAddSerializer,
    ProjectMemberRemoveSerializer,
    ProjectMemberRoleSerializer,
    ProjectNotepadUpdateSerializer,
    ProjectMilestonesUpdateSerializer,
    ProjectPhasesUpdateSerializer,
    ProjectSerializer,
    ProjectVersionCreateSerializer,
    ProjectVersionSerializer,
    SpecSectionSerializer,
    SpecSectionUpdateSerializer,
)


def _update(request):
    return extend_schema(request=request, responses=ProjectSerializer)


project_schema = extend_schema_view(
    create=extend_schema(request=ProjectCreateSerializer, responses={201: ProjectSerializer}),
    update=_update(ProjectNotepadUpdateSerializer),
    partial_update=_update(ProjectNotepadUpdateSerializer),
    spec_sections=extend_schema(responses=SpecSectionSerializer(many=True)),
    spec_section_detail=extend_schema(request=SpecSectionUpdateSerializer, responses=SpecSectionSerializer),
    close=no_body(ProjectSerializer),
    reopen=no_body(ProjectSerializer),
    versions=[
        extend_schema(methods=["GET"], responses=ProjectVersionSerializer(many=True)),
        extend_schema(
            methods=["POST"], request=ProjectVersionCreateSerializer, responses={201: ProjectVersionSerializer}
        ),
    ],
    members=extend_schema(request=ProjectMemberAddSerializer, responses={201: ProjectSerializer}),
    member_role=_update(ProjectMemberRoleSerializer),
    update_details=_update(ProjectDetailsUpdateSerializer),
    phases=extend_schema(
        description=(
            "Phases personnalisées : liste complète `[{id?, name, due_date}]`, chef de projet. "
            "Une phase commence le lendemain de la précédente ; une phase absente est archivée. "
            "`start_date` (facultatif) fixe le début du projet et de la première phase ; `null` revient à la date de création."
        ),
        request=ProjectPhasesUpdateSerializer,
        responses=ProjectSerializer,
    ),
    milestones=extend_schema(
        description="Jalons (dates clés) : liste complète `[{id?, name, date}]`, chef de projet. Un jalon absent est archivé.",
        request=ProjectMilestonesUpdateSerializer,
        responses=ProjectSerializer,
    ),
    cover=[
        extend_schema(methods=["GET"], responses=file_response("image/webp")),
        extend_schema(methods=["POST"], request=FILE_UPLOAD, responses=ProjectSerializer),
    ],
    convert_to_collaborative=_update(ProjectConvertToCollaborativeSerializer),
    invite_member=extend_schema(request=ProjectInviteExternalSerializer, responses={201: ProjectSerializer}),
    remove_member=_update(ProjectMemberRemoveSerializer),
    categories=extend_schema(responses=ProjectCategoriesSerializer),
    history=extend_schema(responses=ProjectHistoryEntrySerializer(many=True)),
    history_export=extend_schema(responses={(200, "text/csv"): OpenApiTypes.STR}),
)
