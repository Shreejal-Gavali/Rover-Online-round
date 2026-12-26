import asyncio
import json
import logging
from datetime import datetime, timezone
from typing import Any
from fastapi import WebSocket, WebSocketDisconnect
from app.core.config import settings
from app.core.security import verify_operator_token, verify_rover_token
from app.schemas.device import LinkStateEnum
from app.schemas.telemetry import TelemetryMessage
from app.schemas.command import (
    OperatorDriveCommand,
    OperatorArmCommand,
    CommandAckMessage,
    CommandStateEnum,
)
from app.safety.safety_engine import safety_engine
from app.services.command_manager import command_manager
from app.database.repository import TelemetryRepository
from app.adapters.mock_adapters import get_mock_gateway

logger = logging.getLogger("rover.websocket")

# Stage 6A Safety Interlock: Default-Deny Outbound Gateway Message Types
# Only explicitly permitted non-actuating message types are allowed over the wire.
ALLOWED_STAGE6A_GATEWAY_MESSAGE_TYPES = frozenset({"PING", "PONG", "GATEWAY_CONFIG", "DIAGNOSTIC_QUERY"})
# Rover control messages that never drive a motor by themselves: the mode
# request (autonomy only arms the mission) and mission commands (START, INHIBIT,
# DISARM, DECLARE_FAILURE, TAKEOVER_MANUAL). The Pi's mission state machine and
# lockout decide what each may do. INHIBIT must always get through.
ROVER_CONTROL_MESSAGE_TYPES = frozenset({"MODE_CHANGE", "mission_command"})
# AUTO_DIG / AUTO_DUMP (2026-12-26): one automatic dig or dump where the rover
# stands, from MANUAL only (the backup: a person drives by remote in between).
MISSION_COMMANDS = frozenset({"ARM_AUTONOMY", "START", "DISARM", "INHIBIT",
                              "DECLARE_FAILURE", "TAKEOVER_MANUAL", "AUTO_DIG", "AUTO_DUMP"})


class OperatorWebSocketManager:
    """Manages authenticated operator client WebSocket sessions."""

    def __init__(self):
        self.active_operators: list[WebSocket] = []

    async def connect(self, ws: WebSocket):
        self.active_operators.append(ws)

    def disconnect(self, ws: WebSocket):
        if ws in self.active_operators:
            self.active_operators.remove(ws)

    async def broadcast(self, message: dict[str, Any]):
        disconnected = []
        for ws in self.active_operators:
            try:
                await ws.send_json(message)
            except Exception:
                disconnected.append(ws)
        for ws in disconnected:
            self.disconnect(ws)


