import uuid
from typing import Optional, List, Callable
from app.db.database import Database, get_db
from app.schemas.command import (
    CommandCreateRequest,
    CommandResponse,
    CommandEventResponse,
    CommandStatus,
)
from app.services.safety_service import SafetyService
from app.adapters.mock_adapters import Pi5GatewayMock


class CommandService:
    def __init__(
        self,
        db: Optional[Database] = None,
        safety_service: Optional[SafetyService] = None,
        gateway: Optional[Pi5GatewayMock] = None,
        status_callback: Optional[Callable[[dict], None]] = None,
    ):
        self.db = db or get_db()
        self.safety_service = safety_service
        self.gateway = gateway
        self.status_callback = status_callback

    def set_gateway(self, gateway: Pi5GatewayMock):
        self.gateway = gateway

    def set_status_callback(self, callback: Callable[[dict], None]):
        self.status_callback = callback

    def _notify(self, command_data: dict):
        if self.status_callback:
            try:
                self.status_callback(command_data)
            except Exception:
                pass

    def execute_command(
        self,
        req: CommandCreateRequest,
        source: str = "operator"
    ) -> CommandResponse:
        command_id = f"cmd_{uuid.uuid4().hex[:10]}"
        target_str = req.target.value
        cmd_type_str = req.command_type.value

        # 1. Create Command in DB (PENDING)
        cmd_record = self.db.create_command(
            command_id=command_id,
            source=source,
            target=target_str,
            command_type=cmd_type_str,
            payload=req.payload,
            status=CommandStatus.PENDING.value,
            safety_status="PENDING",
        )
        self._notify(cmd_record)

        # 2. Run Configurable Safety Gates
        if self.safety_service:
            safety_check = self.safety_service.check_command(
                target=target_str,
                command_type=cmd_type_str,
                payload=req.payload
            )
        else:
            from app.schemas.safety import SafetyCheckResult
            safety_check = SafetyCheckResult(passed=True, status="PASSED", reasons=[])

        if not safety_check.passed:
            # Blocked by safety gate
            cmd_record = self.db.update_command_status(
                command_id=command_id,
                to_status=CommandStatus.REJECTED.value,
                safety_status=safety_check.status,
                safety_reasons=safety_check.reasons,
                message=f"Command rejected by safety gates: {'; '.join(safety_check.reasons)}",
                error_message="; ".join(safety_check.reasons),
            )
            self._notify(cmd_record)
            return self._build_response(cmd_record)

        # Safety Passed -> VALIDATED
        cmd_record = self.db.update_command_status(
            command_id=command_id,
            to_status=CommandStatus.VALIDATED.value,
            safety_status=safety_check.status,
            safety_reasons=safety_check.reasons,
            message="Safety checks passed successfully",
        )
        self._notify(cmd_record)

        # 3. Dispatch to Mock Gateway
        if not self.gateway:
            cmd_record = self.db.update_command_status(
                command_id=command_id,
                to_status=CommandStatus.FAILED.value,
                error_message="Gateway adapter not initialized",
                message="Gateway adapter not available for dispatch",
            )
            self._notify(cmd_record)
            return self._build_response(cmd_record)

        # DISPATCHED
        cmd_record = self.db.update_command_status(
            command_id=command_id,
            to_status=CommandStatus.DISPATCHED.value,
            message="Dispatched to Pi 5 gateway adapter",
        )
        self._notify(cmd_record)

        # Dispatch call to adapter
        dispatch_result = self.gateway.dispatch_command(
            target=target_str,
            command_type=cmd_type_str,
            payload=req.payload
        )

        ack_status = dispatch_result.get("status")
        msg = dispatch_result.get("message", "")

        if ack_status == "ACK":
            # Transition to ACKNOWLEDGED
            cmd_record = self.db.update_command_status(
                command_id=command_id,
                to_status=CommandStatus.ACKNOWLEDGED.value,
                message=f"Adapter ACK received: {msg}",
            )
            self._notify(cmd_record)

            # Transition to COMPLETED
            cmd_record = self.db.update_command_status(
                command_id=command_id,
                to_status=CommandStatus.COMPLETED.value,
                message=f"Command execution completed: {msg}",
            )
            self._notify(cmd_record)
        else:
            # Transition to FAILED
            cmd_record = self.db.update_command_status(
                command_id=command_id,
                to_status=CommandStatus.FAILED.value,
                error_message=msg or "Adapter rejected execution",
                message=f"Execution failed: {msg}",
            )
            self._notify(cmd_record)

        return self._build_response(cmd_record)

    def get_command(self, command_id: str) -> Optional[CommandResponse]:
        cmd_dict = self.db.get_command(command_id)
        if not cmd_dict:
            return None
        events = self.db.get_command_events(command_id)
        cmd_dict["events"] = events
        return CommandResponse(**cmd_dict)

    def list_commands(
        self,
        status: Optional[str] = None,
        target: Optional[str] = None,
        limit: int = 50,
        offset: int = 0
    ) -> List[CommandResponse]:
        cmds = self.db.list_commands(status=status, target=target, limit=limit, offset=offset)
        return [CommandResponse(**c) for c in cmds]

    def _build_response(self, cmd_dict: dict) -> CommandResponse:
        events = self.db.get_command_events(cmd_dict["id"])
        cmd_dict["events"] = events
        return CommandResponse(**cmd_dict)
