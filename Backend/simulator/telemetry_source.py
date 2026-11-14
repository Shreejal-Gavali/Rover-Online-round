from datetime import datetime, timezone

from app.schemas.telemetry import (
    DataValidity,
    TelemetryMessage,
    TelemetryValue,
)


class TelemetrySimulator:
    def __init__(self):
        self.sequence = 0

    def generate(self) -> TelemetryMessage:
        self.sequence += 1

        speed = round(0.5 + (self.sequence % 10) * 0.1, 2)

        now = datetime.now(timezone.utc)

        return TelemetryMessage(
            source="simulator",
            sequence=self.sequence,
            timestamp=now,
            telemetry=[
                TelemetryValue(
                    name="rover_speed",
                    value=speed,
                    unit="m/s",
                    validity=DataValidity.VALID,
                    timestamp=now,
                    source="simulator",
                    sequence=self.sequence,
                ),
                TelemetryValue(
                    name="battery_voltage",
                    value=12.2,
                    unit="V",
                    validity=DataValidity.VALID,
                    timestamp=now,
                    source="simulator",
                    sequence=self.sequence,
                ),
            ],
        )