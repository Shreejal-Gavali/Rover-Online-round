from datetime import datetime, timezone
from typing import Any
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.core.config import settings
from app.core.security import get_authenticated_operator
from app.schemas.device import SystemStatusResponse
from app.schemas.command import (
    OperatorDriveCommand,
    OperatorArmCommand,
    CommandLifecycleEvent,
)
from app.schemas.telemetry import DataLoggerSample, RoverMode
from app.safety.safety_engine import safety_engine
from app.services.command_manager import command_manager
from app.services.data_logger_service import data_logger_service
from app.database.repository import TelemetryRepository
from app.services.state_manager import StateManager
from app.adapters.mock_adapters import get_mock_gateway

router = APIRouter(prefix="/api/v1", tags=["API v1 Architecture"])

_state_manager_ref: StateManager | None = None


def set_state_manager_ref(mgr: StateManager):
    global _state_manager_ref
    _state_manager_ref = mgr


def get_active_state_manager() -> StateManager:
    global _state_manager_ref
    if _state_manager_ref is None:
        from app.db.database import get_db
        _state_manager_ref = StateManager(db=get_db())
    return _state_manager_ref


# --- 1. System Status & Safety Endpoints ---
@router.get("/system/status", response_model=SystemStatusResponse)
async def get_system_status():
    """Return comprehensive system mode, arming state, active faults, and link states."""
    return SystemStatusResponse(
        system_mode=settings.mode,
        software_arming_state=safety_engine.arming_state,
        hardware_drive_authorized=settings.hardware_drive_authorized,
        gateway_link_state=safety_engine.gateway_link,
        drive_controller_link=safety_engine.drive_controller_link,
        arm_controller_link=safety_engine.arm_controller_link,
        data_logger_link=safety_engine.data_logger_link,
        active_fault=safety_engine.active_fault,
        server_time=datetime.now(timezone.utc).isoformat(),
    )


@router.post("/safety/arm")
async def arm_rover(user: str = Depends(get_authenticated_operator)):
    """Operator request to arm rover software."""
    safety_engine.record_operator_activity()
    success, message = await safety_engine.arm_rover()
    if not success:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=message)
    return {"status": "SUCCESS", "arming_state": safety_engine.arming_state.value, "message": message}


@router.post("/safety/disarm")
async def disarm_rover(
    reason: str = Query("Operator API request", description="Reason for disarming"),
    user: str = Depends(get_authenticated_operator),
):
    """Operator request to disarm rover software."""
    safety_engine.record_operator_activity()
    success, message = await safety_engine.disarm_rover(reason=reason)
    return {"status": "SUCCESS", "arming_state": safety_engine.arming_state.value, "message": message}


class ModeToggleRequest(BaseModel):
    mode: RoverMode


@router.post("/safety/mode")
async def set_operation_mode(
    req: ModeToggleRequest,
    user: str = Depends(get_authenticated_operator),
):
    """Switch operation mode between autonomous (hands-free) and full_controlled (manual)."""
    from app.api.websocket import operator_ws_manager, legacy_ws_manager, rover_ws_manager

    safety_engine.record_operator_activity()
    state_mgr = get_active_state_manager()
    ctx = state_mgr.set_operator_mode(req.mode)
    delivered = await rover_ws_manager.broadcast({"type": "MODE_CHANGE", "mode": req.mode.value})
    snapshot = state_mgr.get_snapshot()

    await operator_ws_manager.broadcast(snapshot)
    await legacy_ws_manager.broadcast(snapshot)

    return {
        "status": "SUCCESS" if delivered or settings.mode == "SIMULATION" else "NOT_DELIVERED",
        "delivered_to_pi": delivered,
        "mode": req.mode.value,
        "autonomy_active": ctx.autonomy_active,
        "mode_context": ctx.model_dump(mode="json"),
    }


class MissionCommandRequest(BaseModel):
    command: str
    round_s: float | None = None
    round: str | None = None


@router.post("/mission/command")
async def mission_command(
    req: MissionCommandRequest,
    user: str = Depends(get_authenticated_operator),
):
    """Start, INHIBIT, DISARM, DECLARE_FAILURE, TAKEOVER_MANUAL -> the rover's mission."""
    from app.api.websocket import send_mission_command
    success, message = await send_mission_command(req.model_dump())
    if not success:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=message)
    return {"status": "SUCCESS", "command": req.command.upper(), "message": message}


