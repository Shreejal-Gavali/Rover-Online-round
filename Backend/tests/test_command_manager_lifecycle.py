import pytest
from app.services.command_manager import CommandLifecycleManager
from app.schemas.command import (
    OperatorDriveCommand,
    HighLevelDriveParams,
    DriveIntentEnum,
    CommandStateEnum,
    CommandAckMessage,
)
from app.safety.safety_engine import safety_engine, SoftwareArmingState
from app.database.connection import db


@pytest.fixture(autouse=True)
def init_test_env():
    db.initialize_sync()
    safety_engine._active_fault = None
    safety_engine._arming_state = SoftwareArmingState.ARMED


@pytest.mark.anyio
async def test_lifecycle_disarmed_rejection():
    # Disarm rover
    await safety_engine.disarm_rover()

    mgr = CommandLifecycleManager()
    cmd = OperatorDriveCommand(
        params=HighLevelDriveParams(
            intent=DriveIntentEnum.FORWARD,
            linear_throttle=0.5,
        )
    )

    success, msg, event = await mgr.submit_drive_command(cmd)
    assert success is False
    assert event.current_state == CommandStateEnum.REJECTED
    assert "DISARMED" in event.error_details


@pytest.mark.anyio
async def test_lifecycle_full_stages():
    mgr = CommandLifecycleManager()

    # Mock dispatch to Pi
    dispatched_packet = {}

    async def mock_pi_dispatch(packet):
        nonlocal dispatched_packet
        dispatched_packet = packet
        return True

    mgr.set_pi_dispatch_callback(mock_pi_dispatch)

    cmd = OperatorDriveCommand(
        params=HighLevelDriveParams(
            intent=DriveIntentEnum.FORWARD,
            linear_throttle=0.8,
        )
    )

    # 1. Submit -> COMMAND_RECEIVED -> COMMAND_VALIDATED -> PI_RECEIVED
    success, msg, event = await mgr.submit_drive_command(cmd)
    assert success is True
    assert event.current_state == CommandStateEnum.PI_RECEIVED
    assert dispatched_packet.get("cmd_id") == cmd.cmd_id

    # 2. Pi reports ESP32_TRANSMITTED
    ack1 = CommandAckMessage(
        cmd_id=cmd.cmd_id,
        source="pi5_gateway",
        state=CommandStateEnum.ESP32_TRANSMITTED,
    )
    await mgr.handle_acknowledgement(ack1)
    assert mgr._active_commands[cmd.cmd_id]["event"].current_state == CommandStateEnum.ESP32_TRANSMITTED

    # 3. ESP32 acknowledges receipt
    ack2 = CommandAckMessage(
        cmd_id=cmd.cmd_id,
        source="esp32_drive",
        state=CommandStateEnum.CONTROLLER_ACKNOWLEDGED,
    )
    await mgr.handle_acknowledgement(ack2)
    # Terminal state removes from active commands
    assert cmd.cmd_id not in mgr._active_commands


@pytest.mark.anyio
async def test_lifecycle_safety_failsafe_cancels_active():
    mgr = CommandLifecycleManager()

    async def mock_pi_dispatch(packet):
        return True

    mgr.set_pi_dispatch_callback(mock_pi_dispatch)

    cmd = OperatorDriveCommand(
        params=HighLevelDriveParams(
            intent=DriveIntentEnum.REVERSE,
            linear_throttle=0.4,
        )
    )
    await mgr.submit_drive_command(cmd)
    assert cmd.cmd_id in mgr._active_commands

    # Trigger emergency fault latch
    await safety_engine.latch_fault("Critical communication loss")
    assert safety_engine.arming_state == SoftwareArmingState.FAULT_LATCHED

    # Verify active command was cancelled
    assert len(mgr._active_commands) == 0
