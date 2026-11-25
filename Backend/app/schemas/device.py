from datetime import datetime, timezone
from enum import Enum
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field


class LinkStateEnum(str, Enum):
    CONNECTED = "CONNECTED"
    CONNECTING = "CONNECTING"
    RECONNECTING = "RECONNECTING"
    DISCONNECTED = "DISCONNECTED"
    UNCONFIGURED = "UNCONFIGURED"


class SoftwareArmingState(str, Enum):
    DISARMED = "DISARMED"
    ARMED = "ARMED"
    FAULT_LATCHED = "FAULT_LATCHED"


class SystemStatusResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system_mode: str
    software_arming_state: SoftwareArmingState
    hardware_drive_authorized: bool
    gateway_link_state: LinkStateEnum
    drive_controller_link: LinkStateEnum
    arm_controller_link: LinkStateEnum
    data_logger_link: LinkStateEnum
    active_fault: str | None = None
    server_time: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class AuthHandshakeMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["AUTH"] = "AUTH"
    token: str = Field(min_length=1)


class HeartbeatMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["HEARTBEAT"] = "HEARTBEAT"
    sender: Literal["operator", "pi5_gateway"]
    sequence: int = Field(ge=0)
    timestamp: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
