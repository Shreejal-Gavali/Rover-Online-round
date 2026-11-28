from datetime import datetime, timezone
from enum import Enum
from typing import Literal, Any
from pydantic import BaseModel, ConfigDict, Field


class RoverMode(str, Enum):
    AUTONOMOUS = "autonomous"
    SEMI_AUTONOMOUS = "semi_autonomous"
    FULL_CONTROLLED = "full_controlled"


class DataValidity(str, Enum):
    VALID = "valid"
    INVALID = "invalid"
    UNAVAILABLE = "unavailable"
    STALE = "stale"


class ModeContext(BaseModel):
    model_config = ConfigDict(extra="forbid")

    selected_mode: RoverMode | None = None
    confirmed_mode: RoverMode | None = None
    autonomy_active: bool | None = None


class TelemetryValue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1)
    value: float | int | bool | str | None
    unit: str | None = None
    validity: DataValidity

    timestamp: datetime
    source: str = Field(min_length=1)
    sequence: int = Field(ge=0)


class TelemetryMessage(BaseModel):
    model_config = ConfigDict(extra="ignore")

    schema_version: Literal["1.0"] = "1.0"
    message_type: Literal["telemetry"] = "telemetry"

    timestamp: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc)
    )
    source: str = Field(min_length=1)
    sequence: int = Field(ge=0)

    mode_context: ModeContext = Field(default_factory=ModeContext)
    devices: dict[str, bool] | None = None
    system_metrics: dict[str, Any] | None = None
    telemetry: list[TelemetryValue] = Field(default_factory=list)


# --- Stage 3: Six-Wheel Drive & Data Logger Models ---

class WheelChannelData(BaseModel):
    model_config = ConfigDict(extra="forbid")

    encoder_ticks: int | None = None
    measured_rpm: float | None = None
    current_draw_amps: float | None = None
    motor_state: str | None = None
    wheel_position_deg: float | None = None
    validity: DataValidity = DataValidity.UNAVAILABLE


class SixWheelTelemetry(BaseModel):
    model_config = ConfigDict(extra="forbid")

    FL: WheelChannelData = Field(default_factory=WheelChannelData)
    ML: WheelChannelData = Field(default_factory=WheelChannelData)
    RL: WheelChannelData = Field(default_factory=WheelChannelData)
    FR: WheelChannelData = Field(default_factory=WheelChannelData)
    MR: WheelChannelData = Field(default_factory=WheelChannelData)
    RR: WheelChannelData = Field(default_factory=WheelChannelData)


class DataLoggerSample(BaseModel):
    model_config = ConfigDict(extra="forbid")

    channel_name: str
    value: float | str | None
    unit: str | None = None
    validity: DataValidity = DataValidity.VALID
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class RawEnvelopeIngest(BaseModel):
    """Generic hardware ingestion model supporting text/binary representations."""
    model_config = ConfigDict(extra="forbid")

    source_identifier: str = Field(min_length=1)
    device_session_id: str | None = None
    sequence_number: int | None = None
    source_timestamp: str | None = None
    payload_format: Literal["json", "ascii_delimited", "binary"] = "json"
    payload_text: str | None = None
    channels: list[dict[str, Any]] = Field(default_factory=list)
