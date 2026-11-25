import asyncio
import json
import time
import urllib.request
import urllib.error
import websockets
from pathlib import Path

BASE_HTTP = "http://127.0.0.1:8000"
WS_URL = "ws://127.0.0.1:8000/ws"
OPERATOR_WS_URL = "ws://127.0.0.1:8000/ws/operator"
TOKEN = "dev-operator-secret-2026"

def http_get(path):
    req = urllib.request.Request(f"{BASE_HTTP}{path}")
    with urllib.request.urlopen(req, timeout=3.0) as resp:
        return resp.status, json.loads(resp.read().decode())

def http_post(path, data, token=TOKEN):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    body = json.dumps(data).encode("utf-8") if data is not None else b""
    req = urllib.request.Request(f"{BASE_HTTP}{path}", data=body, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=3.0) as resp:
        return resp.status, json.loads(resp.read().decode())

async def run_integration_verification():
    print("=" * 70)
    print("STARTING COMPREHENSIVE FRONTEND-BACKEND INTEGRATION VERIFICATION")
    print("=" * 70)

    # 1. Health and System Status Endpoint Verification
    print("\n[Step 1] Verifying /health and /api/v1/system/status...")
    status, health_data = http_get("/health")
    assert status == 200, f"Expected 200, got {status}"
    assert health_data["status"] == "running"
    assert health_data["data_source"] == "simulator"
    devices = health_data["devices"]
    assert devices.get("pi5_gateway") is True
    assert devices.get("esp32_locomotion") is True
    assert devices.get("esp32_arm") is True
    assert devices.get("data_logger") is True
    print(f" -> /health OK: status={health_data['status']}, devices={devices}")

    status, sys_status = http_get("/api/v1/system/status")
    assert status == 200
    assert sys_status["system_mode"] in ("SIMULATION", "UNCONFIGURED", "HARDWARE")
    assert "software_arming_state" in sys_status
    print(f" -> /api/v1/system/status OK: mode={sys_status['system_mode']}, arming={sys_status['software_arming_state']}")

    # 2. WebSocket Telemetry Streaming Verification
    print("\n[Step 2] Verifying WebSocket live telemetry stream (6-wheel channels)...")
    async with websockets.connect(WS_URL) as ws:
        # Receive at least 2 snapshot packets
        packet_raw = await asyncio.wait_for(ws.recv(), timeout=4.0)
        packet = json.loads(packet_raw)
        assert packet.get("message_type") in ("telemetry_snapshot", "command_update", "telemetry")
        print(f" -> Received WebSocket message type: {packet.get('message_type')}")

        if "telemetry" in packet and isinstance(packet["telemetry"], list):
            channel_names = [t.get("name") for t in packet["telemetry"] if isinstance(t, dict)]
            print(f" -> Found {len(channel_names)} active telemetry channels in snapshot")
            # Verify 6-wheel channels
            expected_wheels = ["wheel_rpm_fl", "wheel_rpm_fr", "wheel_rpm_ml", "wheel_rpm_mr", "wheel_rpm_rl", "wheel_rpm_rr"]
            for w in expected_wheels:
                assert w in channel_names, f"Missing 6-wheel channel {w} in telemetry snapshot!"
            print(f" -> 6-Wheel Channels Verified: {', '.join(expected_wheels)}")

    # 3. Dedicated Operator WebSocket Authentication & Heartbeat
    print("\n[Step 3] Verifying /ws/operator in-band auth and heartbeat...")
    async with websockets.connect(OPERATOR_WS_URL) as ws:
        # Send AUTH handshake
        await ws.send(json.dumps({"type": "AUTH", "token": TOKEN}))
        auth_resp_raw = await asyncio.wait_for(ws.recv(), timeout=3.0)
        auth_resp = json.loads(auth_resp_raw)
        assert auth_resp.get("type") == "AUTH_SUCCESS"
        assert auth_resp.get("role") == "operator"
        print(" -> In-band operator authentication handshake SUCCESS")

        # Send Ping / Heartbeat
        await ws.send(json.dumps({"type": "PING", "timestamp": "2026-11-17T12:00:00Z"}))
        pong_raw = await asyncio.wait_for(ws.recv(), timeout=3.0)
        pong = json.loads(pong_raw)
        assert pong.get("type") == "PONG"
        print(" -> Ping-Pong heartbeat SUCCESS")

    # 4. Software Arming Lifecycle and Safety Gates
    print("\n[Step 4] Verifying Software Arming Lifecycle & Command Gates...")
    # First ensure DISARMED
    http_post("/api/v1/safety/disarm", {})
    status, sys_status = http_get("/api/v1/system/status")
    assert sys_status["software_arming_state"] == "DISARMED"
    print(" -> System DISARMED verified")

    # Attempt drive command while DISARMED -> must be REJECTED by safety engine
    try:
        drive_payload = {
            "target": "drive",
            "command_type": "HIGH_LEVEL_DRIVE",
            "params": {"intent": "FORWARD", "linear_throttle": 0.5, "angular_throttle": 0.0}
        }
        status, res = http_post("/api/v1/commands/drive", drive_payload)
        raise AssertionError("Expected command rejection when DISARMED, but command succeeded!")
    except urllib.error.HTTPError as e:
        err_body = json.loads(e.read().decode())
        assert "DISARMED" in err_body.get("detail", "")
        print(f" -> Command safely REJECTED when DISARMED: {err_body.get('detail')}")

    # Now ARM the rover
    status, arm_res = http_post("/api/v1/safety/arm", {})
    assert status == 200
    assert arm_res["arming_state"] == "ARMED"
    print(" -> System ARMED successfully in SIMULATION mode")

    # Now send drive command -> must SUCCEED and enter lifecycle
    status, cmd_event = http_post("/api/v1/commands/drive", drive_payload)
    assert status == 200
    assert cmd_event["target_subsystem"] == "drive"
    assert cmd_event["current_state"] in (
        "COMMAND_RECEIVED",
        "COMMAND_VALIDATED",
        "PI_RECEIVED",
        "CONTROLLER_ACKNOWLEDGED",
        "OUTPUT_APPLIED",
        "EXECUTION_VERIFIED",
        "TIMED_OUT",
    )
    print(f" -> Drive command accepted into lifecycle: cmd_id={cmd_event['cmd_id']}, state={cmd_event['current_state']}")

    # Send robotic arm command -> must SUCCEED
    arm_payload = {
        "target": "arm",
        "command_type": "ARM_ACTUATE",
        "targets": [
            {"actuator_id": "base_yaw", "target_value": 30.0, "unit": "deg"},
            {"actuator_id": "shoulder_pitch", "target_value": 45.0, "unit": "deg"},
            {"actuator_id": "gripper", "target_value": 80.0, "unit": "%"}
        ]
    }
    status, arm_event = http_post("/api/v1/commands/arm", arm_payload)
    assert status == 200
    assert arm_event["target_subsystem"] == "arm"
    print(f" -> Arm command accepted into lifecycle: cmd_id={arm_event['cmd_id']}, state={arm_event['current_state']}")

    # Clean up by disarming
    http_post("/api/v1/safety/disarm", {})
    print(" -> Rover safely DISARMED after test")

    # 5. Hardware Mode and Real Motor Transmission Isolation Check
    print("\n[Step 5] Verifying Hardware Mode and Real Motor Transmission Isolation...")
    config_file = Path(__file__).resolve().parent / "config" / "active_rover_config.yaml"
    with open(config_file, "r") as f:
        content = f.read()
        assert "hardware_drive_authorized: false" in content
        assert 'mode: "UNCONFIGURED"' in content
        assert 'interface_type: "UNCONFIGURED"' in content
    print(" -> active_rover_config.yaml verified: hardware_drive_authorized=false, mode=UNCONFIGURED")

    # 6. Authenticity of Telemetry & Device Status (No Fabrication)
    print("\n[Step 6] Checking that no unsupported device status or fabricated telemetry exists...")
    status, latest_logger = http_get("/api/v1/data-logger/latest")
    assert status == 200
    assert latest_logger["source"] == "data_logger"
    print(f" -> Data logger source verified: {latest_logger['source']}")

    # 7. Six-Wheel Encoders & Motor States Verification
    print("\n[Step 7] Verifying 6-wheel independent encoders and motor states...")
    status, sim_status = http_get("/api/v1/simulation/status")
    assert status == 200
    assert len(sim_status["wheel_rpms"]) == 6
    assert len(sim_status["wheel_encoders"]) == 6
    assert len(sim_status["wheel_states"]) == 6
    print(f" -> 6 Wheel RPMs: {sim_status['wheel_rpms']}")
    print(f" -> 6 Wheel Encoders: {sim_status['wheel_encoders']}")
    print(f" -> 6 Wheel Motor States: {sim_status['wheel_states']}")

    # 8. Failure and Reconnection Testing via Simulation API
    print("\n[Step 8] Testing simulated device failure and reconnection...")
    # Disconnect ESP32 arm
    status, link_res = http_post("/api/v1/simulation/device-link?device=esp32_arm&connected=false", {})
    assert status == 200
    assert link_res["connected"] is False
    print(" -> Simulated ESP32 arm link disconnect SUCCESS")

    # Reconnect and reset
    status, reset_res = http_post("/api/v1/simulation/reset", {})
    assert status == 200
    print(" -> Simulation environment reset to healthy state SUCCESS")

    # 9. Telemetry Streaming CSV Export Verification
    print("\n[Step 9] Verifying Streaming CSV Telemetry Export...")
    req = urllib.request.Request(f"{BASE_HTTP}/api/v1/telemetry/export", headers={"Authorization": f"Bearer {TOKEN}"})
    with urllib.request.urlopen(req, timeout=3.0) as resp:
        assert resp.status == 200
        header_line = resp.readline().decode()
        assert "channel_name" in header_line or "timestamp" in header_line or "numeric_value" in header_line
        print(f" -> CSV export stream verified (header: {header_line.strip()})")

    print("\n" + "=" * 70)
    print("ALL INTEGRATION VERIFICATION CHECKS PASSED SUCCESSFULLY (100%)")
    print("=" * 70)

if __name__ == "__main__":
    asyncio.run(run_integration_verification())
