import pytest
from datetime import datetime, timezone
from app.adapters.mock_adapters import (
    Pi5GatewayMock,
    ESP32LocomotionMock,
    ESP32ArmMock,
    DataLoggerMock,
)


def test_esp32_locomotion_mock_wasd():
    loco = ESP32LocomotionMock()
    # WASD forward
    res = loco.process_command("wasd_drive", {"keys": ["w"], "speed": 1.0})
    assert res["status"] == "ACK"
    assert loco.target_speed > 0

    # Advance physics
    loco.update_physics(dt=0.5)
    assert loco.current_speed > 0
    assert loco.wheel_rpms["wheel_rpm_fl"] > 0

    # Emits telemetry
    now = datetime.now(timezone.utc)
    samples = loco.generate_telemetry(100, now)
    assert any(s.name == "rover_speed" for s in samples)
    assert any(s.name == "battery_voltage" for s in samples)
    assert any(s.name == "wheel_rpm_fl" for s in samples)


def test_esp32_arm_mock_joint_and_pose():
    arm = ESP32ArmMock()
    # Set joint angle
    res = arm.process_command("set_joint", {"joint": "base-yaw", "angle": 45.0})
    assert res["status"] == "ACK"
    assert arm.target_joints["base_yaw"] == 45.0

    # Move physics
    arm.update_physics(dt=1.0)
    assert arm.current_joints["base_yaw"] > 0

    # Test preset pose
    res_pose = arm.process_command("preset_pose", {"pose": "excavation"})
    assert res_pose["status"] == "ACK"
    assert arm.target_joints["shoulder_pitch"] == 80.0

    # Telemetry
    now = datetime.now(timezone.utc)
    samples = arm.generate_telemetry(200, now)
    assert any(s.name == "arm_base_yaw" for s in samples)
    assert any(s.name == "gripper_position" for s in samples)


def test_data_logger_mock():
    logger = DataLoggerMock()
    logger.update_physics(dt=1.0)
    now = datetime.now(timezone.utc)
    samples = logger.generate_telemetry(300, now)
    assert len(samples) >= 4
    assert any(s.name == "datalogger_temp" for s in samples)
    assert any(s.name == "datalogger_humidity" for s in samples)


def test_pi5_gateway_mock_step_and_dispatch():
    gateway = Pi5GatewayMock()
    packet = gateway.step(dt=1.0)
    assert packet.source == "pi5_gateway"
    assert len(packet.telemetry) > 10

    # Verify device status
    statuses = gateway.get_devices_status()
    assert statuses["pi5_gateway"] is True
    assert statuses["esp32_locomotion"] is True
    assert statuses["esp32_arm"] is True
    assert statuses["data_logger"] is True

    # Mode change
    mode_res = gateway.dispatch_command("system", "set_mode", {"mode": "autonomous"})
    assert mode_res["status"] == "ACK"
    assert gateway.mode_context.selected_mode.value == "autonomous"
