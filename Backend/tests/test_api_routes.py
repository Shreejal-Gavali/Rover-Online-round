import pytest
from app.db.database import Database
from app.services.safety_service import SafetyService
from app.services.command_service import CommandService
from app.adapters.mock_adapters import Pi5GatewayMock
from app.schemas.auth import LoginRequest
from app.schemas.command import CommandCreateRequest, CommandTarget, CommandType
from app.schemas.safety import SafetyConfig
from app.api.auth import login, get_me
from app.api.commands import list_commands, get_command_details
from app.api.safety import get_safety_config, update_safety_config
from app.api.export import export_telemetry, export_commands
from app.services.export_service import ExportService
from datetime import datetime, timezone


@pytest.fixture
def api_setup(tmp_path):
    db_path = str(tmp_path / "test_api.db")
    db = Database(db_path=db_path)
    safety_svc = SafetyService(db=db)
    gateway = Pi5GatewayMock()
    cmd_svc = CommandService(db=db, safety_service=safety_svc, gateway=gateway)
    exp_svc = ExportService(db=db)
    return {
        "db": db,
        "safety": safety_svc,
        "gateway": gateway,
        "cmd_svc": cmd_svc,
        "exp_svc": exp_svc,
        "operator_user": {"username": "operator", "role": "operator"},
    }


def test_auth_routes(api_setup):
    # Login success
    res = login(LoginRequest(username="operator", password="rover2026"))
    assert res.token == "rover-operator-token-secret"
    assert res.username == "operator"

    # /me
    me = get_me({"username": "operator", "role": "operator", "created_at": "2026-11-17T00:00:00Z"})
    assert me.username == "operator"
    assert me.role == "operator"


def test_command_routes(api_setup):
    cmd_svc = api_setup["cmd_svc"]
    user = api_setup["operator_user"]

    # Execute drive command
    req = CommandCreateRequest(
        target=CommandTarget.LOCOMOTION,
        command_type=CommandType.WASD_DRIVE,
        payload={"keys": ["w"], "speed": 1.0}
    )
    resp = cmd_svc.execute_command(req, source=user["username"])
    assert resp.status == "COMPLETED"
    assert resp.target == "locomotion"

    # List commands route
    all_cmds = list_commands(cmd_service=cmd_svc)
    assert len(all_cmds) >= 1
    assert all_cmds[0].id == resp.id

    # Get command details route
    details = get_command_details(resp.id, cmd_service=cmd_svc)
    assert details.id == resp.id
    assert len(details.events) >= 3


def test_safety_routes(api_setup):
    safety_svc = api_setup["safety"]
    user = api_setup["operator_user"]

    cfg = get_safety_config(safety_service=safety_svc)
    assert cfg.enabled is True
    assert cfg.max_linear_speed == 2.0

    # Update config
    new_cfg = SafetyConfig(max_linear_speed=1.5, battery_cutoff_volts=11.0)
    updated = update_safety_config(new_cfg, safety_service=safety_svc, _user=user)
    assert updated.max_linear_speed == 1.5
    assert updated.battery_cutoff_volts == 11.0


def test_export_routes(api_setup):
    db = api_setup["db"]
    exp_svc = api_setup["exp_svc"]
    user = api_setup["operator_user"]

    # Seed telemetry
    now = datetime.now(timezone.utc).isoformat()
    db.log_telemetry_batch([
        {
            "source": "esp32_locomotion",
            "name": "rover_speed",
            "value": 1.1,
            "unit": "m/s",
            "validity": "valid",
            "sequence": 1,
            "timestamp": now,
        }
    ])

    # Export telemetry
    resp = export_telemetry(
        source=None,
        name=None,
        start_time=None,
        end_time=None,
        limit=100,
        service=exp_svc,
        _user=user,
    )
    assert resp.media_type == "text/csv"
    assert b"rover_speed" in resp.body

    # Export commands
    cmd_resp = export_commands(
        target=None,
        status=None,
        limit=100,
        service=exp_svc,
        _user=user,
    )
    assert cmd_resp.media_type == "text/csv"
