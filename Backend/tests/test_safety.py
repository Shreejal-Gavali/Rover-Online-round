import pytest
from app.db.database import Database
from app.services.safety_service import SafetyService
from app.services.state_manager import StateManager
from app.schemas.telemetry import TelemetryMessage, TelemetryValue, DataValidity
from datetime import datetime, timezone


@pytest.fixture
def safety_fixture(tmp_path):
    db_path = str(tmp_path / "test_safety.db")
    db = Database(db_path=db_path)
    state_mgr = StateManager()
    service = SafetyService(db=db, state_manager=state_mgr)
    return service, state_mgr


def test_safety_passed_valid_wasd(safety_fixture):
    service, _ = safety_fixture
    result = service.check_command(
        target="locomotion",
        command_type="wasd_drive",
        payload={"keys": ["w"], "speed": 1.0}
    )
    assert result.passed is True
    assert result.status == "PASSED"
    assert len(result.reasons) == 0


def test_safety_blocks_excessive_speed(safety_fixture):
    service, _ = safety_fixture
    result = service.check_command(
        target="locomotion",
        command_type="wasd_drive",
        payload={"keys": ["w"], "speed": 5.0}  # default max is 2.0
    )
    assert result.passed is False
    assert result.status == "BLOCKED"
    assert any("outside safe boundary" in r for r in result.reasons)


def test_safety_blocks_invalid_wasd_keys(safety_fixture):
    service, _ = safety_fixture
    result = service.check_command(
        target="locomotion",
        command_type="wasd_drive",
        payload={"keys": ["w", "x"], "speed": 1.0}  # 'x' is invalid
    )
    assert result.passed is False
    assert any("Invalid WASD key 'x'" in r for r in result.reasons)


def test_safety_blocks_arm_joint_out_of_range(safety_fixture):
    service, _ = safety_fixture
    result = service.check_command(
        target="arm",
        command_type="jog_joint",
        payload={"joint": "shoulder-pitch", "angle": 135.0}  # max is 120.0
    )
    assert result.passed is False
    assert any("outside safe boundary" in r for r in result.reasons)


def test_safety_blocks_low_voltage(safety_fixture):
    service, state_mgr = safety_fixture
    # Ingest a low voltage telemetry sample (10.1V < cutoff 10.5V)
    now = datetime.now(timezone.utc)
    msg = TelemetryMessage(
        source="esp32_locomotion",
        sequence=1,
        timestamp=now,
        telemetry=[
            TelemetryValue(
                name="battery_voltage",
                value=10.1,
                unit="V",
                validity=DataValidity.VALID,
                timestamp=now,
                source="esp32_locomotion",
                sequence=1
            )
        ]
    )
    state_mgr.update(msg)

    result = service.check_command(
        target="locomotion",
        command_type="wasd_drive",
        payload={"keys": ["w"], "speed": 1.0}
    )
    assert result.passed is False
    assert any("Low voltage protection" in r for r in result.reasons)
