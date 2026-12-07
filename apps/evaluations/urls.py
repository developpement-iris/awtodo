from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import (
    CatalogQuestionViewSet,
    PublicMySheetsView,
    PublicNeedFormView,
    PublicNeedSubmitView,
    PublicSatisfactionView,
    SheetViewSet,
)

router = SimpleRouter(trailing_slash=True)
router.register("catalog", CatalogQuestionViewSet, basename="evaluation-catalog")
router.register("sheets", SheetViewSet, basename="evaluation-sheet")

urlpatterns = [
    path("public/need-form/", PublicNeedFormView.as_view(), name="sheet-public-need-form"),
    path("public/need/", PublicNeedSubmitView.as_view(), name="sheet-public-need"),
    path("public/mine/", PublicMySheetsView.as_view(), name="sheet-public-mine"),
    path("public/satisfaction/<str:token>/", PublicSatisfactionView.as_view(), name="sheet-public-satisfaction"),
    *router.urls,
]