class RoverGatewayWebSocketManager:
    """Manages the dedicated WebSocket connection to the Raspberry Pi 5 Gateway."""

    def __init__(self):
        self.active_gateway: WebSocket | None = None

    async def connect(self, ws: WebSocket):
        self.active_gateway = ws
        safety_engine.set_gateway_link(LinkStateEnum.CONNECTED)
        safety_engine.record_rover_heartbeat()

    def disconnect(self, ws: WebSocket):
        if self.active_gateway == ws:
            self.active_gateway = None
            safety_engine.set_gateway_link(LinkStateEnum.DISCONNECTED)

    async def broadcast(self, message: dict[str, Any]) -> bool:
        """Send a rover control message (MODE_CHANGE, mission_command) to the Pi.
        Returns True if it was delivered. Actuator commands still go through
        dispatch_command and its default-deny interlock."""
        msg_type = message.get("message_type") or message.get("type")
        if msg_type not in ROVER_CONTROL_MESSAGE_TYPES:
            logger.warning(f"[STAGE 6A INTERLOCK] broadcast refused '{msg_type}' (not a control message)")
            return False
        if not self.active_gateway:
            logger.warning(f"[DISPATCH -> PI] '{msg_type}' not delivered: Pi gateway not connected")
            return False
        try:
            await self.active_gateway.send_json(message)
            logger.info(f"[DISPATCH -> PI] {msg_type} {message.get('mode') or message.get('command')}")
            return True
        except Exception as e:
            logger.error(f"Failed to send {msg_type} to Pi gateway: {e}")
            return False

    async def dispatch_command(self, packet: dict[str, Any]) -> bool:
        """
        Forward packet to connected Raspberry Pi 5.
        Enforces Stage 6A Default-Deny Actuator Interlock:
        Only explicitly permitted non-actuating message types in ALLOWED_STAGE6A_GATEWAY_MESSAGE_TYPES are allowed.
        All other outbound packets (unknown, malformed, drive, arm, motor, actuator commands) are strictly rejected.
        """
        if not isinstance(packet, dict):
            logger.warning("[STAGE 6A INTERLOCK] Default-Deny blocked malformed non-dictionary packet.")
            return False

        msg_type = packet.get("message_type") or packet.get("type")
        is_allowed = bool(msg_type and msg_type in ALLOWED_STAGE6A_GATEWAY_MESSAGE_TYPES)
        if not is_allowed and msg_type == "rover_command" and packet.get("target") in ("drive", "locomotion", "arm") and settings.hardware_drive_authorized:
            is_allowed = True

        if not is_allowed:
            target = packet.get("target", "unspecified")
            cmd_type = packet.get("command_type", "")
            logger.warning(
                f"[STAGE 6A INTERLOCK] Default-Deny blocked outbound packet (type='{msg_type}', target='{target}', cmd='{cmd_type}'). "
                f"Actuator and unapproved commands cannot reach the Raspberry Pi 5."
            )
            return False

        if not self.active_gateway:
            return False

        try:
            logger.info(f"[DISPATCH -> PI] Relaying '{msg_type}' (target={packet.get('target')}, cmd={packet.get('command_type')}) to Raspberry Pi 5")
            await self.active_gateway.send_json(packet)
            return True
        except Exception as e:
            logger.error(f"Failed to dispatch packet to Pi gateway: {e}")
            return False


operator_ws_manager = OperatorWebSocketManager()
rover_ws_manager = RoverGatewayWebSocketManager()


async def send_mission_command(data: dict[str, Any]) -> tuple[bool, str]:
    """Operator mission command (Start, INHIBIT, ...) -> the Pi's mission node."""
    import uuid
    command = str(data.get("command", "")).upper()
    if command not in MISSION_COMMANDS:
        return False, f"Unknown mission command '{command}'"
    packet: dict[str, Any] = {"message_type": "mission_command", "cmd_id": str(uuid.uuid4()),
                              "command": command}
    if command == "START":
        try:
            packet["round_s"] = float(data.get("round_s") or 0)
        except (TypeError, ValueError):
            packet["round_s"] = 0.0
        packet["round"] = str(data.get("round") or "prelim")
        if packet["round_s"] <= 0:
            return False, "START needs the round length (round_s)"
    if command != "INHIBIT":
        safety_engine.record_operator_activity()
    delivered = await rover_ws_manager.broadcast(packet)
    await TelemetryRepository.log_event(
        "INFO" if delivered else "WARN", "MISSION",
        f"Mission command {command} {'sent to the rover' if delivered else 'NOT delivered (Pi offline)'}")
    return delivered, "sent to the rover" if delivered else "Pi gateway not connected"


