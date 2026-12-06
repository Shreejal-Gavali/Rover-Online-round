import asyncio
import json
import time
from datetime import datetime, timezone
from typing import Any, Callable, Coroutine
from app.schemas.command import (
    CommandStateEnum,
    OperatorDriveCommand,
    OperatorArmCommand,
    CommandLifecycleEvent,
    CommandAckMessage,
)
from app.safety.safety_engine import safety_engine
from app.database.repository import TelemetryRepository


class CommandLifecycleManager:
    """
    Manages end-to-end command lifecycle tracking, validation,
    pass-through dispatch to Raspberry Pi gateway, and acknowledgement processing.
    DOES NOT PERFORM MOTOR MIXING.
    """

    def __init__(self):
        self._active_commands: dict[str, dict[str, Any]] = {}
        self._dispatch_to_pi_callback: Callable[[dict[str, Any]], Coroutine[Any, Any, bool]] | None = None
        self._broadcast_to_operator_callback: Callable[[dict[str, Any]], Coroutine[Any, Any, None]] | None = None

        # Register failsafe callback with safety engine
        safety_engine.register_failsafe_callback(self.on_safety_failsafe)

    def set_pi_dispatch_callback(self, cb: Callable[[dict[str, Any]], Coroutine[Any, Any, bool]]):
        self._dispatch_to_pi_callback = cb

    def set_operator_broadcast_callback(self, cb: Callable[[dict[str, Any]], Coroutine[Any, Any, None]]):
        self._broadcast_to_operator_callback = cb

    async def broadcast_event(self, event: CommandLifecycleEvent):
        """Notify operator client of state transition and persist to database."""
        await TelemetryRepository.update_command_lifecycle(
            cmd_id=event.cmd_id,
            new_state=event.current_state.value,
            round_trip_latency_ms=event.round_trip_latency_ms,
            error_details=event.error_details,
            ack_timestamp=event.esp32_timestamp or event.pi_timestamp,
        )

        if self._broadcast_to_operator_callback:
            try:
                await self._broadcast_to_operator_callback({
                    "message_type": "command_lifecycle",
                    "data": event.model_dump(mode="json"),
                })
            except Exception:
                pass

    async def _persist_drive_command_async(
        self,
        cmd: OperatorDriveCommand,
        event: CommandLifecycleEvent,
        initial_state: str,
    ):
        """Persist command creation and final dispatch state without blocking the real-time path."""
        try:
            await TelemetryRepository.record_command(
                cmd_id=cmd.cmd_id,
                target_subsystem="drive",
                command_type=cmd.command_type,
                payload_text=json.dumps(cmd.params.model_dump(mode="json")),
                initial_state=initial_state,
            )
            await TelemetryRepository.update_command_lifecycle(
                cmd_id=event.cmd_id,
                new_state=event.current_state.value,
                round_trip_latency_ms=event.round_trip_latency_ms,
                error_details=event.error_details,
                ack_timestamp=event.esp32_timestamp or event.pi_timestamp,
            )
        except Exception:
            pass

    async def submit_drive_command(self, cmd: OperatorDriveCommand) -> tuple[bool, str, CommandLifecycleEvent]:
        """Ingest, validate, and forward an operator high-level drive command with minimal latency."""
        safety_engine.record_operator_activity()
        now_str = datetime.now(timezone.utc).isoformat()

        event = CommandLifecycleEvent(
            cmd_id=cmd.cmd_id,
            target_subsystem="drive",
            command_type=cmd.command_type,
            current_state=CommandStateEnum.COMMAND_RECEIVED,
            client_timestamp=cmd.client_timestamp.isoformat(),
            backend_timestamp=now_str,
        )

        # 1. Fast in-memory safety validation (zero DB blocking prior to dispatch)
        allowed, reason = safety_engine.validate_command_allowed("drive")
        if not allowed:
            event.current_state = CommandStateEnum.REJECTED
            event.error_details = reason
            await self.broadcast_event(event)
            asyncio.create_task(self._persist_drive_command_async(cmd, event, CommandStateEnum.REJECTED.value))
            return False, reason, event

        event.current_state = CommandStateEnum.COMMAND_VALIDATED

        # Track active command synchronously before awaiting dispatch
        self._active_commands[cmd.cmd_id] = {
            "cmd_id": cmd.cmd_id,
            "target": "drive",
            "type": cmd.command_type,
            "params": cmd.params.model_dump(mode="json"),
            "sent_at": time.time(),
            "timeout_ms": cmd.timeout_ms or 1500,
            "event": event,
        }

        # 2. Forward immediately to Pi 5 Gateway before any SQLite disk I/O
        if self._dispatch_to_pi_callback:
            packet = {
                "message_type": "rover_command",
                "cmd_id": cmd.cmd_id,
                "target": "drive",
                "command_type": cmd.command_type,
                "timeout_ms": cmd.timeout_ms,
                "params": cmd.params.model_dump(mode="json"),
            }
            delivered = await self._dispatch_to_pi_callback(packet)
            if delivered:
                if event.current_state in (CommandStateEnum.COMMAND_RECEIVED, CommandStateEnum.COMMAND_VALIDATED):
                    event.current_state = CommandStateEnum.PI_RECEIVED
                    event.pi_timestamp = datetime.now(timezone.utc).isoformat()
                if self._broadcast_to_operator_callback:
                    try:
                        await self._broadcast_to_operator_callback({
                            "message_type": "command_lifecycle",
                            "data": event.model_dump(mode="json"),
                        })
                    except Exception:
                        pass
                asyncio.create_task(self._persist_drive_command_async(cmd, event, CommandStateEnum.COMMAND_RECEIVED.value))
            else:
                event.current_state = CommandStateEnum.TIMED_OUT
                event.error_details = "Failed to dispatch command to Pi 5 gateway (Wi-Fi link not available)."
                await self.broadcast_event(event)
                asyncio.create_task(self._persist_drive_command_async(cmd, event, CommandStateEnum.TIMED_OUT.value))
                return False, event.error_details, event
        else:
            event.current_state = CommandStateEnum.TIMED_OUT
            event.error_details = "Pi gateway dispatcher offline."
            await self.broadcast_event(event)
            asyncio.create_task(self._persist_drive_command_async(cmd, event, CommandStateEnum.TIMED_OUT.value))
            return False, event.error_details, event

        return True, "Command dispatched to Pi 5 gateway.", event

    async def submit_arm_command(self, cmd: OperatorArmCommand) -> tuple[bool, str, CommandLifecycleEvent]:
        """Ingest, validate, and forward an operator robotic arm command."""
        safety_engine.record_operator_activity()
        now_str = datetime.now(timezone.utc).isoformat()

        event = CommandLifecycleEvent(
            cmd_id=cmd.cmd_id,
            target_subsystem="arm",
            command_type=cmd.command_type,
            current_state=CommandStateEnum.COMMAND_RECEIVED,
            client_timestamp=cmd.client_timestamp.isoformat(),
            backend_timestamp=now_str,
        )
        await TelemetryRepository.record_command(
            cmd_id=cmd.cmd_id,
            target_subsystem="arm",
            command_type=cmd.command_type,
            payload_text=json.dumps([t.model_dump(mode="json") for t in cmd.targets]),
            initial_state=CommandStateEnum.COMMAND_RECEIVED.value,
        )
        await self.broadcast_event(event)

        allowed, reason = safety_engine.validate_command_allowed("arm")
        if not allowed:
            event.current_state = CommandStateEnum.REJECTED
            event.error_details = reason
            await self.broadcast_event(event)
            return False, reason, event

        event.current_state = CommandStateEnum.COMMAND_VALIDATED
        await self.broadcast_event(event)

        self._active_commands[cmd.cmd_id] = {
            "cmd_id": cmd.cmd_id,
            "target": "arm",
            "type": cmd.command_type,
            "targets": [t.model_dump(mode="json") for t in cmd.targets],
            "sent_at": time.time(),
            "timeout_ms": cmd.timeout_ms or 3000,
            "event": event,
        }

        if self._dispatch_to_pi_callback:
            packet = {
                "message_type": "rover_command",
                "cmd_id": cmd.cmd_id,
                "target": "arm",
                "command_type": cmd.command_type,
                "timeout_ms": cmd.timeout_ms,
                "targets": [t.model_dump(mode="json") for t in cmd.targets],
            }
            delivered = await self._dispatch_to_pi_callback(packet)
            if delivered:
                if event.current_state in (CommandStateEnum.COMMAND_RECEIVED, CommandStateEnum.COMMAND_VALIDATED):
                    event.current_state = CommandStateEnum.PI_RECEIVED
                    event.pi_timestamp = datetime.now(timezone.utc).isoformat()
                    await self.broadcast_event(event)
            else:
                event.current_state = CommandStateEnum.TIMED_OUT
                event.error_details = "Failed to dispatch arm command to Pi 5 gateway."
                await self.broadcast_event(event)
                return False, event.error_details, event
        else:
            event.current_state = CommandStateEnum.TIMED_OUT
            event.error_details = "Pi gateway dispatcher offline."
            await self.broadcast_event(event)
            return False, event.error_details, event

        return True, "Arm command dispatched to Pi 5 gateway.", event

    async def handle_acknowledgement(self, ack: CommandAckMessage):
        """Process incoming acknowledgement from Pi gateway or ESP32."""
        cmd_info = self._active_commands.get(ack.cmd_id)
        if not cmd_info:
            return

        event: CommandLifecycleEvent = cmd_info["event"]
        now = time.time()
        round_trip_ms = (now - cmd_info["sent_at"]) * 1000.0
        event.round_trip_latency_ms = round(round_trip_ms, 2)

        if ack.source == "pi5_gateway":
            event.pi_timestamp = ack.timestamp
            event.current_state = ack.state
        elif ack.source in ("esp32_drive", "esp32_arm"):
            event.esp32_timestamp = ack.timestamp
            event.current_state = ack.state

        if ack.error_code:
            event.error_details = ack.error_code

        await self.broadcast_event(event)

        # Remove from active tracking if reached terminal state
        if event.current_state in (
            CommandStateEnum.CONTROLLER_ACKNOWLEDGED,
            CommandStateEnum.OUTPUT_APPLIED,
            CommandStateEnum.EXECUTION_VERIFIED,
            CommandStateEnum.REJECTED,
            CommandStateEnum.TIMED_OUT,
            CommandStateEnum.FAILED,
            CommandStateEnum.CANCELLED,
            CommandStateEnum.ACK_UNAVAILABLE,
            CommandStateEnum.APPLICATION_UNREPORTED,
        ):
            self._active_commands.pop(ack.cmd_id, None)

    async def record_physical_movement_verified(self, cmd_id: str):
        """Record physical execution verification when sensor feedback explicitly confirms it."""
        cmd_info = self._active_commands.get(cmd_id)
        if not cmd_info:
            return
        event: CommandLifecycleEvent = cmd_info["event"]
        event.current_state = CommandStateEnum.EXECUTION_VERIFIED
        await self.broadcast_event(event)
        self._active_commands.pop(cmd_id, None)

    async def on_safety_failsafe(self):
        """Callback triggered when safety engine latches a fault or emergency stop occurs."""
        for cmd_id, cmd_info in list(self._active_commands.items()):
            event: CommandLifecycleEvent = cmd_info["event"]
            event.current_state = CommandStateEnum.CANCELLED
            event.error_details = "Safety failsafe triggered."
            await self.broadcast_event(event)
        self._active_commands.clear()


command_manager = CommandLifecycleManager()
