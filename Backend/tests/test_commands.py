import pytest
from app.db.database import Database
from app.services.safety_service import SafetyService
from app.services.command_service import CommandService
from app.schemas.command import CommandCreateRequest, CommandTarget, CommandType, CommandStatus
from app.adapters.mock_adapters import Pi5GatewayMock


@pytest.fixture
def command_setup(tmp_path):
    db_path = str(tmp_path / "test_cmd.db")
    db = Database(db_path=db_path)
    safety_svc = SafetyService(db=db)
    gateway = Pi5GatewayMock()
    cmd_svc = CommandService(db=db, safety_service=safety_svc, gateway=gateway)
    return cmd_svc, db, gateway, safety_svc


def test_command_lifecycle_wasd_success(command_setup):
    cmd_svc, db, gateway, _ = command_setup

    req = CommandCreateRequest(
        target=CommandTarget.LOCOMOTION,
        command_type=CommandType.WASD_DRIVE,
        payload={"keys": ["w"], "speed": 1.0}
    )

    resp = cmd_svc.execute_command(req, source="operator")
    assert resp.status == CommandStatus.COMPLETED.value
    assert resp.safety_status == "PASSED"
    assert resp.dispatched_at is not None
    assert resp.completed_at is not None

    # Verify event audit trail
    events = resp.events
    assert events is not None
    to_statuses = [e.to_status for e in events]
    assert "PENDING" in to_statuses
    assert "VALIDATED" in to_statuses
    assert "DISPATCHED" in to_statuses
    assert "ACKNOWLEDGED" in to_statuses
    assert "COMPLETED" in to_statuses


def test_command_lifecycle_arm_safety_blocked(command_setup):
    cmd_svc, db, gateway, _ = command_setup

    # Try setting shoulder pitch to 150 deg (boundary is max 120)
    req = CommandCreateRequest(
        target=CommandTarget.ARM,
        command_type=CommandType.SET_JOINT,
        payload={"joint": "shoulder-pitch", "angle": 150.0}
    )

    resp = cmd_svc.execute_command(req, source="operator")
    assert resp.status == CommandStatus.REJECTED.value
    assert resp.safety_status == "BLOCKED"
    assert len(resp.safety_reasons) > 0
    assert any("outside safe boundary" in r for r in resp.safety_reasons)

    # Dispatched time should be None
    assert resp.dispatched_at is None


def test_list_and_get_command(command_setup):
    cmd_svc, db, gateway, _ = command_setup

    req = CommandCreateRequest(
        target=CommandTarget.SYSTEM,
        command_type=CommandType.SET_MODE,
        payload={"mode": "semi_autonomous"}
    )
    created = cmd_svc.execute_command(req, source="operator")

    fetched = cmd_svc.get_command(created.id)
    assert fetched is not None
    assert fetched.id == created.id
    assert fetched.status == CommandStatus.COMPLETED.value

    listed = cmd_svc.list_commands()
    assert len(listed) >= 1
    assert listed[0].id == created.id
