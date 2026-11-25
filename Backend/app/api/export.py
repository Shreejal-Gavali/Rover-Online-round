from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, Depends, Query, Response
from app.services.export_service import ExportService, export_service
from app.services.auth_service import require_operator

router = APIRouter(prefix="/api/export", tags=["Data Export"])


def get_export_service() -> ExportService:
    return export_service


@router.get("/telemetry")
def export_telemetry(
    source: Optional[str] = Query(None, description="Filter telemetry by source"),
    name: Optional[str] = Query(None, description="Filter telemetry by name"),
    start_time: Optional[str] = Query(None, description="ISO-8601 start timestamp"),
    end_time: Optional[str] = Query(None, description="ISO-8601 end timestamp"),
    limit: int = Query(5000, ge=1, le=50000),
    service: ExportService = Depends(get_export_service),
    _user: dict = Depends(require_operator),
):
    """
    Export logged telemetry samples to CSV format.
    """
    source_val = source if isinstance(source, str) else None
    name_val = name if isinstance(name, str) else None
    start_time_val = start_time if isinstance(start_time, str) else None
    end_time_val = end_time if isinstance(end_time, str) else None
    limit_val = limit if isinstance(limit, int) else 5000

    csv_data = service.export_telemetry_csv(
        source=source_val,
        name=name_val,
        start_time=start_time_val,
        end_time=end_time_val,
        limit=limit_val,
    )
    timestamp_str = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    filename = f"telemetry_export_{timestamp_str}.csv"

    return Response(
        content=csv_data,
        media_type="text/csv",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-cache",
        },
    )


@router.get("/commands")
def export_commands(
    target: Optional[str] = Query(None, description="Filter commands by target"),
    status: Optional[str] = Query(None, description="Filter commands by status"),
    limit: int = Query(5000, ge=1, le=50000),
    service: ExportService = Depends(get_export_service),
    _user: dict = Depends(require_operator),
):
    """
    Export command history and lifecycle audit trail to CSV format.
    """
    target_val = target if isinstance(target, str) else None
    status_val = status if isinstance(status, str) else None
    limit_val = limit if isinstance(limit, int) else 5000

    csv_data = service.export_commands_csv(
        target=target_val,
        status=status_val,
        limit=limit_val,
    )
    timestamp_str = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    filename = f"commands_export_{timestamp_str}.csv"

    return Response(
        content=csv_data,
        media_type="text/csv",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-cache",
        },
    )
