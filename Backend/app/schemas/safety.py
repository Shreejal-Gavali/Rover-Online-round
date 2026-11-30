from pydantic import BaseModel, Field
from typing import Dict, List, Tuple


class JointLimit(BaseModel):
    min: float
    max: float


class SafetyConfig(BaseModel):
    enabled: bool = True
    enabled_gates: List[str] = Field(
        default_factory=lambda: [
            "mode_gate",
            "rate_limit_gate",
            "boundary_gate",
            "voltage_gate",
        ]
    )
    max_linear_speed: float = 2.0
    max_angular_speed: float = 2.0
    battery_cutoff_volts: float = 10.5
    max_commands_per_sec: float = 25.0
    joint_limits: Dict[str, Tuple[float, float]] = Field(
        default_factory=lambda: {
            "base_yaw": (-180.0, 180.0),
            "shoulder_pitch": (0.0, 120.0),
            "elbow_pitch": (0.0, 150.0),
            "wrist_pitch": (-90.0, 90.0),
            "wrist_roll": (-180.0, 180.0),
            "gripper": (0.0, 100.0),
            # 3 Linear Actuators (A1: Main Arm, A2: Elbow, A3: Bucket)
            "a1": (-1.0, 100.0),
            "a2": (-1.0, 100.0),
            "a3": (-1.0, 100.0),
            "actuator_1": (-1.0, 100.0),
            "actuator_2": (-1.0, 100.0),
            "actuator_3": (-1.0, 100.0),
        }
    )


class SafetyCheckResult(BaseModel):
    passed: bool
    status: str  # "PASSED" or "BLOCKED"
    reasons: List[str] = Field(default_factory=list)