@router.post("/safety/clear-fault")
async def clear_fault(user: str = Depends(get_authenticated_operator)):
    """Clear latched fault and return system to DISARMED state."""
    safety_engine.record_operator_activity()
    success, message = await safety_engine.clear_fault()
    return {"status": "SUCCESS", "arming_state": safety_engine.arming_state.value, "message": message}


# --- 2. High-Level Commands Endpoints ---
@router.post("/commands/drive", response_model=CommandLifecycleEvent)
async def submit_drive_command(
    cmd: OperatorDriveCommand,
    user: str = Depends(get_authenticated_operator),
):
    """
    Submit an operator high-level drive command (FORWARD, REVERSE, LEFT, RIGHT, STOP).
    Validates safety gates and relays to Pi 5 without performing motor mixing.
    """
    if get_active_state_manager().is_autonomy_active():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Blocked: AUTONOMY hands-free mode is active",
        )
    success, message, event = await command_manager.submit_drive_command(cmd)
    if not success and event.current_state.value == "REJECTED":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=message)
    return event


@router.post("/commands/arm", response_model=CommandLifecycleEvent)
async def submit_arm_command(
    cmd: OperatorArmCommand,
    user: str = Depends(get_authenticated_operator),
):
    """
    Submit an operator robotic arm command.
    Relays actuator targets to Pi 5 gateway.
    """
    if get_active_state_manager().is_autonomy_active():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Blocked: AUTONOMY hands-free mode is active",
        )
    success, message, event = await command_manager.submit_arm_command(cmd)
    if not success and event.current_state.value == "REJECTED":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=message)
    return event


@router.get("/commands/history")
async def list_command_history(
    limit: int = Query(50, ge=1, le=200),
    user: str = Depends(get_authenticated_operator),
):
    """List recent command lifecycle history."""
    from app.database.connection import db
    rows = await db.execute_query(
        """
        SELECT cmd_id, created_at, target_subsystem, command_type, payload_text,
               final_lifecycle_state, ack_received_at, round_trip_latency_ms, error_details
        FROM command_history
        ORDER BY created_at DESC
        LIMIT ?
        """,
        (limit,),
    )
    return rows


# --- 3. Telemetry & Data Logger Endpoints ---
@router.get("/telemetry/snapshot")
async def get_telemetry_snapshot():
    """Return authoritative telemetry snapshot with all 6 wheel channels."""
    mgr = get_active_state_manager()
    return mgr.get_snapshot()


@router.get("/telemetry/history")
async def get_telemetry_history(
    channel: str | None = Query(None, description="Channel name (e.g. wheel_rpm_fl)"),
    source: str | None = Query(None, description="Source identifier (e.g. esp32_locomotion)"),
    start_time: str | None = Query(None, description="ISO-8601 start timestamp"),
    end_time: str | None = Query(None, description="ISO-8601 end timestamp"),
    limit: int = Query(100, ge=1, le=1000),
):
    """Query historical telemetry channels from SQLite."""
    channel_val = channel if isinstance(channel, str) else None
    source_val = source if isinstance(source, str) else None
    start_time_val = start_time if isinstance(start_time, str) else None
    end_time_val = end_time if isinstance(end_time, str) else None
    limit_val = limit if isinstance(limit, int) else 100

    return await TelemetryRepository.query_history(
        channel_name=channel_val,
        source_identifier=source_val,
        start_time=start_time_val,
        end_time=end_time_val,
        limit=limit_val,
    )


