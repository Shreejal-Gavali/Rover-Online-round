"""Rover autonomy integration (2026-12-23): mode to the Pi, Pi-confirmed mode,
mission commands, and the gateway's conversions to the rover's ROS link."""

import json
import sys
from pathlib import Path
from unittest.mock import AsyncMock

import pytest

from app.api import websocket as wsmod
from app.core.config import settings
from app.schemas.telemetry import RoverMode
from app.services.state_manager import StateManager

ROOT = str(Path(__file__).resolve().parent.parent.parent)
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)


@pytest.mark.anyio
async def test_mode_change_reaches_the_pi_and_actuators_still_cannot():
    mgr = wsmod.RoverGatewayWebSocketManager()
    assert await mgr.broadcast({"type": "MODE_CHANGE", "mode": "autonomous"}) is False  # no Pi
    mgr.active_gateway = AsyncMock()
    assert await mgr.broadcast({"type": "MODE_CHANGE", "mode": "autonomous"}) is True
    mgr.active_gateway.send_json.assert_awaited_once_with({"type": "MODE_CHANGE", "mode": "autonomous"})
    # broadcast() is not a way round the default-deny interlock
    assert await mgr.broadcast({"message_type": "rover_command", "target": "drive"}) is False
    assert mgr.active_gateway.send_json.await_count == 1


def test_confirmed_mode_is_what_the_pi_reports(monkeypatch):
    monkeypatch.setattr(settings, "mode", "HARDWARE")
    sm = StateManager()
    ctx = sm.set_operator_mode(RoverMode.AUTONOMOUS)
    assert ctx.selected_mode == RoverMode.AUTONOMOUS and ctx.confirmed_mode is None
    assert sm.is_autonomy_active()              # requested: manual commands blocked already
    sm.set_pi_mode_context({"selected_mode": "autonomous", "confirmed_mode": "autonomous",
                            "autonomy_active": True})
    assert sm.get_snapshot()["mode_context"]["confirmed_mode"] == "autonomous"
    sm.set_operator_mode(RoverMode.FULL_CONTROLLED)
    # Requested manual, rover still in autonomy (e.g. mission running): still blocked.
    assert sm.is_autonomy_active()
    sm.set_pi_mode_context({"confirmed_mode": "full_controlled", "autonomy_active": False})
    assert not sm.is_autonomy_active()
    sm.set_autonomy({"mission": {"state": "MANUAL", "cycle": 0}})
    assert sm.get_snapshot()["autonomy"]["mission"]["state"] == "MANUAL"


@pytest.mark.anyio
async def test_mission_commands(monkeypatch):
    sent = []
    monkeypatch.setattr(wsmod.rover_ws_manager, "active_gateway", AsyncMock())
    wsmod.rover_ws_manager.active_gateway.send_json.side_effect = lambda m: sent.append(m)
    assert (await wsmod.send_mission_command({"command": "FLY"}))[0] is False
    assert (await wsmod.send_mission_command({"command": "START"}))[0] is False   # no round_s
    assert sent == []
    assert (await wsmod.send_mission_command({"command": "inhibit"}))[0] is True
    assert (await wsmod.send_mission_command({"command": "START", "round_s": 600}))[0] is True
    assert [(m["message_type"], m["command"]) for m in sent] == [
        ("mission_command", "INHIBIT"), ("mission_command", "START")]
    assert sent[1]["round_s"] == 600.0 and sent[1]["round"] == "prelim"
    sent.clear()
    for cmd in ("AUTO_DIG", "auto_dump"):        # the backup: one dig or dump alone
        assert (await wsmod.send_mission_command({"command": cmd}))[0] is True
    assert [m["command"] for m in sent] == ["AUTO_DIG", "AUTO_DUMP"]


class FakeLink:
    def __init__(self, autonomy=False, state="MANUAL"):
        self.sent = []
        self.selected_mode = None
        self.telemetry = {"autonomy_active": autonomy, "mission": {"state": state}}

    autonomy_active = property(lambda self: self.telemetry["autonomy_active"])
    mission_state = property(lambda self: self.telemetry["mission"]["state"])

    steer_commanded = None

    def mode_context(self):
        return {}

    def send(self, body):
        self.sent.append(body)
        return True


@pytest.fixture
def gw(monkeypatch):
    import RaspberryPi.gateway_client as g
    link = FakeLink()
    monkeypatch.setattr(g, "ROS_LINK", link)
    return g, link


def ui_drive(intent, speed, ang=0.0):
    """rovertelemetry.ts: sent as pressed, W = FORWARD +speed (no W/S swap)."""
    lin = {"FORWARD": speed, "REVERSE": -speed}.get(intent, 0.0)
    return {"intent": intent, "linear_throttle": lin, "angular_throttle": ang}


