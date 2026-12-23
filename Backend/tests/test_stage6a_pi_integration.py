import pytest
import asyncio
import json
import time
from unittest.mock import AsyncMock, MagicMock
from datetime import datetime, timezone

from app.core.config import settings
from app.api.websocket import (
    rover_websocket_endpoint,
    rover_ws_manager,
    _dispatch_to_pi,
    ALLOWED_STAGE6A_GATEWAY_MESSAGE_TYPES,
)
from app.schemas.device import LinkStateEnum, SoftwareArmingState
from app.schemas.telemetry import TelemetryMessage, TelemetryValue, DataValidity
from app.schemas.command import (
    OperatorDriveCommand,
    HighLevelDriveParams,
    DriveIntentEnum,
    CommandStateEnum,
)
from app.safety.safety_engine import safety_engine
from app.services.state_manager import StateManager
from app.services.command_manager import command_manager
from app.adapters.mock_adapters import get_mock_gateway
from app.database.connection import db


@pytest.fixture(autouse=True)
def setup_test_environment():
    db.initialize_sync()
    safety_engine._active_fault = None
    safety_engine._arming_state = SoftwareArmingState.ARMED
    # Ensure gateway disconnected before each test
    rover_ws_manager.active_gateway = None
    safety_engine.set_gateway_link(LinkStateEnum.DISCONNECTED)


# ---------------------------------------------------------------------------
# Test 1: Stage 5 Simulation regression preserved
# ---------------------------------------------------------------------------
def test_stage5_simulation_regression_preserved():
    """Verify that Stage 5 mock adapters and 6-wheel physics remain completely operational."""
    mock_gateway = get_mock_gateway()
    assert mock_gateway.connected is True

    # 6 independent wheel channels exist
    loco = mock_gateway.esp32_locomotion
    assert len(loco.wheels) == 6
    for ch in ("fl", "ml", "rl", "fr", "mr", "rr"):
        assert ch in loco.wheels

    # Drive forward and verify physics update
    res = loco.process_command("HIGH_LEVEL_DRIVE", {"intent": "FORWARD", "linear_throttle": 1.0})
    assert res["status"] == "ACK"
    loco.update_physics(dt=1.0)
    for ch in ("fl", "ml", "rl", "fr", "mr", "rr"):
        assert loco.wheels[ch].current_rpm > 0.0

    # Stop and verify physics zeroing
    loco.process_command("HIGH_LEVEL_DRIVE", {"intent": "STOP"})
    loco.update_physics(dt=2.0)
    for ch in ("fl", "ml", "rl", "fr", "mr", "rr"):
        assert loco.wheels[ch].current_rpm == 0.0

    # Arm 5-DOF mock preserved
    arm = mock_gateway.esp32_arm
    res_arm = arm.process_command("ARM_ACTUATE", [{"actuator_id": "elbow_pitch", "target_value": 45.0, "unit": "deg"}])
    assert res_arm["status"] == "ACK"
    assert arm.target_joints["elbow_pitch"] == 45.0


# ---------------------------------------------------------------------------
# Test 2: Pi Authentication & Single Header Enforcement (No Query Param)
# ---------------------------------------------------------------------------
@pytest.mark.anyio
async def test_pi_authentication_and_query_param_rejection():
    """
    Verify:
    - Valid X-Rover-Token header succeeds.
    - Missing or invalid header is closed with code 4003.
    """
    # 1. Success via header
    ws_ok = AsyncMock()
    ws_ok.headers = {"x-rover-token": settings.network.rover_auth_token}
    ws_ok.receive_json.side_effect = [Exception("TestDisconnect")]

    await rover_websocket_endpoint(ws_ok)
    ws_ok.accept.assert_awaited_once()
    sent_msgs = [c.args[0] for c in ws_ok.send_json.await_args_list]
    assert any(m.get("type") == "AUTH_SUCCESS" and m.get("role") == "pi5_gateway" for m in sent_msgs)

    # 2. Rejection on missing header
    ws_no_header = AsyncMock()
    ws_no_header.headers = {}
    await rover_websocket_endpoint(ws_no_header)
    ws_no_header.close.assert_awaited_once()
    assert ws_no_header.close.await_args.kwargs.get("code") == 4003

    # 3. Rejection on invalid token header
    ws_bad_header = AsyncMock()
    ws_bad_header.headers = {"x-rover-token": "unauthorized-token-xyz"}
    await rover_websocket_endpoint(ws_bad_header)
    ws_bad_header.close.assert_awaited_once()
    assert ws_bad_header.close.await_args.kwargs.get("code") == 4003


