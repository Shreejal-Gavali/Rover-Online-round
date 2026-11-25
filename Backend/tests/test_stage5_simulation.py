import pytest
import asyncio
from datetime import datetime, timezone
from app.adapters.mock_adapters import (
    ESP32LocomotionMock,
    ESP32ArmMock,
    DataLoggerMock,
    Pi5GatewayMock,
    get_mock_gateway,
)
from app.schemas.command import (
    CommandStateEnum,
    OperatorDriveCommand,
    HighLevelDriveParams,
    DriveIntentEnum,
    OperatorArmCommand,
    ArmActuatorTarget,
)
from app.schemas.telemetry import DataValidity
from app.safety.safety_engine import safety_engine
from app.schemas.device import SoftwareArmingState
from app.services.command_manager import command_manager
from app.api.v1_routes import (
    get_simulation_status,
    toggle_device_link,
    inject_simulated_motor_fault,
    clear_simulated_motor_fault,
    reset_simulation_environment,
)
from app.core.config import settings
from app.database.connection import db
import app.api.websocket  # registers _dispatch_to_pi callback


@pytest.fixture(autouse=True)
def init_test_env():
    db.initialize_sync()
    safety_engine._active_fault = None
    safety_engine._arming_state = SoftwareArmingState.ARMED
    settings.mode = "SIMULATION"


def test_six_wheel_independent_states_and_physics():
    loco = ESP32LocomotionMock()
    # Initial state: all stopped, 0 RPM, 0 ticks
    for ch in ("fl", "ml", "rl", "fr", "mr", "rr"):
        assert loco.wheels[ch].motor_state == "STOPPED"
        assert loco.wheels[ch].current_rpm == 0.0
        assert loco.wheels[ch].encoder_ticks == 0

    # Command Forward: sets target to 25 RPM
    res = loco.process_command("HIGH_LEVEL_DRIVE", {"intent": "FORWARD", "linear_throttle": 1.0})
    assert res["status"] == "ACK"

    # Step physics (accelerate)
    loco.update_physics(dt=0.5)
    for ch in ("fl", "ml", "rl", "fr", "mr", "rr"):
        assert loco.wheels[ch].motor_state == "RUNNING"
        assert loco.wheels[ch].current_rpm > 0.0
        assert loco.wheels[ch].encoder_ticks > 0

    # Step physics to reach full target
    loco.update_physics(dt=1.5)
    for ch in ("fl", "ml", "rl", "fr", "mr", "rr"):
        assert loco.wheels[ch].current_rpm == 25.0

    # Independent motor command: override RR wheel to 10 RPM
    res_indep = loco.process_command("SET_WHEEL_RPM", {"wheel": "RR", "rpm": 10.0})
    assert res_indep["status"] == "ACK"
    assert loco.wheels["rr"].target_rpm == 10.0
    assert loco.wheels["fl"].target_rpm == 25.0

    # Stop all motors
    res_stop = loco.process_command("HIGH_LEVEL_DRIVE", {"intent": "STOP"})
    assert res_stop["status"] == "ACK"
    for ch in ("fl", "ml", "rl", "fr", "mr", "rr"):
        assert loco.wheels[ch].target_rpm == 0.0

    # Step physics to decelerate to zero-speed
    loco.update_physics(dt=2.0)
    for ch in ("fl", "ml", "rl", "fr", "mr", "rr"):
        assert loco.wheels[ch].current_rpm == 0.0
        assert loco.wheels[ch].motor_state == "STOPPED"


def test_six_wheel_fault_injection_and_recovery():
    loco = ESP32LocomotionMock()
    # Inject fault on Middle-Left wheel
    loco.inject_fault("ml", "OVERCURRENT_FAULT")
    assert loco.wheels["ml"].motor_state == "FAULT"
    assert loco.wheels["ml"].current_rpm == 0.0

    # Command forward: other wheels run, ML stays in FAULT
    loco.process_command("HIGH_LEVEL_DRIVE", {"intent": "FORWARD", "linear_throttle": 1.0})
    loco.update_physics(dt=1.0)
    assert loco.wheels["fl"].motor_state == "RUNNING"
    assert loco.wheels["ml"].motor_state == "FAULT"
    assert loco.wheels["ml"].current_rpm == 0.0

    # Clear fault
    loco.clear_fault("ml")
    assert loco.wheels["ml"].motor_state == "STOPPED"