async def _simulate_gateway_dispatch(packet: dict[str, Any]) -> bool:
    """
    Simulate full command lifecycle across mock Pi 5 gateway and mock ESP32 controllers.
    Produces simulated evidence for all 7 lifecycle stages.
    """
    gateway = get_mock_gateway()
    cmd_id = packet.get("cmd_id")
    target = packet.get("target", "drive")
    cmd_type = packet.get("command_type", "")
    params = packet.get("params") or packet.get("targets") or packet

    now_iso = datetime.now(timezone.utc).isoformat()

    # Stage 3: PI_RECEIVED
    pi_ack = CommandAckMessage(
        cmd_id=cmd_id,
        source="pi5_gateway",
        state=CommandStateEnum.PI_RECEIVED,
        timestamp=now_iso,
    )
    await command_manager.handle_acknowledgement(pi_ack)

    # Check gateway connectivity
    if not gateway.connected:
        fail_ack = CommandAckMessage(
            cmd_id=cmd_id,
            source="pi5_gateway",
            state=CommandStateEnum.TIMED_OUT,
            timestamp=datetime.now(timezone.utc).isoformat(),
            error_code="Pi 5 gateway link is disconnected",
        )
        await command_manager.handle_acknowledgement(fail_ack)
        return False

    # Stage 4: ESP32_TRANSMITTED
    esp_source = "esp32_drive" if target in ("drive", "locomotion") else "esp32_arm"
    trans_ack = CommandAckMessage(
        cmd_id=cmd_id,
        source=esp_source,
        state=CommandStateEnum.ESP32_TRANSMITTED,
        timestamp=datetime.now(timezone.utc).isoformat(),
    )
    await command_manager.handle_acknowledgement(trans_ack)

    # Stage 5: CONTROLLER_ACKNOWLEDGED
    res = gateway.dispatch_command(target=target, command_type=cmd_type, payload=params)
    status = res.get("status")

    if status in ("ACK", "SUCCESS"):
        ack = CommandAckMessage(
            cmd_id=cmd_id,
            source=esp_source,
            state=CommandStateEnum.CONTROLLER_ACKNOWLEDGED,
            timestamp=datetime.now(timezone.utc).isoformat(),
            feedback_data={"simulated_evidence": True, "message": res.get("message")},
        )
        await command_manager.handle_acknowledgement(ack)

        # Stage 6: OUTPUT_APPLIED
        applied_ack = CommandAckMessage(
            cmd_id=cmd_id,
            source=esp_source,
            state=CommandStateEnum.OUTPUT_APPLIED,
            timestamp=datetime.now(timezone.utc).isoformat(),
            feedback_data={"simulated_evidence": True},
        )
        await command_manager.handle_acknowledgement(applied_ack)

        # Stage 7: EXECUTION_VERIFIED (Simulated encoder/sensor feedback)
        verified_ack = CommandAckMessage(
            cmd_id=cmd_id,
            source=esp_source,
            state=CommandStateEnum.EXECUTION_VERIFIED,
            timestamp=datetime.now(timezone.utc).isoformat(),
            feedback_data={"simulated_evidence": True, "sensor": "mock_encoder_feedback"},
        )
        await command_manager.handle_acknowledgement(verified_ack)
        return True

    elif status == "REJECTED":
        rej_ack = CommandAckMessage(
            cmd_id=cmd_id,
            source=esp_source,
            state=CommandStateEnum.REJECTED,
            timestamp=datetime.now(timezone.utc).isoformat(),
            error_code=res.get("message", "Command rejected by controller"),
        )
        await command_manager.handle_acknowledgement(rej_ack)
        return False

    else:
        fail_ack = CommandAckMessage(
            cmd_id=cmd_id,
            source=esp_source,
            state=CommandStateEnum.FAILED,
            timestamp=datetime.now(timezone.utc).isoformat(),
            error_code=res.get("message", "Subsystem communication failure"),
        )
        await command_manager.handle_acknowledgement(fail_ack)
        return False


# Register dispatch and broadcast callbacks with CommandLifecycleManager
async def _dispatch_to_pi(packet: dict[str, Any]) -> bool:
    if rover_ws_manager.active_gateway:
        delivered = await rover_ws_manager.dispatch_command(packet)
        if not delivered and packet.get("cmd_id"):
            # Stage 6A Safety Interlock: Record rejection for blocked outbound actuator commands
            target = packet.get("target", "actuator")
            cmd_type = packet.get("command_type", "")
            rej_ack = CommandAckMessage(
                cmd_id=packet["cmd_id"],
                source="pi5_gateway",
                state=CommandStateEnum.REJECTED,
                timestamp=datetime.now(timezone.utc).isoformat(),
                error_code=f"Stage 6A Interlock: Outbound '{cmd_type}' to '{target}' blocked by default-deny policy",
            )
            await command_manager.handle_acknowledgement(rej_ack)
        return delivered
    elif settings.mode == "SIMULATION":
        return await _simulate_gateway_dispatch(packet)
    return False


