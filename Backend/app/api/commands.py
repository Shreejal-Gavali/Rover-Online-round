from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException, Query, status
from app.schemas.command import CommandCreateRequest, CommandResponse
from app.services.command_service import CommandService
from app.services.auth_service import require_operator
from app.api.websocket import websocket_manager

router = APIRouter(prefix="/api/commands", tags=["Command & Control"])

_command_service_instance: Optional[CommandService] = None


def set_command_service(service: CommandService):
    global _command_service_instance
    _command_service_instance = service


def get_command_service() -> CommandService:
    global _command_service_instance
    if _command_service_instance is None:
        _command_service_instance = CommandService()
    return _command_service_instance


@router.post("", response_model=CommandResponse)
async def submit_command(
    req: CommandCreateRequest,
    cmd_service: CommandService = Depends(get_command_service),
    user: dict = Depends(require_operator),
):
    """
    Submit a command for execution.
    Tracks complete command lifecycle and runs through configurable safety gates.
    """
    operator_name = user.get("username", "operator")
    resp = cmd_service.execute_command(req, source=operator_name)
    await websocket_manager.broadcast({
        "schema_version": "1.0",
        "message_type": "command_update",
        "command": resp.model_dump(),
    })
    return resp


@router.get("", response_model=List[CommandResponse])
def list_commands(
    status: Optional[str] = Query(None, description="Filter by status (PENDING, VALIDATED, COMPLETED, etc.)"),
    target: Optional[str] = Query(None, description="Filter by target (locomotion, arm, system)"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    cmd_service: CommandService = Depends(get_command_service),
):
    status_val = status if isinstance(status, str) else None
    target_val = target if isinstance(target, str) else None
    limit_val = limit if isinstance(limit, int) else 50
    offset_val = offset if isinstance(offset, int) else 0
    return cmd_service.list_commands(status=status_val, target=target_val, limit=limit_val, offset=offset_val)


@router.get("/{command_id}", response_model=CommandResponse)
def get_command_details(
    command_id: str,
    cmd_service: CommandService = Depends(get_command_service),
):
    cmd = cmd_service.get_command(command_id)
    if not cmd:
        raise HTTPException(status_code=404, detail=f"Command {command_id} not found")
    return cmd