def test_arm_mock_joint_limits_and_gripper():
    arm = ESP32ArmMock()

    # Valid joint movement
    res = arm.process_command("ARM_ACTUATE", [{"actuator_id": "base_yaw", "target_value": 45.0, "unit": "deg"}])
    assert res["status"] == "ACK"
    assert arm.target_joints["base_yaw"] == 45.0

    # Out of range joint movement (shoulder max is 120)
    res_bad = arm.process_command("ARM_ACTUATE", [{"actuator_id": "shoulder_pitch", "target_value": 150.0, "unit": "deg"}])
    assert res_bad["status"] == "REJECTED"
    assert "exceeds range" in res_bad["message"]

    # Valid gripper target
    res_grip = arm.process_command("set_gripper", {"position": 75.0})
    assert res_grip["status"] == "ACK"
    assert arm.target_gripper == 75.0

    # Out of range gripper
    res_grip_bad = arm.process_command("set_gripper", {"position": 120.0})
    assert res_grip_bad["status"] == "REJECTED"

    # Preset pose
    res_pose = arm.process_command("preset_pose", {"pose": "excavation"})
    assert res_pose["status"] == "ACK"
    assert arm.target_joints["shoulder_pitch"] == 80.0


def test_pi5_gateway_failure_and_reconnection():
    gateway = Pi5GatewayMock()
    assert gateway.get_devices_status()["pi5_gateway"] is True
    assert gateway.get_devices_status()["esp32_locomotion"] is True

    # Disconnect locomotion ESP32
    gateway.set_device_connected("esp32_locomotion", False)
    assert gateway.get_devices_status()["esp32_locomotion"] is False

    # Drive command fails when subsystem disconnected
    res = gateway.dispatch_command("drive", "HIGH_LEVEL_DRIVE", {"intent": "FORWARD"})
    assert res["status"] == "FAILED"
    assert "disconnected" in res["message"]

    # Reconnect locomotion ESP32
    gateway.set_device_connected("esp32_locomotion", True)
    assert gateway.get_devices_status()["esp32_locomotion"] is True
    res_ok = gateway.dispatch_command("drive", "HIGH_LEVEL_DRIVE", {"intent": "FORWARD"})
    assert res_ok["status"] == "ACK"


@pytest.mark.anyio
async def test_command_lifecycle_full_7_stages_simulated():
    # Arm the rover software
    await safety_engine.arm_rover()

    cmd = OperatorDriveCommand(
        params=HighLevelDriveParams(
            intent=DriveIntentEnum.FORWARD,
            linear_throttle=0.8,
        )
    )

    success, msg, event = await command_manager.submit_drive_command(cmd)
    assert success is True
    # In simulation, the mock pipeline progresses to EXECUTION_VERIFIED
    assert event.current_state in (
        CommandStateEnum.CONTROLLER_ACKNOWLEDGED,
        CommandStateEnum.OUTPUT_APPLIED,
        CommandStateEnum.EXECUTION_VERIFIED,
    )

    # Disarm
    await safety_engine.disarm_rover(reason="Test cleanup")


def test_simulation_hardware_mode_isolation():
    assert settings.hardware_drive_authorized is False
    assert settings.mode in ("SIMULATION", "UNCONFIGURED")


@pytest.mark.anyio
async def test_simulation_api_endpoints():
    status = await get_simulation_status()
    assert "devices" in status
    assert "wheel_rpms" in status
    assert len(status["wheel_rpms"]) == 6

    # Toggle device link
    res_link = await toggle_device_link(device="esp32_arm", connected=False, user="operator")
    assert res_link["status"] == "SUCCESS"
    assert res_link["connected"] is False

    # Inject and clear motor fault
    res_fault = await inject_simulated_motor_fault(wheel="FL", fault_code="STALL", user="operator")
    assert res_fault["status"] == "SUCCESS"
    assert res_fault["motor_state"] == "FAULT"

    res_clear = await clear_simulated_motor_fault(wheel="FL", user="operator")
    assert res_clear["status"] == "SUCCESS"
    assert res_clear["motor_state"] == "STOPPED"

    # Reset environment
    res_reset = await reset_simulation_environment(user="operator")
    assert res_reset["status"] == "SUCCESS"
    status_after = await get_simulation_status()
    assert status_after["devices"]["esp32_arm"] is True
