import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field


class CommandStateEnum(str, Enum):
    COMMAND_RECEIVED = "COMMAND_RECEIVED"
    COMMAND_VALIDATED = "COMMAND_VALIDATED"
    PI_RECEIVED = "PI_RECEIVED"
    ESP32_TRANSMITTED = "ESP32_TRANSMITTED"
    CONTROLLER_ACKNOWLEDGED = "CONTROLLER_ACKNOWLEDGED"
    OUTPUT_APPLIED = "OUTPUT_APPLIED"
    EXECUTION_VERIFIED = "EXECUTION_VERIFIED"

    # Terminal failure states
    REJECTED = "REJECTED"
    TIMED_OUT = "TIMED_OUT"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"
    ACK_UNAVAILABLE = "ACK_UNAVAILABLE"
    APPLICATION_UNREPORTED = "APPLICATION_UNREPORTED"


class DriveIntentEnum(str, Enum):
    FORWARD = "FORWARD"
    REVERSE = "REVERSE"
    LEFT = "LEFT"
    RIGHT = "RIGHT"
    STOP = "STOP"


class HighLevelDriveParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    intent: DriveIntentEnum = DriveIntentEnum.STOP
    linear_throttle: float = Field(default=0.0, ge=-1.0, le=1.0)
    angular_throttle: float = Field(default=0.0, ge=-1.0, le=1.0)
    speed_limit_factor: float | None = Field(default=None, ge=0.0, le=1.0)
    steering_angle_deg: float | None = Field(default=None, ge=-180.0, le=180.0)
    steering_limit_deg: float | None = Field(default=None, ge=0.0, le=180.0)


class OperatorDriveCommand(BaseModel):
    """High-level drive intent command from operator frontend."""
    model_config = ConfigDict(extra="forbid")

    cmd_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    client_timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    target: Literal["drive"] = "drive"
    command_type: Literal["HIGH_LEVEL_DRIVE"] = "HIGH_LEVEL_DRIVE"
    timeout_ms: int | None = Field(default=None, ge=50, le=10000)
    params: HighLevelDriveParams


class ArmActuatorTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    actuator_id: str = Field(min_length=1)  # e.g. "actuator_1", "servo_1"
    target_value: float                      # Normalized position or angle
    unit: str | None = "deg"


class OperatorArmCommand(BaseModel):
    """Actuator target command for robotic arm from operator frontend."""
    model_config = ConfigDict(extra="forbid")

    cmd_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    client_timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    target: Literal["arm"] = "arm"
    command_type: Literal["ARM_ACTUATE"] = "ARM_ACTUATE"
    timeout_ms: int | None = Field(default=None, ge=50, le=10000)
    targets: list[ArmActuatorTarget] = Field(min_length=1)


class CommandLifecycleEvent(BaseModel):
    """Envelope tracking the command across the network and controllers."""
    model_config = ConfigDict(extra="forbid")

    cmd_id: str
    target_subsystem: Literal["drive", "arm"]
    command_type: str
    current_state: CommandStateEnum
    client_timestamp: str
    backend_timestamp: str
    pi_timestamp: str | None = None
    esp32_timestamp: str | None = None
    round_trip_latency_ms: float | None = None
    error_details: str | None = None


class CommandAckMessage(BaseModel):
    """Acknowledgement packet returned from Pi gateway or ESP32."""
    model_config = ConfigDict(extra="forbid")

    cmd_id: str
    source: Literal["pi5_gateway", "esp32_drive", "esp32_arm"]
    state: CommandStateEnum
    timestamp: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    error_code: str | None = None
    feedback_data: dict[str, Any] | None = None


# --- V1 Compatibility Schemas for Existing Services and Tests ---
class CommandTarget(str, Enum):
    LOCOMOTION = "locomotion"
    ARM = "arm"
    SYSTEM = "system"
    DRIVE = "drive"


class CommandType(str, Enum):
    WASD_DRIVE = "wasd_drive"
    SET_JOINT = "set_joint"
    SET_MODE = "set_mode"
    STOP = "stop"
    HIGH_LEVEL_DRIVE = "HIGH_LEVEL_DRIVE"
    ARM_ACTUATE = "ARM_ACTUATE"


class CommandStatus(str, Enum):
    PENDING = "PENDING"
    VALIDATED = "VALIDATED"
    DISPATCHED = "DISPATCHED"
    ACKNOWLEDGED = "ACKNOWLEDGED"
    COMPLETED = "COMPLETED"
    REJECTED = "REJECTED"
    FAILED = "FAILED"
    TIMED_OUT = "TIMED_OUT"
    CANCELLED = "CANCELLED"


class CommandCreateRequest(BaseModel):
    target: CommandTarget
    command_type: CommandType
    payload: dict[str, Any] = Field(default_factory=dict)


class CommandEventResponse(BaseModel):
    id: int
    command_id: str
    from_status: str | None = None
    to_status: str
    message: str | None = None
    timestamp: str | None = None
    created_at: str | None = None


class CommandResponse(BaseModel):
    id: str
    source: str
    target: str
    command_type: str
    payload: dict[str, Any] | None = None
    status: str
    safety_status: str | None = None
    safety_reasons: list[str] | None = None
    dispatched_at: str | None = None
    completed_at: str | None = None
    error_message: str | None = None
    created_at: str | None = None
    updated_at: str | None = None
    events: list[CommandEventResponse] | None = None

