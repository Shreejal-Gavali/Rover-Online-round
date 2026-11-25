import pytest
from app.api.v1_routes import (
    get_system_status,
    arm_rover,
    disarm_rover,
    clear_fault,
    submit_drive_command,
    submit_arm_command,
    list_command_history,
    get_telemetry_snapshot,
    get_telemetry_history,
    export_telemetry_csv,
    get_data_logger_latest,
    ingest_data_logger_samples,
)
from app.schemas.command import (
    OperatorDriveCommand,
    HighLevelDriveParams,
    DriveIntentEnum,
    OperatorArmCommand,
    ArmActuatorTarget,
)
from app.schemas.telemetry import DataLoggerSample
from app.safety.safety_engine import safety_engine, SoftwareArmingState
from app.database.connection import db


@pytest.fixture(autouse=True)
def init_test_env():
    db.initialize_sync()
    safety_engine._active_fault = None
    safety_engine._arming_state = SoftwareArmingState.ARMED


@pytest.mark.anyio
async def test_v1_system_status():
    status = await get_system_status()
    assert status.system_mode in ("SIMULATION", "UNCONFIGURED", "HARDWARE")
    assert status.software_arming_state in (SoftwareArmingState.ARMED, SoftwareArmingState.DISARMED)
    assert status.hardware_drive_authorized is False


@pytest.mark.anyio
async def test_v1_safety_arm_disarm_lifecycle():
    # Disarm
    disarm_res = await disarm_rover(reason="Test disarm", user="operator")
    assert disarm_res["status"] == "SUCCESS"
    assert disarm_res["arming_state"] == "DISARMED"

    # Arm
    arm_res = await arm_rover(user="operator")
    assert arm_res["status"] == "SUCCESS"
    assert arm_res["arming_state"] == "ARMED"

    # Disarm again
    disarm_res2 = await disarm_rover(reason="Test cleanup", user="operator")
    assert disarm_res2["status"] == "SUCCESS"
    assert disarm_res2["arming_state"] == "DISARMED"


@pytest.mark.anyio
async def test_v1_drive_command_execution():
    await safety_engine.arm_rover()

    cmd = OperatorDriveCommand(
        params=HighLevelDriveParams(
            intent=DriveIntentEnum.FORWARD,
            linear_throttle=0.75,
            angular_throttle=0.0,
        )
    )
    event = await submit_drive_command(cmd, user="operator")
    assert event.target_subsystem == "drive"
    assert event.command_type == "HIGH_LEVEL_DRIVE"
    assert event.current_state.value in ("COMMAND_RECEIVED", "COMMAND_VALIDATED", "PI_RECEIVED", "CONTROLLER_ACKNOWLEDGED", "OUTPUT_APPLIED", "EXECUTION_VERIFIED", "TIMED_OUT")


@pytest.mark.anyio
async def test_v1_arm_command_execution():
    await safety_engine.arm_rover()

    cmd = OperatorArmCommand(
        targets=[
            ArmActuatorTarget(actuator_id="base_yaw", target_value=30.0, unit="deg"),
            ArmActuatorTarget(actuator_id="shoulder_pitch", target_value=45.0, unit="deg"),
        ]
    )
    event = await submit_arm_command(cmd, user="operator")
    assert event.target_subsystem == "arm"
    assert event.command_type == "ARM_ACTUATE"


@pytest.mark.anyio
async def test_v1_telemetry_snapshot_and_history():
    snapshot = await get_telemetry_snapshot()
    assert "devices" in snapshot
    assert "data_source" in snapshot

    history = await get_telemetry_history(limit=10)
    assert isinstance(history, list)


@pytest.mark.anyio
async def test_v1_telemetry_csv_export():
    response = await export_telemetry_csv(
        channel=None, source=None, start_time=None, end_time=None, user="operator"
    )
    assert response.media_type == "text/csv"
    assert "attachment; filename=" in response.headers["Content-Disposition"]


@pytest.mark.anyio
async def test_v1_data_logger_ingest_and_latest():
    samples = [
        DataLoggerSample(channel_name="ambient_temp", value=25.2, unit="°C"),
        DataLoggerSample(channel_name="humidity", value=48.0, unit="%"),
    ]
    res = await ingest_data_logger_samples(samples)
    assert res["status"] == "SUCCESS"
    assert res["accepted_samples"] == 2

    latest = await get_data_logger_latest()
    assert latest["source"] == "data_logger"
    assert len(latest["readings"]) >= 2
    channels = [r["channel"] for r in latest["readings"]]
    assert "ambient_temp" in channels
    assert "humidity" in channels
