from datetime import datetime, timezone
from enum import Enum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class RoverMode(str, Enum):
    AUTONOMOUS = "autonomous"
    SEMI_AUTONOMOUS = "semi_autonomous"
    FULL_CONTROLLED = "full_controlled"


class DataValidity(str, Enum):
    VALID = "valid"
    INVALID = "invalid"
    UNAVAILABLE = "unavailable"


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
    model_config = ConfigDict(extra="forbid")

    schema_version: Literal["1.0"] = "1.0"
    message_type: Literal["telemetry"] = "telemetry"

    timestamp: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc)
    )
    source: str = Field(min_length=1)
    sequence: int = Field(ge=0)

    mode_context: ModeContext = Field(default_factory=ModeContext)
    telemetry: list[TelemetryValue] = Field(default_factory=list)