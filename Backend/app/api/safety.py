from fastapi import APIRouter, Depends
from app.schemas.safety import SafetyConfig
from app.services.safety_service import SafetyService
from app.services.auth_service import require_operator

router = APIRouter(prefix="/api/safety", tags=["Safety Gates"])

_safety_service_instance: SafetyService | None = None


def set_safety_service(service: SafetyService):
    global _safety_service_instance
    _safety_service_instance = service


def get_safety_service() -> SafetyService:
    global _safety_service_instance
    if _safety_service_instance is None:
        _safety_service_instance = SafetyService()
    return _safety_service_instance


@router.get("/config", response_model=SafetyConfig)
def get_safety_config(
    safety_service: SafetyService = Depends(get_safety_service)
):
    return safety_service.get_config()


@router.post("/config", response_model=SafetyConfig)
def update_safety_config(
    new_config: SafetyConfig,
    safety_service: SafetyService = Depends(get_safety_service),
    _user: dict = Depends(require_operator)
):
    return safety_service.update_config(new_config)