# ---------------------------------------------------------------------------
# Test 3: Pi Heartbeat Reception & PONG Response
# ---------------------------------------------------------------------------
@pytest.mark.anyio
async def test_pi_heartbeat_reception_and_pong():
    """Verify that incoming PING/HEARTBEAT frames update heartbeat timestamp and return PONG."""
    ws = AsyncMock()
    ws.headers = {"x-rover-token": settings.network.rover_auth_token}

    ping_frame = {"type": "PING", "timestamp": "2026-11-18T12:00:00Z"}
    ws.receive_json.side_effect = [ping_frame, Exception("TestDisconnect")]

    old_hb = safety_engine._last_rover_heartbeat
    await asyncio.sleep(0.01)

    await rover_websocket_endpoint(ws)

    # Heartbeat was refreshed
    assert safety_engine._last_rover_heartbeat >= old_hb

    # PONG was sent
    sent_calls = [c.args[0] for c in ws.send_json.await_args_list]
    pong = next((m for m in sent_calls if m.get("type") == "PONG"), None)
    assert pong is not None
    assert pong.get("timestamp") == "2026-11-18T12:00:00Z"


# ---------------------------------------------------------------------------
# Test 4: Harmless Pi Telemetry Ingestion & Storage in SQLite
# ---------------------------------------------------------------------------
@pytest.mark.anyio
async def test_harmless_pi_telemetry_ingested_and_stored():
    """Verify that harmless Pi host telemetry is ingested, updates state_manager, and is written to SQLite."""
    ws = AsyncMock()
    ws.headers = {"x-rover-token": settings.network.rover_auth_token}

    now_iso = datetime.now(timezone.utc).isoformat()
    telemetry_packet = {
        "schema_version": "1.0",
        "message_type": "telemetry",
        "source": "pi5_gateway",
        "sequence": 1001,
        "timestamp": now_iso,
        "telemetry": [
            {
                "name": "pi5_cpu_temperature",
                "value": 43.8,
                "unit": "°C",
                "validity": "valid",
                "timestamp": now_iso,
                "source": "pi5_gateway",
                "sequence": 1001,
            },
            {
                "name": "pi5_uptime_seconds",
                "value": 3600.5,
                "unit": "s",
                "validity": "valid",
                "timestamp": now_iso,
                "source": "pi5_gateway",
                "sequence": 1001,
            },
        ],
    }

    ws.receive_json.side_effect = [telemetry_packet, Exception("TestDisconnect")]

    await rover_websocket_endpoint(ws)

    # Verify state_manager received harmless telemetry
    from app.api.v1_routes import get_active_state_manager
    state_mgr = get_active_state_manager()
    snapshot = state_mgr.get_snapshot()

    cpu_sample = next((s for s in snapshot["telemetry"] if s.get("name") == "pi5_cpu_temperature"), None)
    assert cpu_sample is not None
    assert cpu_sample["value"] == 43.8
    assert cpu_sample["source"] == "pi5_gateway"
    assert snapshot["data_source"] == "hardware"

    # Verify envelope was recorded in SQLite
    rows = await db.execute_query(
        "SELECT source_identifier, sequence_number FROM raw_telemetry_envelopes WHERE sequence_number = 1001"
    )
    assert len(rows) > 0
    assert rows[0]["source_identifier"] == "pi5_gateway"


# ---------------------------------------------------------------------------
# Test 5: Connection Loss Detection under Verified Configuration
# ---------------------------------------------------------------------------
@pytest.mark.anyio
async def test_connection_loss_detection_under_verified_config():
    """
    Verify:
    - When pi_network_timeout_ms is null, check_watchdogs skips evaluation without faulting.
    - When pi_network_timeout_ms is configured, exceeding the threshold sets DISCONNECTED and latches fault.
    """
    # 1. Null handling: No timeout fault when unconfigured
    settings.watchdogs.pi_network_timeout_ms = None
    safety_engine.set_gateway_link(LinkStateEnum.CONNECTED)
    safety_engine._last_rover_heartbeat = time.time() - 100.0  # 100s ago

    await safety_engine.check_watchdogs()
    assert safety_engine.active_fault is None
    assert safety_engine.gateway_link == LinkStateEnum.CONNECTED

    # 2. Configured timeout: Detects connection loss cleanly
    settings.watchdogs.pi_network_timeout_ms = 200  # 200 ms timeout
    safety_engine._last_rover_heartbeat = time.time() - 0.5  # 500 ms elapsed (> 200 ms)

    await safety_engine.check_watchdogs()
    assert safety_engine.gateway_link == LinkStateEnum.DISCONNECTED
    assert safety_engine.active_fault is not None
    assert "timeout" in safety_engine.active_fault.lower()

    # Reset
    settings.watchdogs.pi_network_timeout_ms = None
    await safety_engine.clear_fault()