def test_drive_conversion_undoes_the_ui_inversion(gw):
    g, _ = gw
    assert g._drive_to_link(ui_drive("FORWARD", 0.8)) == {"type": "drive", "linear": 0.8, "steer": 0.0}
    assert g._drive_to_link(ui_drive("REVERSE", 0.5))["linear"] == -0.5
    left = g._drive_to_link(ui_drive("FORWARD", 0.8, ang=-0.65))   # W+A
    assert left["linear"] == 0.8 and left["steer"] == 0.65            # ROS: positive = left
    # A or D alone (UI "pivot", as in ecad489): a forward tightest-curve turn.
    assert g._drive_to_link(ui_drive("LEFT", 0.8, ang=-0.8)) == {
        "type": "drive", "linear": 0.0, "steer": 0.0, "turn": 0.8}          # left
    assert g._drive_to_link(ui_drive("RIGHT", 0.6, ang=0.6))["turn"] == -0.6  # right
    assert g._drive_to_link({"intent": "LEFT"})["turn"] == g.INTENT_THROTTLE    # REST key
    assert "turn" not in g._drive_to_link(ui_drive("FORWARD", 0.8, ang=-0.65))
    assert g._drive_to_link(ui_drive("STOP", 0.0)) == {"type": "drive", "linear": 0.0, "steer": 0.0}


@pytest.mark.anyio
async def test_arm_hold_release_and_all_stop(gw):
    g, link = gw
    ws = AsyncMock()

    async def arm(*targets):
        await g._handle_via_ros_link({"message_type": "rover_command", "cmd_id": "c", "target": "arm",
                                      "targets": [{"actuator_id": a, "target_value": v} for a, v in targets]},
                                     ws, "rover_command")
    await arm(("a1", 1.0))
    await arm(("a1", 0.0))
    await arm(("a1", 0.0), ("a2", 0.0), ("a3", 0.0))
    assert link.sent == [{"type": "arm", "actuator": 1, "dir": "EXT", "hold": True},
                         {"type": "arm", "actuator": 1, "dir": "STOP"},
                         {"type": "arm", "dir": "STOP"}]
    acks = [json.loads(c.args[0]) for c in ws.send.call_args_list]
    assert {a["state"] for a in acks} == {"OUTPUT_APPLIED"}   # a state the backend accepts


@pytest.mark.anyio
async def test_stop_button_is_the_operator_stop(gw):
    """The UI's STOP button ("operator_stop") -> {"type": "stop"}: gateway_link stops
    drive and arm and clears the Mega's POWER latch. Other all-stops never clear it."""
    g, link = gw
    ws = AsyncMock()
    await g._handle_via_ros_link({"message_type": "rover_command", "cmd_id": "c", "target": "arm",
                                  "targets": [{"actuator_id": a, "target_value": 0,
                                               "unit": "operator_stop"} for a in ("a1", "a2", "a3")]},
                                 ws, "rover_command")
    assert link.sent == [{"type": "stop"}]


@pytest.mark.anyio
async def test_mode_change_maps_to_mission_commands(gw):
    g, link = gw
    ws = AsyncMock()
    await g._handle_mode_change({"type": "MODE_CHANGE", "mode": "autonomous"}, ws)
    assert link.sent == [{"type": "mission", "cmd": "ARM_AUTONOMY"}]       # never START
    for state, cmd in (("ARMED", "DISARM"), ("FAULT", "TAKEOVER_MANUAL"), ("DONE", "TAKEOVER_MANUAL")):
        link.sent.clear()
        link.telemetry = {"autonomy_active": True, "mission": {"state": state}}
        await g._handle_mode_change({"type": "MODE_CHANGE", "mode": "full_controlled"}, ws)
        assert link.sent == [{"type": "mission", "cmd": cmd}]
    link.sent.clear()
    link.telemetry = {"autonomy_active": True, "mission": {"state": "DIG"}}
    await g._handle_mode_change({"type": "MODE_CHANGE", "mode": "full_controlled"}, ws)
    reply = json.loads(ws.send.call_args.args[0])
    assert link.sent == [] and reply["accepted"] is False and "INHIBIT" in reply["reason"]


@pytest.mark.anyio
async def test_autonomy_drops_manual_input_but_inhibit_passes(gw):
    g, link = gw
    link.telemetry = {"autonomy_active": True, "mission": {"state": "DIG"}}
    ws = AsyncMock()
    await g._handle_via_ros_link({"message_type": "rover_command", "cmd_id": "c", "target": "drive",
                                  "params": ui_drive("FORWARD", 0.8)}, ws, "rover_command")
    await g._handle_via_ros_link({"message_type": "mission_command", "command": "INHIBIT"},
                                 ws, "mission_command")
    assert link.sent == [{"type": "mission", "cmd": "INHIBIT"}]


