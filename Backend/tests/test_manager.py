from datetime import datetime, timezone, timedelta
from app.schemas.telemetry import (
    DataValidity,
    TelemetryMessage,
    TelemetryValue,
)
from app.services.state_manager import StateManager


def create_message(sequence: int, value: float, source: str = "simulator") -> TelemetryMessage:
    now = datetime.now(timezone.utc)
    return TelemetryMessage(
        source=source,
        sequence=sequence,
        timestamp=now,
        telemetry=[
            TelemetryValue(
                name="rover_speed",
                value=value,
                unit="m/s",
                validity=DataValidity.VALID,
                timestamp=now,
                source=source,
                sequence=sequence,
            )
        ],
    )


def test_accepts_new_telemetry():
    manager = StateManager()

    accepted = manager.update(create_message(1, 1.5))
    snapshot = manager.get_snapshot()

    assert accepted == 1
    assert snapshot["telemetry"][0]["value"] == 1.5


def test_rejects_old_telemetry():
    manager = StateManager()

    manager.update(create_message(2, 2.0))
    accepted = manager.update(create_message(1, 1.0))

    snapshot = manager.get_snapshot()

    assert accepted == 0
    assert snapshot["telemetry"][0]["value"] == 2.0


def test_clear_state():
    manager = StateManager()

    manager.update(create_message(1, 1.5))
    manager.clear()

    snapshot = manager.get_snapshot()

    assert snapshot["telemetry"] == []
    assert snapshot["last_message_time"] is None


def test_snapshot_contract():
    manager = StateManager()
    manager.update(create_message(1, 1.5))

    snapshot = manager.get_snapshot()

    assert snapshot["schema_version"] == "1.0"
    assert snapshot["message_type"] == "telemetry_snapshot"
    assert isinstance(snapshot["telemetry"], list)
    assert snapshot["telemetry"][0]["source"] == "simulator"


def test_source_specific_sequence_tracking():
    """Verify that sequence tracking is segregated by (source, name)."""
    manager = StateManager()

    # Ingest simulator at seq 10
    manager.update(create_message(10, 1.0, source="simulator"))
    # Ingest hardware at seq 1 (should NOT be rejected because source is different)
    accepted = manager.update(create_message(1, 1.2, source="hardware"))

    assert accepted == 1
    snapshot = manager.get_snapshot()
    assert len(snapshot["telemetry"]) == 2


def test_mixed_sample_snapshot():
    """Verify a snapshot with both new and old/duplicate samples."""
    manager = StateManager()
    manager.update(create_message(5, 1.0, source="simulator"))

    now = datetime.now(timezone.utc)
    mixed_msg = TelemetryMessage(
        source="simulator",
        sequence=6,
        timestamp=now,
        telemetry=[
            TelemetryValue(
                name="rover_speed",
                value=2.0,
                unit="m/s",
                validity=DataValidity.VALID,
                timestamp=now,
                source="simulator",
                sequence=4,  # Duplicate/older sequence (should be rejected)
            ),
            TelemetryValue(
                name="battery_voltage",
                value=12.6,
                unit="V",
                validity=DataValidity.VALID,
                timestamp=now,
                source="simulator",
                sequence=6,  # Newer sequence (should be accepted)
            ),
        ],
    )

    result = manager.update_detailed(mixed_msg)
    assert result["accepted"] == 1
    assert result["rejected"] == 1
    assert "rover_speed" in result["rejection_reasons"][0]

    # Verify that rejected rover_speed did NOT overwrite existing value (1.0)
    snapshot = manager.get_snapshot()
    speed_sample = next(s for s in snapshot["telemetry"] if s["name"] == "rover_speed")
    assert speed_sample["value"] == 1.0


def test_future_dated_sample_rejected():
    """Verify excessively future-dated samples are rejected."""
    manager = StateManager(future_skew_tolerance_seconds=3.0)

    far_future = datetime.now(timezone.utc) + timedelta(seconds=60)
    future_msg = TelemetryMessage(
        source="simulator",
        sequence=1,
        timestamp=far_future,
        telemetry=[
            TelemetryValue(
                name="rover_speed",
                value=3.0,
                unit="m/s",
                validity=DataValidity.VALID,
                timestamp=far_future,
                source="simulator",
                sequence=1,
            )
        ],
    )

    result = manager.update_detailed(future_msg)
    assert result["accepted"] == 0
    assert result["rejected"] == 1


def test_hardware_data_source_detection():
    """Verify that presence of hardware samples classifies snapshot as hardware."""
    manager = StateManager()
    manager.update(create_message(1, 0.5, source="pi5_gateway"))
    snapshot = manager.get_snapshot()
    assert snapshot["data_source"] == "hardware"
