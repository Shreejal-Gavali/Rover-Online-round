import csv
import io
import pytest
from app.db.database import Database
from app.services.export_service import ExportService


@pytest.fixture
def export_fixture(tmp_path):
    db_path = str(tmp_path / "test_export.db")
    db = Database(db_path=db_path)
    service = ExportService(db=db)
    return service, db


def test_export_telemetry_csv(export_fixture):
    service, db = export_fixture
    # Log sample data
    db.log_telemetry_batch([
        {
            "source": "esp32_locomotion",
            "name": "rover_speed",
            "value": 1.25,
            "unit": "m/s",
            "validity": "valid",
            "sequence": 10,
            "timestamp": "2026-11-17T12:00:00Z",
        },
        {
            "source": "esp32_arm",
            "name": "arm_base_yaw",
            "value": 45.0,
            "unit": "deg",
            "validity": "valid",
            "sequence": 11,
            "timestamp": "2026-11-17T12:00:01Z",
        },
    ])

    csv_text = service.export_telemetry_csv()
    reader = list(csv.DictReader(io.StringIO(csv_text)))
    assert len(reader) == 2
    assert "rover_speed" in [r["name"] for r in reader]
    assert "arm_base_yaw" in [r["name"] for r in reader]
    assert "1.25" in [r["value"] for r in reader]


def test_export_commands_csv(export_fixture):
    service, db = export_fixture
    db.create_command(
        command_id="cmd-exp-1",
        source="operator",
        target="locomotion",
        command_type="wasd_drive",
        payload={"keys": ["w"], "speed": 1.0},
        status="COMPLETED",
        safety_status="PASSED",
    )

    csv_text = service.export_commands_csv()
    reader = list(csv.DictReader(io.StringIO(csv_text)))
    assert len(reader) == 1
    row = reader[0]
    assert row["id"] == "cmd-exp-1"
    assert row["command_type"] == "wasd_drive"
    assert row["status"] == "COMPLETED"
    assert row["safety_status"] == "PASSED"