def test_telemetry_with_ros_link_heartbeats_is_valid(gw):
    """With the ROS link the controller heartbeat samples must still pass the
    backend schema on every message (they used to carry sequence -1, so only the
    first message was accepted and the UI showed PI 5: OFFLINE)."""
    from app.schemas.telemetry import TelemetryMessage
    from app.services.state_manager import StateManager

    g, link = gw
    link.mega_ok = link.arm_ok = link.alive = True
    link.mode_context = lambda: {"selected_mode": "full_controlled",
                                 "confirmed_mode": "full_controlled", "autonomy_active": False}
    tracker = g.ESP32HeartbeatTracker()
    state = StateManager()
    for seq in (1, 2, 3):
        env = g.build_pi5_telemetry_envelope(seq, tracker=tracker)
        names = {s["name"] for s in env["telemetry"]}
        assert {"esp32_locomotion_heartbeat", "esp32_arm_heartbeat"} <= names
        res = state.update_detailed(TelemetryMessage(**env))
        assert res["rejected"] == 0, res["rejection_reasons"]
    assert state.get_snapshot()["gateway_status"]["telemetry_age_seconds"] is not None


def test_gateway_passes_on_the_commanded_steering_angles(gw):
    """gateway_link's steer message (FL FR RL RR, 90 = straight) is kept, flagged
    for the live STEER_COMMANDED message and put in the telemetry envelope;
    anything malformed, or a dead link, is unknown (None), never old values."""
    g, _ = gw
    link = g.RosLink()
    link.on_message({"type": "telemetry", "autonomy_active": False,
                     "steer_commanded_deg": [90.0, 90.0, 90.0, 90.0]})
    assert link.steer_commanded == [90.0, 90.0, 90.0, 90.0]
    link.steer_changed.clear()
    link.on_message({"type": "steer", "commanded_deg": [155.0, 123.0, 31.0, 63.0]})
    assert link.steer_changed.is_set()
    msg = link.steer_message()
    assert msg["message_type"] == "STEER_COMMANDED"
    assert msg["commanded_deg"] == [155.0, 123.0, 31.0, 63.0]
    for bad in (None, [], [1, 2, 3], [90, 90, "x", 90], [True, 90, 90, 90]):
        link.on_message({"type": "steer", "commanded_deg": bad})
        assert link.steer_commanded is None
    link.on_message({"type": "steer", "commanded_deg": [57, 25, 117, 149]})
    link.telemetry_time -= 10                       # link silent: unknown
    assert link.steer_commanded is None and link.steer_message()["commanded_deg"] is None
    g.ROS_LINK = link
    assert g.build_pi5_telemetry_envelope(1)["steer_commanded"] is None


@pytest.mark.anyio
async def test_backend_broadcasts_commanded_steering_and_clears_it_on_pi_loss():
    from fastapi import WebSocketDisconnect
    from app.api.v1_routes import get_active_state_manager

    op = AsyncMock()
    wsmod.operator_ws_manager.active_operators.append(op)
    try:
        pi = AsyncMock()
        pi.headers = {"x-rover-token": settings.network.rover_auth_token}
        pi.receive_json.side_effect = [
            {"message_type": "STEER_COMMANDED", "commanded_deg": [47.0, 0.0, 126.0, 180.0]},
            WebSocketDisconnect(),
        ]
        await wsmod.rover_websocket_endpoint(pi)
        sent = [c.args[0] for c in op.send_json.await_args_list
                if c.args[0].get("message_type") == "steer_commanded"]
        assert sent[0]["commanded_deg"] == [47.0, 0.0, 126.0, 180.0]
        assert sent[-1]["commanded_deg"] is None          # Pi gone: "--" on screen
        snap = get_active_state_manager().get_snapshot()
        assert snap["steer_commanded"]["commanded_deg"] is None
    finally:
        wsmod.operator_ws_manager.active_operators.remove(op)


def test_snapshot_carries_commanded_steering_from_telemetry():
    sm = StateManager()
    assert sm.get_snapshot()["steer_commanded"] == {"commanded_deg": None, "age_seconds": None}
    assert sm.set_steer_commanded([155, 123, 31, 63]) is True
    assert sm.set_steer_commanded([155, 123, 31, 63]) is False
    snap = sm.get_snapshot()["steer_commanded"]
    assert snap["commanded_deg"] == [155.0, 123.0, 31.0, 63.0] and snap["age_seconds"] >= 0
    sm.set_steer_commanded("nonsense")
    assert sm.get_snapshot()["steer_commanded"]["commanded_deg"] is None
