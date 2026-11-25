import os
import pytest
import tempfile
from app.db.database import Database


@pytest.fixture
def temp_db():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    db = Database(db_path=path)
    yield db
    if os.path.exists(path):
        try:
            os.remove(path)
        except Exception:
            pass


def test_db_initialization_and_default_user(temp_db):
    user = temp_db.get_user_by_username("operator")
    assert user is not None
    assert user["role"] == "operator"
    assert user["token"] == "rover-operator-token-secret"

    token_user = temp_db.get_user_by_token("rover-operator-token-secret")
    assert token_user is not None
    assert token_user["username"] == "operator"


def test_telemetry_logging_and_query(temp_db):
    samples = [
        {
            "source": "esp32_locomotion",
            "name": "rover_speed",
            "value": 1.25,
            "unit": "m/s",
            "validity": "valid",
            "sequence": 1,
            "timestamp": "2026-11-17T12:00:00Z"
        },
        {
            "source": "esp32_locomotion",
            "name": "battery_voltage",
            "value": 24.1,
            "unit": "V",
            "validity": "valid",
            "sequence": 1,
            "timestamp": "2026-11-17T12:00:00Z"
        }
    ]
    inserted = temp_db.log_telemetry_batch(samples)
    assert inserted == 2

    # Query all
    results = temp_db.query_telemetry()
    assert len(results) == 2

    # Query by name
    speed_results = temp_db.query_telemetry(name="rover_speed")
    assert len(speed_results) == 1
    assert speed_results[0]["value"] == 1.25


def test_command_lifecycle_tracking(temp_db):
    cmd = temp_db.create_command(
        command_id="cmd-123",
        source="operator_ui",
        target="locomotion",
        command_type="wasd_drive",
        payload={"keys": ["w"], "speed": 1.0},
        status="PENDING",
        safety_status="PENDING"
    )
    assert cmd["id"] == "cmd-123"
    assert cmd["status"] == "PENDING"
    assert cmd["payload"] == {"keys": ["w"], "speed": 1.0}

    # Transition to VALIDATED
    cmd = temp_db.update_command_status(
        command_id="cmd-123",
        to_status="VALIDATED",
        safety_status="PASSED",
        message="Safety gates passed"
    )
    assert cmd["status"] == "VALIDATED"
    assert cmd["safety_status"] == "PASSED"

    # Transition to DISPATCHED
    cmd = temp_db.update_command_status(
        command_id="cmd-123",
        to_status="DISPATCHED",
        message="Dispatched to mock adapter"
    )
    assert cmd["status"] == "DISPATCHED"
    assert cmd["dispatched_at"] is not None

    # Transition to COMPLETED
    cmd = temp_db.update_command_status(
        command_id="cmd-123",
        to_status="COMPLETED",
        message="Execution verified"
    )
    assert cmd["status"] == "COMPLETED"
    assert cmd["completed_at"] is not None

    # Check lifecycle events
    events = temp_db.get_command_events("cmd-123")
    assert len(events) == 4
    assert [e["to_status"] for e in events] == ["PENDING", "VALIDATED", "DISPATCHED", "COMPLETED"]


def test_safety_config_persistence(temp_db):
    temp_db.set_safety_config_item("max_speed", 1.5)
    temp_db.set_safety_config_item("enabled_gates", ["mode_check", "joint_limits"])

    config = temp_db.get_safety_config()
    assert config["max_speed"] == 1.5
    assert "mode_check" in config["enabled_gates"]