# ---------------------------------------------------------------------------
# Test 6: Default-Deny Actuator Interlock (Outbound Blocking)
# ---------------------------------------------------------------------------
@pytest.mark.anyio
async def test_default_deny_actuator_interlock():
    """
    Verify Default-Deny Policy:
    - Drive commands (HIGH_LEVEL_DRIVE, etc.) are blocked.
    - Arm commands (ARM_ACTUATE, etc.) are blocked.
    - Unknown or malformed packets are blocked.
    - Only explicitly allowed non-actuating packets (PING, etc.) pass.
    """
    mock_ws = AsyncMock()
    rover_ws_manager.active_gateway = mock_ws

    # 1. Drive command must be blocked by default-deny
    drive_packet = {
        "message_type": "rover_command",
        "cmd_id": "test-cmd-drive-01",
        "target": "drive",
        "command_type": "HIGH_LEVEL_DRIVE",
        "params": {"intent": "FORWARD"},
    }
    dispatched_drive = await _dispatch_to_pi(drive_packet)
    assert dispatched_drive is False
    # Verify mock_ws.send_json was NEVER called with drive command
    assert not any(c.args[0].get("command_type") == "HIGH_LEVEL_DRIVE" for c in mock_ws.send_json.await_args_list)

    # 2. Arm command must be blocked by default-deny
    arm_packet = {
        "message_type": "rover_command",
        "cmd_id": "test-cmd-arm-01",
        "target": "arm",
        "command_type": "ARM_ACTUATE",
        "targets": [{"actuator_id": "elbow_pitch", "target_value": 90.0}],
    }
    dispatched_arm = await _dispatch_to_pi(arm_packet)
    assert dispatched_arm is False
    assert not any(c.args[0].get("command_type") == "ARM_ACTUATE" for c in mock_ws.send_json.await_args_list)

    # 3. Unknown message type must be blocked by default-deny
    unknown_packet = {
        "message_type": "UNKNOWN_CUSTOM_COMMAND",
        "cmd_id": "test-unknown-01",
        "payload": {"arbitrary": True},
    }
    dispatched_unknown = await rover_ws_manager.dispatch_command(unknown_packet)
    assert dispatched_unknown is False

    # 4. Malformed packet (not a dict or missing type) must be blocked
    assert await rover_ws_manager.dispatch_command("not-a-dict") is False
    assert await rover_ws_manager.dispatch_command({}) is False

    # 5. Permitted non-actuating message passes through
    ping_packet = {"message_type": "PING", "timestamp": "2026-11-18T12:00:00Z"}
    dispatched_ping = await rover_ws_manager.dispatch_command(ping_packet)
    assert dispatched_ping is True
    assert any(c.args[0].get("message_type") == "PING" for c in mock_ws.send_json.await_args_list)

    rover_ws_manager.active_gateway = None


# ---------------------------------------------------------------------------
# Test 7: Simulation and Hardware Telemetry Non-Interference
# ---------------------------------------------------------------------------
@pytest.mark.anyio
async def test_simulation_and_hardware_telemetry_non_interference():
    """
    Verify:
    - Valid, accepted hardware telemetry is required before marking hardware active.
    - Stale hardware telemetry is explicitly reported as hardware_stale.
    - Simulation data is never silently substituted for hardware telemetry.
    """
    mgr = StateManager()
    mgr.clear()

    now = datetime.now(timezone.utc)

    # 1. Ingest simulation packet
    sim_msg = TelemetryMessage(
        source="simulator",
        sequence=1,
        timestamp=now,
        telemetry=[
            TelemetryValue(
                name="rover_speed",
                value=0.5,
                unit="m/s",
                validity=DataValidity.VALID,
                timestamp=now,
                source="simulator",
                sequence=1,
            )
        ],
    )
    mgr.update_detailed(sim_msg)
    snap1 = mgr.get_snapshot()
    assert snap1["data_source"] == "simulator"

    # 2. Ingest valid hardware packet
    hw_now = datetime.now(timezone.utc)
    hw_msg = TelemetryMessage(
        source="pi5_gateway",
        sequence=2,
        timestamp=hw_now,
        telemetry=[
            TelemetryValue(
                name="pi5_cpu_temperature",
                value=45.2,
                unit="°C",
                validity=DataValidity.VALID,
                timestamp=hw_now,
                source="pi5_gateway",
                sequence=2,
            )
        ],
    )
    res = mgr.update_detailed(hw_msg)
    assert res["accepted"] == 1
    snap2 = mgr.get_snapshot()
    # Marked active hardware only after valid accepted hardware sample
    assert snap2["data_source"] == "hardware"

    # 3. Check staleness threshold
    settings.watchdogs.telemetry_staleness_threshold_ms = 100  # 100 ms staleness
    time.sleep(0.15)  # wait 150 ms to exceed threshold
    snap3 = mgr.get_snapshot()
    assert snap3["data_source"] == "hardware_stale"

    # Reset
    settings.watchdogs.telemetry_staleness_threshold_ms = None