@router.get("/telemetry/export")
async def export_telemetry_csv(
    channel: str | None = Query(None),
    source: str | None = Query(None),
    start_time: str | None = Query(None),
    end_time: str | None = Query(None),
    user: str = Depends(get_authenticated_operator),
):
    """Stream telemetry history as CSV chunks without buffering entire dataset in memory."""
    channel_val = channel if isinstance(channel, str) else None
    source_val = source if isinstance(source, str) else None
    start_time_val = start_time if isinstance(start_time, str) else None
    end_time_val = end_time if isinstance(end_time, str) else None

    stream_generator = TelemetryRepository.export_csv_stream(
        channel_name=channel_val,
        source_identifier=source_val,
        start_time=start_time_val,
        end_time=end_time_val,
    )
    timestamp_str = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    filename = f"telemetry_{timestamp_str}.csv"
    return StreamingResponse(
        stream_generator,
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/data-logger/latest")
async def get_data_logger_latest():
    """Return latest environmental sensor readings from the data logger."""
    return data_logger_service.get_latest()


@router.post("/data-logger/ingest")
async def ingest_data_logger_samples(
    samples: list[DataLoggerSample],
):
    """Ingest and persist raw data logger samples."""
    count = await data_logger_service.ingest_and_persist(samples)
    return {"status": "SUCCESS", "accepted_samples": count}


# --- 4. Simulation Control & Failure Injection (Stage 5 Verification) ---
@router.get("/simulation/status")
async def get_simulation_status():
    """Return status of all simulated mock devices and 6-wheel channels."""
    gateway = get_mock_gateway()
    return {
        "devices": gateway.get_devices_status(),
        "wheel_rpms": gateway.esp32_locomotion.wheel_rpms,
        "wheel_encoders": gateway.esp32_locomotion.wheel_encoders,
        "wheel_states": gateway.esp32_locomotion.wheel_states,
        "arm_joints": gateway.esp32_arm.current_joints,
        "gripper": {
            "position": gateway.esp32_arm.gripper_position,
            "force": gateway.esp32_arm.gripper_force,
        },
        "data_logger": {
            "temp": gateway.data_logger.temperature,
            "humidity": gateway.data_logger.humidity,
            "pressure": gateway.data_logger.pressure,
        },
    }


@router.post("/simulation/device-link")
async def toggle_device_link(
    device: str = Query(..., description="Device name (pi5_gateway, esp32_locomotion, esp32_arm, data_logger)"),
    connected: bool = Query(..., description="Connection status"),
    user: str = Depends(get_authenticated_operator),
):
    """Simulate link failure or recovery for a hardware subsystem."""
    gateway = get_mock_gateway()
    gateway.set_device_connected(device, connected)
    mgr = get_active_state_manager()
    mgr.set_devices_override(gateway.get_devices_status())
    return {
        "status": "SUCCESS",
        "device": device,
        "connected": connected,
        "current_status": gateway.get_devices_status(),
    }


@router.post("/simulation/motor-fault")
async def inject_simulated_motor_fault(
    wheel: str = Query(..., description="Wheel channel (FL, ML, RL, FR, MR, RR)"),
    fault_code: str = Query("MOTOR_OVERCURRENT", description="Simulated fault code"),
    user: str = Depends(get_authenticated_operator),
):
    """Simulate hardware motor fault on an individual wheel channel."""
    gateway = get_mock_gateway()
    gateway.esp32_locomotion.inject_fault(wheel, fault_code)
    return {
        "status": "SUCCESS",
        "wheel": wheel.upper(),
        "motor_state": "FAULT",
        "fault_code": fault_code,
    }


@router.post("/simulation/clear-motor-fault")
async def clear_simulated_motor_fault(
    wheel: str = Query(..., description="Wheel channel (FL, ML, RL, FR, MR, RR)"),
    user: str = Depends(get_authenticated_operator),
):
    """Clear simulated hardware motor fault on an individual wheel channel."""
    gateway = get_mock_gateway()
    gateway.esp32_locomotion.clear_fault(wheel)
    return {
        "status": "SUCCESS",
        "wheel": wheel.upper(),
        "motor_state": "STOPPED",
    }


@router.post("/simulation/reset")
async def reset_simulation_environment(
    user: str = Depends(get_authenticated_operator),
):
    """Reset all mock devices, wheels, and joints to healthy initial state."""
    gateway = get_mock_gateway()
    for dev in ("pi5_gateway", "esp32_locomotion", "esp32_arm", "data_logger"):
        gateway.set_device_connected(dev, True)
    for ch in ("fl", "ml", "rl", "fr", "mr", "rr"):
        gateway.esp32_locomotion.clear_fault(ch)
        gateway.esp32_locomotion.set_wheel_target(ch, 0.0)
    gateway.esp32_locomotion.current_speed = 0.0
    gateway.esp32_locomotion.target_speed = 0.0
    mgr = get_active_state_manager()
    mgr.set_devices_override(gateway.get_devices_status())
    return {"status": "SUCCESS", "message": "Simulation environment reset to healthy nominal state."}
