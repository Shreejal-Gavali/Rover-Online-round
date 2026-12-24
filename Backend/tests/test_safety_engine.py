import pytest
import time
from app.safety.safety_engine import SafetyEngine, SoftwareArmingState, LinkStateEnum
from app.core.config import settings
from app.database.connection import db


@pytest.fixture(autouse=True)
def init_test_env():
    db.initialize_sync()


@pytest.mark.anyio
async def test_safety_engine_arming_and_fault_latch():
    engine = SafetyEngine()
    assert engine.arming_state == SoftwareArmingState.DISARMED

    # Arm
    success, msg = await engine.arm_rover()
    assert success is True
    assert engine.arming_state == SoftwareArmingState.ARMED

    # Latch fault
    await engine.latch_fault("Voltage dropped below threshold")
    assert engine.arming_state == SoftwareArmingState.FAULT_LATCHED
    assert engine.active_fault == "Voltage dropped below threshold"

    # Cannot arm while fault latched
    can_arm, arm_msg = await engine.arm_rover()
    assert can_arm is False
    assert "fault latched" in arm_msg.lower()

    # Clear fault -> transitions to DISARMED
    cleared, clear_msg = await engine.clear_fault()
    assert cleared is True
    assert engine.arming_state == SoftwareArmingState.DISARMED
    assert engine.active_fault is None

    # Now can arm again
    can_arm2, _ = await engine.arm_rover()
    assert can_arm2 is True
    assert engine.arming_state == SoftwareArmingState.ARMED


@pytest.mark.anyio
async def test_safety_engine_watchdog():
    engine = SafetyEngine()
    await engine.arm_rover()

    # Temporarily set a low operator heartbeat timeout for testing
    settings.watchdogs.operator_heartbeat_timeout_ms = 100  # 100 ms

    try:
        # Simulate time passing without operator activity
        engine._last_operator_heartbeat = time.time() - 0.2  # 200 ms ago
        await engine.check_watchdogs()

        # Should latch fault
        assert engine.arming_state == SoftwareArmingState.FAULT_LATCHED
        assert "heartbeat timeout" in engine.active_fault.lower()
    finally:
        settings.watchdogs.operator_heartbeat_timeout_ms = None


@pytest.mark.anyio
async def test_arm_controller_heartbeat_and_timeout():
    engine = SafetyEngine()
    assert engine.arm_controller_link == LinkStateEnum.DISCONNECTED

    accepted = engine.record_arm_controller_heartbeat(sequence=1)
    assert accepted is True
    assert engine.arm_controller_link == LinkStateEnum.CONNECTED

    rejected = engine.record_arm_controller_heartbeat(sequence=1)
    assert rejected is False
    assert engine.arm_controller_link == LinkStateEnum.CONNECTED

    accepted_next = engine.record_arm_controller_heartbeat(sequence=2)
    assert accepted_next is True

    engine._last_arm_controller_heartbeat = time.monotonic() - 4.0
    await engine.check_watchdogs()
    assert engine.arm_controller_link == LinkStateEnum.DISCONNECTED

    reaccepted = engine.record_arm_controller_heartbeat(sequence=1)
    assert reaccepted is True
    assert engine.arm_controller_link == LinkStateEnum.CONNECTED


@pytest.mark.anyio
async def test_operator_timeout_logs_the_gap_and_what_reset_it_last(caplog):
    """Logging only (2026-12-24): the fault text and timing stay the same."""
    import logging
    engine = SafetyEngine()
    await engine.arm_rover()
    engine.record_operator_activity("ws PING")
    old = settings.watchdogs.operator_heartbeat_timeout_ms
    settings.watchdogs.operator_heartbeat_timeout_ms = 5000
    try:
        engine._last_operator_heartbeat = time.time() - 6.2
        with caplog.at_level(logging.WARNING, logger="app.safety.safety_engine"):
            await engine.check_watchdogs()
        assert engine.active_fault == "Operator heartbeat timeout (> 5000 ms)"
        line = next(r.getMessage() for r in caplog.records if "[HEARTBEAT]" in r.getMessage())
        assert "6.2 s since the last operator message" in line
        assert "last: ws PING" in line
        assert "operator connection(s) open" in line
    finally:
        settings.watchdogs.operator_heartbeat_timeout_ms = old