# ---------------------------------------------------------------------------
# Test 8: ESP32 Locomotion Heartbeat Registration, Monotonic Sequence & Timeout
# ---------------------------------------------------------------------------
@pytest.mark.anyio
async def test_esp32_locomotion_heartbeat_registration_and_timeout():
    """
    Verify:
    - Genuine ESP32 locomotion heartbeat transitions drive_controller_link to CONNECTED.
    - StateManager.get_devices()['esp32_locomotion'] becomes True.
    - Duplicate and out-of-order sequence numbers are rejected.
    - Heartbeat timeout (> 3.0s monotonic) transitions link to DISCONNECTED.
    """
    safety_engine.set_drive_controller_link(LinkStateEnum.DISCONNECTED)
    safety_engine._last_drive_controller_seq = -1

    mgr = StateManager()
    assert mgr.get_devices()["esp32_locomotion"] is False

    # 1. Valid first heartbeat (seq=1)
    accepted = safety_engine.record_drive_controller_heartbeat(sequence=1)
    assert accepted is True
    assert safety_engine.drive_controller_link == LinkStateEnum.CONNECTED
    assert mgr.get_devices()["esp32_locomotion"] is True

    # 2. Reject duplicate sequence (seq=1)
    accepted_dup = safety_engine.record_drive_controller_heartbeat(sequence=1)
    assert accepted_dup is False

    # 3. Reject out-of-order sequence (seq=0)
    accepted_old = safety_engine.record_drive_controller_heartbeat(sequence=0)
    assert accepted_old is False

    # 4. Accept newer sequence (seq=2)
    accepted_new = safety_engine.record_drive_controller_heartbeat(sequence=2)
    assert accepted_new is True

    # 5. Heartbeat timeout verification (> 3.0s)
    # Simulate time lapse of 3.1s on monotonic clock
    safety_engine._last_drive_controller_heartbeat = time.monotonic() - 3.1
    await safety_engine.check_watchdogs()
    assert safety_engine.drive_controller_link == LinkStateEnum.DISCONNECTED
    assert mgr.get_devices()["esp32_locomotion"] is False


# ---------------------------------------------------------------------------
# Test 9: ESP32 UDP Heartbeat Tracker (Gateway Validation Logic)
# ---------------------------------------------------------------------------
def test_esp32_udp_heartbeat_tracker_validation():
    """
    Verify gateway-side validation:
    - Rejects unauthorized sender IPs.
    - Rejects invalid JSON or non-dict payloads.
    - Rejects invalid device IDs.
    - Rejects non-monotonic sequence numbers.
    - Accepts valid ESP32 JSON datagrams.
    """
    import sys
    from pathlib import Path
    project_root = str(Path(__file__).resolve().parent.parent.parent)
    if project_root not in sys.path:
        sys.path.insert(0, project_root)
    from RaspberryPi.gateway_client import ESP32HeartbeatTracker

    tracker = ESP32HeartbeatTracker(allowed_ip="10.42.0.122")
    assert tracker.is_alive() is False

    # 1. Reject unauthorized IP
    bad_ip_data = b'{"device":"esp32_locomotion","status":"OK","uptime_ms":100,"seq":1}'
    assert tracker.validate_and_parse(bad_ip_data, "192.168.1.99") is None

    # 2. Reject malformed non-JSON
    assert tracker.validate_and_parse(b'NOT_JSON', "10.42.0.122") is None

    # 3. Reject wrong device ID
    wrong_dev = b'{"device":"unknown_board","status":"OK","uptime_ms":100,"seq":1}'
    assert tracker.validate_and_parse(wrong_dev, "10.42.0.122") is None

    # 4. Accept valid packet
    valid_data_1 = b'{"device":"esp32_locomotion","status":"OK","uptime_ms":100,"seq":1}'
    res1 = tracker.validate_and_parse(valid_data_1, "10.42.0.122")
    assert res1 is not None
    assert res1["type"] == "CONTROLLER_HEARTBEAT"
    assert res1["controller"] == "esp32_locomotion"
    assert res1["sequence"] == 1
    assert tracker.is_alive() is True

    # 5. Reject duplicate sequence
    assert tracker.validate_and_parse(valid_data_1, "10.42.0.122") is None

    # 6. Accept incremented sequence
    valid_data_2 = b'{"device":"esp32_locomotion","status":"OK","uptime_ms":200,"seq":2}'
    res2 = tracker.validate_and_parse(valid_data_2, "10.42.0.122")
    assert res2 is not None
    assert res2["sequence"] == 2