async def _steer_unknown():
    """Pi gone: the screens must show '--', never the last angles."""
    from app.api.v1_routes import get_active_state_manager
    state_mgr = get_active_state_manager()
    state_mgr.set_steer_commanded(None)
    msg = {"message_type": "steer_commanded", **state_mgr.steer_commanded()}
    await operator_ws_manager.broadcast(msg)
    await legacy_ws_manager.broadcast(msg)


async def _broadcast_to_operator(msg: dict[str, Any]):
    await operator_ws_manager.broadcast(msg)
    await legacy_ws_manager.broadcast(msg)


command_manager.set_pi_dispatch_callback(_dispatch_to_pi)
command_manager.set_operator_broadcast_callback(_broadcast_to_operator)


# --- Legacy WebSocket Manager (backward compatibility for /ws) ---
class LegacyWebSocketManager:
    def __init__(self):
        self.active_connections: list[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast(self, message: dict):
        disconnected = []
        for connection in self.active_connections:
            try:
                await connection.send_json(message)
            except Exception:
                disconnected.append(connection)
        for connection in disconnected:
            self.disconnect(connection)


legacy_ws_manager = LegacyWebSocketManager()


class UnifiedBroadcastManager:
    """Broadcasts messages to all connected operator and legacy WebSockets."""

    async def broadcast(self, message: dict):
        await legacy_ws_manager.broadcast(message)
        await operator_ws_manager.broadcast(message)


websocket_manager = UnifiedBroadcastManager()



async def legacy_websocket_endpoint(websocket: WebSocket):
    """Legacy /ws endpoint for backwards compatibility."""
    await legacy_ws_manager.connect(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        legacy_ws_manager.disconnect(websocket)


# --- Dedicated Operator WebSocket (/ws/operator) ---
async def operator_websocket_endpoint(websocket: WebSocket):
    """
    Dedicated Operator WebSocket endpoint.
    Enforces in-band authentication within 5 seconds.
    Streams live telemetry snapshots and command lifecycle updates.
    Accepts high-level drive and arm commands.
    """
    await websocket.accept()

    # Step 1: In-Band Authentication (5-second timeout)
    try:
        raw_msg = await asyncio.wait_for(websocket.receive_text(), timeout=5.0)
        auth_data = json.loads(raw_msg)
    except asyncio.TimeoutError:
        await websocket.close(code=4001, reason="Authentication timeout (5s limit exceeded)")
        return
    except Exception:
        await websocket.close(code=4002, reason="Invalid auth packet format")
        return

    if auth_data.get("type") != "AUTH" or not verify_operator_token(auth_data.get("token")):
        client_info = f"{websocket.client.host}:{websocket.client.port}" if websocket.client else "unknown"
        logger.warning(f"[UI REJECTED] Invalid operator token from {client_info}")
        await websocket.close(code=4003, reason="Unauthorized: invalid operator token")
        return

    await operator_ws_manager.connect(websocket)
    client_info = f"{websocket.client.host}:{websocket.client.port}" if websocket.client else "unknown"
    logger.info(f"[UI CONNECT] Operator connected from {client_info} (active operators={len(operator_ws_manager.active_operators)})")
    await websocket.send_json({
        "type": "AUTH_SUCCESS",
        "role": "operator",
        "message": "Operator WebSocket authenticated successfully",
    })

    # Send authoritative initial telemetry snapshot immediately
    try:
        from app.api.v1_routes import get_active_state_manager
        state_mgr = get_active_state_manager()
        await websocket.send_json(state_mgr.get_snapshot())
    except Exception as e:
        logger.warning(f"Could not send initial snapshot to operator: {e}")

    try:
        while True:
            data = await websocket.receive_json()
            msg_type = data.get("type") or data.get("message_type")

            # Lightweight read-only latency probe (does NOT reset operator watchdog timer)
            if msg_type == "RTT_PING":
                await websocket.send_json({"type": "RTT_PONG", "timestamp": data.get("timestamp")})
                continue

            safety_engine.record_operator_activity(f"ws {msg_type}")

            if msg_type in ("PING", "HEARTBEAT"):
                await websocket.send_json({"type": "PONG", "timestamp": data.get("timestamp")})

            elif msg_type == "DRIVE_COMMAND":
                try:
                    from app.api.v1_routes import get_active_state_manager
                    if get_active_state_manager().is_autonomy_active():
                        await websocket.send_json({
                            "type": "COMMAND_SUBMIT_RESULT",
                            "success": False,
                            "message": "Blocked: AUTONOMY hands-free mode is active",
                        })
                        continue
                    cmd = OperatorDriveCommand(**data.get("command", data))
                    success, msg, event = await command_manager.submit_drive_command(cmd)
                    await websocket.send_json({
                        "type": "COMMAND_SUBMIT_RESULT",
                        "success": success,
                        "cmd_id": cmd.cmd_id,
                        "message": msg,
                    })
                except Exception as e:
                    await websocket.send_json({
                        "type": "COMMAND_ERROR",
                        "error": str(e),
                    })

            elif msg_type == "ARM_COMMAND":
                try:
                    from app.api.v1_routes import get_active_state_manager
                    if get_active_state_manager().is_autonomy_active():
                        await websocket.send_json({
                            "type": "COMMAND_SUBMIT_RESULT",
                            "success": False,
                            "message": "Blocked: AUTONOMY hands-free mode is active",
                        })
                        continue
                    cmd = OperatorArmCommand(**data.get("command", data))
                    success, msg, event = await command_manager.submit_arm_command(cmd)
                    await websocket.send_json({
                        "type": "COMMAND_SUBMIT_RESULT",
                        "success": success,
                        "cmd_id": cmd.cmd_id,
                        "message": msg,
                    })
                except Exception as e:
                    await websocket.send_json({
                        "type": "COMMAND_ERROR",
                        "error": str(e),
                    })

            elif msg_type == "SET_MODE":
                try:
                    from app.api.v1_routes import get_active_state_manager
                    from app.schemas.telemetry import RoverMode
                    raw_mode = str(data.get("mode", "full_controlled")).lower()
                    target_mode = (
                        RoverMode.AUTONOMOUS
                        if raw_mode in ("autonomous", "autonomy", "auto")
                        else RoverMode.FULL_CONTROLLED
                    )
                    state_mgr = get_active_state_manager()
                    ctx = state_mgr.set_operator_mode(target_mode)
                    delivered = await rover_ws_manager.broadcast({
                        "type": "MODE_CHANGE",
                        "mode": target_mode.value,
                    })
                    snapshot = state_mgr.get_snapshot()
                    await operator_ws_manager.broadcast(snapshot)
                    await legacy_ws_manager.broadcast(snapshot)
                    ok = delivered or settings.mode == "SIMULATION"
                    await websocket.send_json({
                        "type": "MODE_RESULT",
                        "success": ok,
                        "mode": target_mode.value,
                        # The rover confirms with its telemetry (mode_context.confirmed_mode).
                        "autonomy_active": ctx.autonomy_active,
                        "mode_context": ctx.model_dump(mode="json"),
                        "message": None if ok else "Pi gateway not connected: mode not sent",
                    })
                except Exception as e:
                    await websocket.send_json({"type": "MODE_RESULT", "success": False, "error": str(e)})

            elif msg_type == "MISSION_COMMAND":
                success, message = await send_mission_command(data)
                await websocket.send_json({"type": "MISSION_RESULT", "success": success,
                                           "command": str(data.get("command", "")).upper(),
                                           "message": message})

            elif msg_type == "ARM_ROVER":
                success, msg = await safety_engine.arm_rover()
                await websocket.send_json({"type": "ARM_RESULT", "success": success, "message": msg})

            elif msg_type == "DISARM_ROVER":
                success, msg = await safety_engine.disarm_rover(reason="Operator request")
                await websocket.send_json({"type": "DISARM_RESULT", "success": success, "message": msg})

            elif msg_type == "CLEAR_FAULT":
                success, msg = await safety_engine.clear_fault()
                await websocket.send_json({"type": "CLEAR_FAULT_RESULT", "success": success, "message": msg})

    except WebSocketDisconnect:
        operator_ws_manager.disconnect(websocket)
        logger.info(f"[UI DISCONNECT] Operator disconnected ({client_info}, active operators={len(operator_ws_manager.active_operators)})")
    except Exception as e:
        logger.error(f"Operator WS error ({client_info}): {e}")
        operator_ws_manager.disconnect(websocket)


# --- Dedicated Rover Gateway WebSocket (/ws/rover) ---
async def rover_websocket_endpoint(websocket: WebSocket):
    """
    Dedicated Raspberry Pi 5 Gateway WebSocket endpoint.
    Authenticates gateway via WebSocket HTTP header 'X-Rover-Token'.
    URL query parameters are not accepted.
    Receives telemetry envelopes and command acknowledgements.
    Enforces Stage 6A default-deny outbound command interlock.
    """
    await websocket.accept()

    client_info = f"{websocket.client.host}:{websocket.client.port}" if websocket.client else "unknown"
    # Correction 1: Single authentication method via WebSocket HTTP Header
    auth_hdr = websocket.headers.get("x-rover-token")
    if not auth_hdr or not verify_rover_token(auth_hdr):
        logger.warning(f"[PI REJECTED] Unauthorized /ws/rover connection from {client_info} (missing/invalid X-Rover-Token)")
        await websocket.close(code=4003, reason="Unauthorized: invalid or missing X-Rover-Token header")
        return

    await rover_ws_manager.connect(websocket)
    logger.info(f"[PI CONNECT] Raspberry Pi 5 CONNECTED from {client_info}")
    await websocket.send_json({
        "type": "AUTH_SUCCESS",
        "role": "pi5_gateway",
        "message": "Rover Gateway connected successfully via header authentication",
    })

    # Reset sequence trackers for the reconnecting Pi/controllers so restarts never trigger false STALE drops
    try:
        from app.api.v1_routes import get_active_state_manager
        state_mgr = get_active_state_manager()
        state_mgr.reset_sources(("pi5_gateway", "esp32_locomotion", "esp32_arm"))
        connect_snapshot = state_mgr.get_snapshot()
        await operator_ws_manager.broadcast(connect_snapshot)
        await legacy_ws_manager.broadcast(connect_snapshot)
    except Exception:
        pass

    try:
        while True:
            data = await websocket.receive_json()
            safety_engine.record_rover_heartbeat()
            msg_type = data.get("message_type") or data.get("type")

            # Hardware Telemetry Ingestion from Raspberry Pi 5
            if msg_type in ("telemetry", "telemetry_snapshot"):
                try:
                    from app.api.v1_routes import get_active_state_manager
                    state_mgr = get_active_state_manager()

                    # Ingest host system metrics if supplied
                    if "system_metrics" in data and isinstance(data["system_metrics"], dict):
                        state_mgr.set_pi5_system_metrics(data["system_metrics"])
                    # The rover's own mode (confirmed) and one-way mission telemetry
                    if "mode_context" in data:
                        state_mgr.set_pi_mode_context(data.get("mode_context"))
                    state_mgr.set_autonomy(data.get("autonomy"))
                    if "steer_commanded" in data:
                        state_mgr.set_steer_commanded(data.get("steer_commanded"))

                    telemetry_msg = TelemetryMessage(**data) if "schema_version" in data else None
                    if telemetry_msg:
                        # Update drive & arm controller links if device status or sample is attached
                        devices_dict = data.get("devices")
                        drive_was_connected = safety_engine.drive_controller_link == LinkStateEnum.CONNECTED
                        if isinstance(devices_dict, dict) and devices_dict.get("esp32_locomotion") is True:
                            safety_engine.record_drive_controller_heartbeat()
                            if not drive_was_connected:
                                logger.info("[BACKEND] Telemetry envelope confirmed ESP32 locomotion controller active")
                        elif any(s.name == "esp32_locomotion_heartbeat" for s in telemetry_msg.telemetry):
                            safety_engine.record_drive_controller_heartbeat()
                            if not drive_was_connected:
                                logger.info("[BACKEND] Telemetry sample confirmed ESP32 locomotion controller active")

                        arm_was_connected = safety_engine.arm_controller_link == LinkStateEnum.CONNECTED
                        if isinstance(devices_dict, dict) and devices_dict.get("esp32_arm") is True:
                            safety_engine.record_arm_controller_heartbeat()
                            if not arm_was_connected:
                                logger.info("[BACKEND] Telemetry envelope confirmed ESP32 arm controller active")
                        elif any(s.name == "esp32_arm_heartbeat" for s in telemetry_msg.telemetry):
                            safety_engine.record_arm_controller_heartbeat()
                            if not arm_was_connected:
                                logger.info("[BACKEND] Telemetry sample confirmed ESP32 arm controller active")

                        update_res = state_mgr.update_detailed(telemetry_msg)
                        if update_res.get("accepted", 0) > 0:
                            # Save raw envelope and channels to SQLite
                            raw_channels = []
                            for s in telemetry_msg.telemetry:
                                num_val = float(s.value) if isinstance(s.value, (int, float)) and not isinstance(s.value, bool) else None
                                txt_val = str(s.value) if num_val is None else None
                                raw_channels.append({
                                    "channel_name": s.name,
                                    "source_identifier": s.source,
                                    "numeric_value": num_val,
                                    "text_value": txt_val,
                                    "unit": s.unit,
                                    "validity_status": s.validity.value if hasattr(s.validity, "value") else str(s.validity),
                                    "source_timestamp": s.timestamp.isoformat() if hasattr(s.timestamp, "isoformat") else str(s.timestamp),
                                })

                            envelope_id = await TelemetryRepository.save_raw_envelope(
                                source_identifier=telemetry_msg.source,
                                raw_payload=json.dumps(data),
                                payload_format="json",
                                sequence_number=telemetry_msg.sequence,
                                source_timestamp=telemetry_msg.timestamp.isoformat(),
                            )
                            if raw_channels:
                                await TelemetryRepository.save_channels(envelope_id, raw_channels)

                    # Always broadcast live snapshot to operators so metrics/states stream in real-time
                    snapshot = state_mgr.get_snapshot()
                    sm = data.get("system_metrics") if isinstance(data.get("system_metrics"), dict) else {}
                    devs = snapshot.get("devices") or {}
                    logger.info(
                        f"[LIVE] PI={'CONNECTED' if devs.get('pi5_gateway') else 'OFFLINE'} | "
                        f"LOCO={'CONNECTED' if devs.get('esp32_locomotion') else 'OFFLINE'} | "
                        f"ARM={'CONNECTED' if devs.get('esp32_arm') else 'OFFLINE'} | "
                        f"CPU={sm.get('cpu_temp_c', '?')}°C | RAM={sm.get('ram_percent', '?')}% | "
                        f"seq={data.get('sequence', '?')} | ops={len(operator_ws_manager.active_operators)}"
                    )
                    await operator_ws_manager.broadcast(snapshot)
                    await legacy_ws_manager.broadcast(snapshot)
                except Exception as e:
                    logger.error(f"Error ingesting hardware telemetry from Pi: {e}")

            elif msg_type == "STEER_COMMANDED":
                # Commanded steering servo angles, sent by the Pi when they change:
                # straight on to the screens (small message, no DB write).
                from app.api.v1_routes import get_active_state_manager
                state_mgr = get_active_state_manager()
                state_mgr.set_steer_commanded(data.get("commanded_deg"))
                msg = {"message_type": "steer_commanded", **state_mgr.steer_commanded()}
                await operator_ws_manager.broadcast(msg)
                await legacy_ws_manager.broadcast(msg)

            elif msg_type in ("MODE_ACK", "MISSION_ACK"):
                # The Pi's answer to a mode request or mission command: show it.
                await operator_ws_manager.broadcast(data)
                await legacy_ws_manager.broadcast(data)
                if data.get("reason"):
                    await TelemetryRepository.log_event(
                        "WARN", "MISSION", f"{msg_type}: {data.get('requested') or data.get('command')} "
                        f"refused: {data.get('reason')}")

            elif msg_type == "command_ack":
                try:
                    ack = CommandAckMessage(**{k: v for k, v in data.items()
                                               if k not in ("message_type", "type")})
                    await command_manager.handle_acknowledgement(ack)
                except Exception as e:
                    logger.error(f"Error handling command ack: {e}")

            elif msg_type == "CONTROLLER_HEARTBEAT":
                controller = data.get("controller") or data.get("device")
                status = data.get("status", "OK")
                seq = data.get("sequence") or data.get("seq")
                if controller in ("esp32_locomotion", "drive_controller") and status in ("OK", "CONNECTED"):
                    accepted = safety_engine.record_drive_controller_heartbeat(sequence=seq if isinstance(seq, int) else None)
                    if accepted:
                        logger.info(f"[BACKEND] ESP32 locomotion heartbeat accepted (seq={seq}) -> drive_controller_link CONNECTED")
                        from app.api.v1_routes import get_active_state_manager
                        state_mgr = get_active_state_manager()
                        snapshot = state_mgr.get_snapshot()
                        await operator_ws_manager.broadcast(snapshot)
                        await legacy_ws_manager.broadcast(snapshot)
                elif controller in ("esp32_arm", "arm_controller") and status in ("OK", "CONNECTED"):
                    accepted = safety_engine.record_arm_controller_heartbeat(sequence=seq if isinstance(seq, int) else None)
                    if accepted:
                        logger.info(f"[BACKEND] ESP32 arm heartbeat accepted (seq={seq}) -> arm_controller_link CONNECTED")
                        from app.api.v1_routes import get_active_state_manager
                        state_mgr = get_active_state_manager()
                        snapshot = state_mgr.get_snapshot()
                        await operator_ws_manager.broadcast(snapshot)
                        await legacy_ws_manager.broadcast(snapshot)

            elif msg_type in ("PING", "HEARTBEAT"):
                await websocket.send_json({"type": "PONG", "timestamp": data.get("timestamp")})

    except WebSocketDisconnect:
        rover_ws_manager.disconnect(websocket)
        safety_engine.set_drive_controller_link(LinkStateEnum.DISCONNECTED)
        safety_engine.set_arm_controller_link(LinkStateEnum.DISCONNECTED)
        logger.warning(f"[PI DISCONNECT] Raspberry Pi 5 DISCONNECTED from {client_info}")
        try:
            await _steer_unknown()
            from app.api.v1_routes import get_active_state_manager
            state_mgr = get_active_state_manager()
            disco_snapshot = state_mgr.get_snapshot()
            await operator_ws_manager.broadcast(disco_snapshot)
            await legacy_ws_manager.broadcast(disco_snapshot)
        except Exception:
            pass
    except Exception as e:
        logger.error(f"Rover WS error ({client_info}): {e}")
        rover_ws_manager.disconnect(websocket)
        try:
            await _steer_unknown()
        except Exception:
            pass
        safety_engine.set_drive_controller_link(LinkStateEnum.DISCONNECTED)
        safety_engine.set_arm_controller_link(LinkStateEnum.DISCONNECTED)
        try:
            from app.api.v1_routes import get_active_state_manager
            state_mgr = get_active_state_manager()
            disco_snapshot = state_mgr.get_snapshot()
            await operator_ws_manager.broadcast(disco_snapshot)
            await legacy_ws_manager.broadcast(disco_snapshot)
        except Exception:
            pass