# ---------------------------------------------------------------------------
# Test 10: Option 2 Hybrid Steering + Front Servo Angle Limits & 0 deg Reset
# ---------------------------------------------------------------------------
@pytest.mark.anyio
async def test_gateway_hybrid_steering_and_servo_reset():
    """
    Verify:
    - HighLevelDriveParams accepts steering_angle_deg and steering_limit_deg.
    - Pi gateway formats Option 2 gentle turns (~70% inner speed) + signed steer_deg.
    - Straight drive (A/D released) sends steer_deg = 0 to reset front servo.
    - STOP forwards STOP (which resets servo to 0 deg on ESP32).
    """
    import sys
    from pathlib import Path
    project_root = str(Path(__file__).resolve().parent.parent.parent)
    if project_root not in sys.path:
        sys.path.insert(0, project_root)
    import RaspberryPi.gateway_client as gateway_client
    from RaspberryPi.gateway_client import handle_backend_message
    # The legacy ESP32 UDP path: only with ROVER_LINK=false (the default sends
    # through the rover's ROS link) and an ESP32 address from the environment.
    saved_link = gateway_client.ROS_LINK
    gateway_client.ROS_LINK = None

    params = HighLevelDriveParams(
        intent=DriveIntentEnum.FORWARD,
        linear_throttle=0.8,
        angular_throttle=-0.65,
        steering_angle_deg=-60,
        steering_limit_deg=60,
    )
    assert params.steering_angle_deg == -60
    assert params.steering_limit_deg == 60

    sent_packets = []

    class DummyTransport:
        def is_closing(self):
            return False

        def sendto(self, data, addr):
            sent_packets.append(data.decode("utf-8"))

    ws = AsyncMock()
    transport = DummyTransport()

    # 1. Gentle left (W+A) with 60 deg restriction
    await handle_backend_message(
        {
            "message_type": "rover_command",
            "cmd_id": "cmd-1",
            "target": "drive",
            "command_type": "HIGH_LEVEL_DRIVE",
            "params": params.model_dump(mode="json"),
        },
        ws,
        transport,
        esp32_ip="10.42.0.122",
    )
    assert sent_packets[-1] == "DRIVE:144:204:-60"

    # 2. Release A (straight W) -> servo resets to 0 deg
    await handle_backend_message(
        {
            "message_type": "rover_command",
            "cmd_id": "cmd-2",
            "target": "drive",
            "command_type": "HIGH_LEVEL_DRIVE",
            "params": {
                "intent": "FORWARD",
                "linear_throttle": 0.8,
                "angular_throttle": 0.0,
                "steering_angle_deg": 0,
                "steering_limit_deg": 60,
            },
        },
        ws,
        transport,
        esp32_ip="10.42.0.122",
    )
    assert sent_packets[-1] == "DRIVE:204:204:0"

    # 3. Pivot right (D) at 180 deg test limit
    await handle_backend_message(
        {
            "message_type": "rover_command",
            "cmd_id": "cmd-3",
            "target": "drive",
            "command_type": "HIGH_LEVEL_DRIVE",
            "params": {
                "intent": "RIGHT",
                "linear_throttle": 0.0,
                "angular_throttle": 0.8,
                "steering_angle_deg": 180,
                "steering_limit_deg": 180,
            },
        },
        ws,
        transport,
        esp32_ip="10.42.0.122",
    )
    assert sent_packets[-1] == "DRIVE:204:0:180"

    # 4. STOP
    await handle_backend_message(
        {
            "message_type": "rover_command",
            "cmd_id": "cmd-4",
            "target": "drive",
            "command_type": "HIGH_LEVEL_DRIVE",
            "params": {
                "intent": "STOP",
                "linear_throttle": 0.0,
                "angular_throttle": 0.0,
                "steering_angle_deg": 0,
                "steering_limit_deg": 180,
            },
        },
        ws,
        transport,
        esp32_ip="10.42.0.122",
    )
    assert sent_packets[-1] == "STOP"
    gateway_client.ROS_LINK = saved_link


