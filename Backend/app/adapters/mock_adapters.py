import asyncio
import time
from datetime import datetime, timezone
from typing import Dict, Any, List, Optional
from app.schemas.telemetry import (
    DataValidity,
    ModeContext,
    RoverMode,
    TelemetryMessage,
    TelemetryValue,
)


import asyncio
import time
from datetime import datetime, timezone
from typing import Dict, Any, List, Optional
from app.schemas.telemetry import (
    DataValidity,
    ModeContext,
    RoverMode,
    TelemetryMessage,
    TelemetryValue,
)


class WheelChannelState:
    """
    Simulated state for an individual rover drive wheel.
    Maintains independent target RPM, actual RPM, encoder tick accumulation,
    angular position (0..360 deg), motor state, and current draw.
    """

    def __init__(self, channel: str):
        self.channel = channel.lower()  # 'fl', 'ml', 'rl', 'fr', 'mr', 'rr'
        self.target_rpm: float = 0.0
        self.current_rpm: float = 0.0
        self.encoder_ticks: int = 0
        self.wheel_position_deg: float = 0.0
        self.motor_state: str = "STOPPED"  # "STOPPED", "RUNNING", "FAULT"
        self.fault_code: str | None = None
        self.accel_rate: float = 25.0  # RPM/s
        self.decel_rate: float = 35.0  # RPM/s
        self.current_draw_amps: float = 0.1

    def step(self, dt: float):
        """Advance wheel physics simulation."""
        if self.motor_state == "FAULT":
            self.current_rpm = 0.0
            self.current_draw_amps = 0.0
            return

        # Acceleration or Deceleration
        if abs(self.target_rpm) < 0.01:
            # Decelerating / Braking to zero-speed stop
            rate = self.decel_rate * dt
            if abs(self.current_rpm) <= rate:
                self.current_rpm = 0.0
                self.motor_state = "STOPPED"
            else:
                self.current_rpm -= rate if self.current_rpm > 0 else -rate
                self.motor_state = "RUNNING"
        else:
            diff = self.target_rpm - self.current_rpm
            rate = (self.accel_rate if abs(self.target_rpm) > abs(self.current_rpm) else self.decel_rate) * dt
            if abs(diff) <= rate:
                self.current_rpm = self.target_rpm
            else:
                self.current_rpm += rate if diff > 0 else -rate
            self.motor_state = "RUNNING" if abs(self.current_rpm) > 0.05 else "STOPPED"

        self.current_rpm = round(self.current_rpm, 2)

        # Accumulate encoder ticks (nominal 100 ticks per revolution)
        ticks_delta = int(self.current_rpm * 100.0 * (dt / 60.0))
        self.encoder_ticks += ticks_delta

        # Continuous angular position (0..360 deg)
        self.wheel_position_deg = round(
            (self.wheel_position_deg + (self.current_rpm * 360.0 * (dt / 60.0))) % 360.0, 1
        )

        # Current draw (idle ~0.1A, up to ~1.8A under full speed)
        if abs(self.current_rpm) > 0.05:
            self.current_draw_amps = round(0.3 + (abs(self.current_rpm) / 30.0) * 1.2, 2)
        else:
            self.current_draw_amps = 0.1


class ESP32LocomotionMock:
    """
    Mock adapter for ESP32 Locomotion controller.
    Simulates:
    - Six-wheel hybrid rocker-bogie chassis with independent channels:
      FL, ML, RL, FR, MR, RR
    - Individual wheel states, encoder ticks, RPM ramping, and stopped/running/fault states
    - Zero-speed behavior after STOP
    - High-level drive intent commands and independent per-channel commands
    - Note: Backend does NOT implement motor mixing; this adapter mimics the
      ESP32 firmware receiving drive targets and reporting wheel metrics.
    """

    WHEEL_CHANNELS = ["fl", "ml", "rl", "fr", "mr", "rr"]

    def __init__(self):
        self.sequence = 0
        self.connected = True
        self.wheels: Dict[str, WheelChannelState] = {
            ch: WheelChannelState(ch) for ch in self.WHEEL_CHANNELS
        }
        self.battery_voltage = 24.2
        self.current_speed = 0.0
        self.target_speed = 0.0
        self.target_steering = 0.0

    @property
    def wheel_rpms(self) -> Dict[str, float]:
        return {f"wheel_rpm_{ch}": self.wheels[ch].current_rpm for ch in self.WHEEL_CHANNELS}

    @property
    def wheel_encoders(self) -> Dict[str, int]:
        return {f"wheel_encoder_{ch}": self.wheels[ch].encoder_ticks for ch in self.WHEEL_CHANNELS}

    @property
    def wheel_states(self) -> Dict[str, str]:
        return {f"wheel_state_{ch}": self.wheels[ch].motor_state for ch in self.WHEEL_CHANNELS}

    @property
    def motor_current(self) -> float:
        total = sum(w.current_draw_amps for w in self.wheels.values())
        return round(total, 2)

    def set_wheel_target(self, channel: str, rpm: float):
        ch = channel.lower()
        if ch in self.wheels:
            self.wheels[ch].target_rpm = max(-30.0, min(30.0, float(rpm)))

    def inject_fault(self, channel: str, fault_code: str = "MOTOR_OVERCURRENT"):
        ch = channel.lower()
        if ch in self.wheels:
            self.wheels[ch].motor_state = "FAULT"
            self.wheels[ch].fault_code = fault_code
            self.wheels[ch].target_rpm = 0.0
            self.wheels[ch].current_rpm = 0.0

    def clear_fault(self, channel: str):
        ch = channel.lower()
        if ch in self.wheels:
            self.wheels[ch].motor_state = "STOPPED"
            self.wheels[ch].fault_code = None

    def process_command(self, command_type: str, payload: dict) -> dict:
        """Process locomotion command (high-level intent, WASD, direct drive, or individual motor)."""
        if not self.connected:
            return {"status": "FAILED", "message": "ESP32 locomotion controller link disconnected"}

        # 1. High-level operator drive intent (Architecture v1)
        if command_type in ("HIGH_LEVEL_DRIVE", "operator_drive"):
            intent = payload.get("intent", "").upper()
            throttle = float(payload.get("linear_throttle", 1.0))
            if throttle == 0.0:
                throttle = 1.0  # default nominal if not provided
            speed_factor = float(payload.get("speed_limit_factor", 1.0) or 1.0)

            base_rpm = 25.0 * throttle * speed_factor

            if intent == "FORWARD":
                for ch in self.WHEEL_CHANNELS:
                    self.set_wheel_target(ch, base_rpm)
                self.target_speed = round(1.2 * throttle * speed_factor, 2)
                return {"status": "ACK", "message": f"Drive intent FORWARD executed at {base_rpm} RPM"}

            elif intent == "REVERSE":
                for ch in self.WHEEL_CHANNELS:
                    self.set_wheel_target(ch, -base_rpm)
                self.target_speed = -round(1.0 * throttle * speed_factor, 2)
                return {"status": "ACK", "message": f"Drive intent REVERSE executed at -{base_rpm} RPM"}

            elif intent in ("LEFT", "PIVOT_LEFT"):
                # Left wheels reverse, right wheels forward
                for ch in ("fl", "ml", "rl"):
                    self.set_wheel_target(ch, -base_rpm * 0.7)
                for ch in ("fr", "mr", "rr"):
                    self.set_wheel_target(ch, base_rpm * 0.7)
                self.target_speed = 0.0
                return {"status": "ACK", "message": "Drive intent PIVOT LEFT executed"}

            elif intent in ("RIGHT", "PIVOT_RIGHT"):
                # Left wheels forward, right wheels reverse
                for ch in ("fl", "ml", "rl"):
                    self.set_wheel_target(ch, base_rpm * 0.7)
                for ch in ("fr", "mr", "rr"):
                    self.set_wheel_target(ch, -base_rpm * 0.7)
                self.target_speed = 0.0
                return {"status": "ACK", "message": "Drive intent PIVOT RIGHT executed"}

            elif intent == "STOP":
                for ch in self.WHEEL_CHANNELS:
                    self.set_wheel_target(ch, 0.0)
                self.target_speed = 0.0
                return {"status": "ACK", "message": "Drive STOP intent executed: all wheels zeroed"}

            return {"status": "REJECTED", "message": f"Invalid drive intent '{intent}'"}

        # 2. WASD Teleoperation
        elif command_type == "wasd_drive":
            keys = [k.lower() for k in payload.get("keys", [])]
            speed_mult = float(payload.get("speed", 1.0))

            if "w" in keys:
                target_rpm = 25.0 * speed_mult
                for ch in self.WHEEL_CHANNELS:
                    self.set_wheel_target(ch, target_rpm)
                self.target_speed = round(1.2 * speed_mult, 2)
            elif "s" in keys:
                target_rpm = -20.0 * speed_mult
                for ch in self.WHEEL_CHANNELS:
                    self.set_wheel_target(ch, target_rpm)
                self.target_speed = -round(1.0 * speed_mult, 2)
            elif "a" in keys:
                for ch in ("fl", "ml", "rl"):
                    self.set_wheel_target(ch, -15.0 * speed_mult)
                for ch in ("fr", "mr", "rr"):
                    self.set_wheel_target(ch, 15.0 * speed_mult)
                self.target_speed = 0.0
            elif "d" in keys:
                for ch in ("fl", "ml", "rl"):
                    self.set_wheel_target(ch, 15.0 * speed_mult)
                for ch in ("fr", "mr", "rr"):
                    self.set_wheel_target(ch, -15.0 * speed_mult)
                self.target_speed = 0.0
            else:
                for ch in self.WHEEL_CHANNELS:
                    self.set_wheel_target(ch, 0.0)
                self.target_speed = 0.0

            return {"status": "ACK", "message": f"WASD drive executed for keys {keys}"}

        # 3. Direct Drive Actions
        elif command_type == "direct_drive":
            action = payload.get("action", "").upper()
            speed = float(payload.get("speed", 1.0))
            return self.process_command("HIGH_LEVEL_DRIVE", {"intent": action, "linear_throttle": speed})

        # 4. Independent Per-Wheel Speed / RPM Command
        elif command_type in ("SET_WHEEL_RPM", "set_motor"):
            channel = payload.get("wheel") or payload.get("channel") or ""
            ch = channel.lower()
            if ch not in self.WHEEL_CHANNELS:
                return {"status": "REJECTED", "message": f"Unknown wheel channel '{channel}' (must be one of {self.WHEEL_CHANNELS})"}

            try:
                rpm = float(payload.get("rpm", payload.get("target_rpm", 0.0)))
            except (ValueError, TypeError):
                return {"status": "REJECTED", "message": "Invalid RPM value"}

            if rpm < -30.0 or rpm > 30.0:
                return {"status": "REJECTED", "message": f"RPM {rpm} out of range [-30, 30]"}

            self.set_wheel_target(ch, rpm)
            return {"status": "ACK", "message": f"Wheel {ch.upper()} target set to {rpm} RPM"}

        # 5. Stop all motors
        elif command_type == "stop":
            for ch in self.WHEEL_CHANNELS:
                self.set_wheel_target(ch, 0.0)
            self.target_speed = 0.0
            return {"status": "ACK", "message": "All 6 drive motors stopped"}

        return {"status": "REJECTED", "message": f"Unknown locomotion command type '{command_type}'"}

    def update_physics(self, dt: float = 1.0):
        """Advance physical simulation for all 6 independent wheel channels."""
        # Step each wheel independently
        for wheel in self.wheels.values():
            wheel.step(dt)

        # Compute mean speed across all active wheels (assuming 0.15m wheel radius: v = rpm * 2 * pi * r / 60)
        mean_rpm = sum(w.current_rpm for w in self.wheels.values()) / len(self.wheels)
        self.current_speed = round((mean_rpm * 2.0 * 3.14159 * 0.15) / 60.0, 2)

        # Simulate gradual battery discharge under motor load
        if abs(self.current_speed) > 0.02:
            self.battery_voltage = max(20.0, round(self.battery_voltage - 0.0005 * dt, 2))

    def generate_telemetry(self, base_sequence: int, timestamp: datetime) -> List[TelemetryValue]:
        self.sequence += 1
        seq = base_sequence + self.sequence
        source = "esp32_locomotion"

        samples = [
            TelemetryValue(
                name="rover_speed",
                value=self.current_speed,
                unit="m/s",
                validity=DataValidity.VALID if self.connected else DataValidity.UNAVAILABLE,
                timestamp=timestamp,
                source=source,
                sequence=seq,
            ),
            TelemetryValue(
                name="battery_voltage",
                value=self.battery_voltage,
                unit="V",
                validity=DataValidity.VALID if self.connected else DataValidity.UNAVAILABLE,
                timestamp=timestamp,
                source=source,
                sequence=seq,
            ),
            TelemetryValue(
                name="motor_current_total",
                value=self.motor_current,
                unit="A",
                validity=DataValidity.VALID if self.connected else DataValidity.UNAVAILABLE,
                timestamp=timestamp,
                source=source,
                sequence=seq,
            ),
        ]

        # 6 Wheel RPMs
        for ch, wheel in self.wheels.items():
            samples.append(
                TelemetryValue(
                    name=f"wheel_rpm_{ch}",
                    value=wheel.current_rpm,
                    unit="rpm",
                    validity=DataValidity.VALID if self.connected else DataValidity.UNAVAILABLE,
                    timestamp=timestamp,
                    source=source,
                    sequence=seq,
                )
            )

        # 6 Wheel Encoders
        for ch, wheel in self.wheels.items():
            samples.append(
                TelemetryValue(
                    name=f"wheel_encoder_{ch}",
                    value=wheel.encoder_ticks,
                    unit="ticks",
                    validity=DataValidity.VALID if self.connected else DataValidity.UNAVAILABLE,
                    timestamp=timestamp,
                    source=source,
                    sequence=seq,
                )
            )

        # 6 Wheel Motor States (STOPPED, RUNNING, FAULT)
        for ch, wheel in self.wheels.items():
            samples.append(
                TelemetryValue(
                    name=f"wheel_state_{ch}",
                    value=wheel.motor_state,
                    unit="state",
                    validity=DataValidity.VALID if self.connected else DataValidity.UNAVAILABLE,
                    timestamp=timestamp,
                    source=source,
                    sequence=seq,
                )
            )

        return samples


class ESP32ArmMock:
    """
    Mock adapter for ESP32 Robotic Arm controller.
    Simulates:
    - 5 DOF arm: base yaw, shoulder pitch, elbow pitch, wrist pitch, wrist roll
    - Gripper actuator (percentage position + force)
    - Closed-loop servo joint movement with configured limits
    - Preset poses: stowed, home, excavation, deposit
    """

    JOINT_LIMITS = {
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

    PRESET_POSES = {
        "stowed": {"base_yaw": 0.0, "shoulder_pitch": 10.0, "elbow_pitch": 140.0, "wrist_pitch": 80.0, "wrist_roll": 0.0, "gripper": 0.0},
        "home": {"base_yaw": 0.0, "shoulder_pitch": 45.0, "elbow_pitch": 45.0, "wrist_pitch": 0.0, "wrist_roll": 0.0, "gripper": 50.0},
        "excavation": {"base_yaw": 0.0, "shoulder_pitch": 80.0, "elbow_pitch": 30.0, "wrist_pitch": -20.0, "wrist_roll": 0.0, "gripper": 100.0},
        "deposit": {"base_yaw": 90.0, "shoulder_pitch": 50.0, "elbow_pitch": 60.0, "wrist_pitch": 15.0, "wrist_roll": 0.0, "gripper": 0.0},
    }

    def __init__(self):
        self.sequence = 0
        self.connected = True
        self.current_joints = {
            "base_yaw": 0.0,
            "shoulder_pitch": 0.0,
            "elbow_pitch": 0.0,
            "wrist_pitch": 0.0,
            "wrist_roll": 0.0,
        }
        self.target_joints = dict(self.current_joints)
        self.gripper_position = 0.0
        self.target_gripper = 0.0
        self.gripper_force = 0.0

    def process_command(self, command_type: str, payload: Any) -> dict:
        if not self.connected:
            return {"status": "FAILED", "message": "ESP32 arm controller link disconnected"}

        # 1. High-Level ARM_ACTUATE (from OperatorArmCommand)
        if command_type in ("ARM_ACTUATE", "operator_arm"):
            targets = []
            if isinstance(payload, list):
                targets = payload
            elif isinstance(payload, dict):
                targets = payload.get("targets", [])

            applied = []
            for t in targets:
                actuator = str(t.get("actuator_id", "")).lower().replace("-", "_")
                val = float(t.get("target_value", 0.0))

                if actuator not in self.JOINT_LIMITS:
                    return {"status": "REJECTED", "message": f"Unknown arm actuator '{actuator}'"}

                min_val, max_val = self.JOINT_LIMITS[actuator]
                if val < min_val or val > max_val:
                    return {
                        "status": "REJECTED",
                        "message": f"Target value {val} for actuator '{actuator}' exceeds range [{min_val}, {max_val}]",
                    }

                if actuator == "gripper":
                    self.target_gripper = val
                else:
                    self.target_joints[actuator] = val
                applied.append(f"{actuator}={val}")

            return {"status": "ACK", "message": f"Arm actuator targets applied: {', '.join(applied)}"}

        elif command_type in ("set_joint", "jog_joint"):
            if not isinstance(payload, dict):
                return {"status": "REJECTED", "message": "Payload must be a dictionary"}
            joint = payload.get("joint", "").lower().replace("-", "_")
            if joint in self.target_joints:
                min_val, max_val = self.JOINT_LIMITS[joint]
                if command_type == "set_joint":
                    val = float(payload.get("angle", 0.0))
                else:  # jog
                    delta = float(payload.get("delta", payload.get("angle", 0.0)))
                    val = self.target_joints[joint] + delta

                if val < min_val or val > max_val:
                    return {
                        "status": "REJECTED",
                        "message": f"Target angle {val} for joint '{joint}' exceeds limits [{min_val}, {max_val}]",
                    }

                self.target_joints[joint] = val
                return {"status": "ACK", "message": f"Joint {joint} target set to {self.target_joints[joint]}"}
            return {"status": "REJECTED", "message": f"Unknown joint {joint}"}

        elif command_type == "set_gripper":
            if not isinstance(payload, dict):
                return {"status": "REJECTED", "message": "Payload must be a dictionary"}
            target = float(payload.get("position", payload.get("gripper", 0.0)))
            if target < 0.0 or target > 100.0:
                return {"status": "REJECTED", "message": f"Gripper target {target}% exceeds range [0, 100]"}
            self.target_gripper = target
            return {"status": "ACK", "message": f"Gripper target set to {self.target_gripper}%"}

        elif command_type == "preset_pose":
            if not isinstance(payload, dict):
                return {"status": "REJECTED", "message": "Payload must be a dictionary"}
            pose_name = payload.get("pose", "").lower()
            if pose_name in self.PRESET_POSES:
                pose = self.PRESET_POSES[pose_name]
                for j, val in pose.items():
                    if j in self.target_joints:
                        self.target_joints[j] = val
                    elif j == "gripper":
                        self.target_gripper = val
                return {"status": "ACK", "message": f"Arm moving to pose '{pose_name}'"}
            return {"status": "REJECTED", "message": f"Unknown pose '{pose_name}'"}

        return {"status": "REJECTED", "message": f"Unknown arm command {command_type}"}

    def update_physics(self, dt: float = 1.0):
        """Simulate smooth joint motion towards targets."""
        joint_speed = 20.0 * dt  # deg/sec
        for j in self.current_joints:
            diff = self.target_joints[j] - self.current_joints[j]
            if abs(diff) <= joint_speed:
                self.current_joints[j] = self.target_joints[j]
            else:
                self.current_joints[j] += joint_speed if diff > 0 else -joint_speed
            self.current_joints[j] = round(self.current_joints[j], 1)

        grip_diff = self.target_gripper - self.gripper_position
        if abs(grip_diff) <= 15.0 * dt:
            self.gripper_position = self.target_gripper
        else:
            self.gripper_position += (15.0 * dt) if grip_diff > 0 else -(15.0 * dt)
        self.gripper_position = round(self.gripper_position, 1)

        self.gripper_force = round(min(self.gripper_position * 0.5, 25.0), 1)

    def generate_telemetry(self, base_sequence: int, timestamp: datetime) -> List[TelemetryValue]:
        self.sequence += 1
        seq = base_sequence + self.sequence
        source = "esp32_arm"
        validity = DataValidity.VALID if self.connected else DataValidity.UNAVAILABLE

        samples = [
            TelemetryValue(
                name="arm_base_yaw",
                value=self.current_joints["base_yaw"],
                unit="deg",
                validity=validity,
                timestamp=timestamp,
                source=source,
                sequence=seq,
            ),
            TelemetryValue(
                name="arm_shoulder_pitch",
                value=self.current_joints["shoulder_pitch"],
                unit="deg",
                validity=validity,
                timestamp=timestamp,
                source=source,
                sequence=seq,
            ),
            TelemetryValue(
                name="arm_elbow_pitch",
                value=self.current_joints["elbow_pitch"],
                unit="deg",
                validity=validity,
                timestamp=timestamp,
                source=source,
                sequence=seq,
            ),
            TelemetryValue(
                name="arm_wrist_pitch",
                value=self.current_joints["wrist_pitch"],
                unit="deg",
                validity=validity,
                timestamp=timestamp,
                source=source,
                sequence=seq,
            ),
            TelemetryValue(
                name="arm_wrist_roll",
                value=self.current_joints["wrist_roll"],
                unit="deg",
                validity=validity,
                timestamp=timestamp,
                source=source,
                sequence=seq,
            ),
            TelemetryValue(
                name="gripper_position",
                value=self.gripper_position,
                unit="%",
                validity=validity,
                timestamp=timestamp,
                source=source,
                sequence=seq,
            ),
            TelemetryValue(
                name="gripper_force",
                value=self.gripper_force,
                unit="N",
                validity=validity,
                timestamp=timestamp,
                source=source,
                sequence=seq,
            ),
        ]
        return samples


class DataLoggerMock:
    """
    Mock adapter for Data Logger / Environmental sensors.
    Simulates onboard temperature, pressure, humidity, datalogger storage and battery.
    """

    def __init__(self):
        self.sequence = 0
        self.connected = True
        self.temperature = 26.5
        self.humidity = 45.0
        self.pressure = 1013.25
        self.logger_battery = 3.95

    def update_physics(self, dt: float = 1.0):
        # Small realistic environmental fluctuations
        import math
        t = time.time()
        self.temperature = round(26.5 + math.sin(t / 10.0) * 0.4, 2)
        self.humidity = round(45.0 + math.cos(t / 15.0) * 1.5, 1)
        self.pressure = round(1013.25 + math.sin(t / 30.0) * 0.2, 2)

    def generate_telemetry(self, base_sequence: int, timestamp: datetime) -> List[TelemetryValue]:
        self.sequence += 1
        seq = base_sequence + self.sequence
        source = "data_logger"
        validity = DataValidity.VALID if self.connected else DataValidity.UNAVAILABLE

        return [
            TelemetryValue(
                name="datalogger_temp",
                value=self.temperature,
                unit="°C",
                validity=validity,
                timestamp=timestamp,
                source=source,
                sequence=seq,
            ),
            TelemetryValue(
                name="datalogger_humidity",
                value=self.humidity,
                unit="%",
                validity=validity,
                timestamp=timestamp,
                source=source,
                sequence=seq,
            ),
            TelemetryValue(
                name="datalogger_pressure",
                value=self.pressure,
                unit="hPa",
                validity=validity,
                timestamp=timestamp,
                source=source,
                sequence=seq,
            ),
            TelemetryValue(
                name="datalogger_voltage",
                value=self.logger_battery,
                unit="V",
                validity=validity,
                timestamp=timestamp,
                source=source,
                sequence=seq,
            ),
        ]


class Pi5GatewayMock:
    """
    Mock adapter for Raspberry Pi 5 Gateway.
    - Bridges the backend on Windows to simulated onboard hardware.
    - Manages communication with:
        * ESP32 Locomotion
        * ESP32 Arm
        * Data Logger
    - Aggregates telemetry from all onboard modules and produces TelemetryMessage packets.
    - Dispatches commands to downstream controllers with simulated lifecycle progression.
    - Supports connection failure / recovery simulation.
    """

    def __init__(self):
        self.esp32_locomotion = ESP32LocomotionMock()
        self.esp32_arm = ESP32ArmMock()
        self.data_logger = DataLoggerMock()
        self.sequence = 0
        self.connected = True
        self.mode_context = ModeContext(
            selected_mode=RoverMode.FULL_CONTROLLED,
            confirmed_mode=RoverMode.FULL_CONTROLLED,
            autonomy_active=False,
        )

    def set_device_connected(self, device_name: str, connected: bool):
        """Simulate connecting or disconnecting a device link."""
        name = device_name.lower()
        if name in ("pi5_gateway", "gateway", "pi5"):
            self.connected = connected
        elif name in ("esp32_locomotion", "locomotion", "drive"):
            self.esp32_locomotion.connected = connected
        elif name in ("esp32_arm", "arm"):
            self.esp32_arm.connected = connected
        elif name in ("data_logger", "datalogger", "logger"):
            self.data_logger.connected = connected

    def get_devices_status(self) -> Dict[str, bool]:
        return {
            "pi5_gateway": self.connected,
            "esp32_locomotion": self.esp32_locomotion.connected,
            "esp32_arm": self.esp32_arm.connected,
            "data_logger": self.data_logger.connected,
        }

    def dispatch_command(self, target: str, command_type: str, payload: Any) -> dict:
        """Route command to appropriate mock controller."""
        if not self.connected:
            return {"status": "FAILED", "message": "Pi 5 gateway link is disconnected"}

        tgt = target.lower()
        if tgt in ("locomotion", "drive"):
            return self.esp32_locomotion.process_command(command_type, payload)
        elif tgt == "arm":
            return self.esp32_arm.process_command(command_type, payload)
        elif tgt == "system":
            if command_type == "set_mode":
                mode_str = payload.get("mode") if isinstance(payload, dict) else str(payload)
                try:
                    rover_mode = RoverMode(mode_str)
                    self.mode_context.selected_mode = rover_mode
                    self.mode_context.confirmed_mode = rover_mode
                    self.mode_context.autonomy_active = (rover_mode == RoverMode.AUTONOMOUS)
                    return {"status": "ACK", "message": f"Mode changed to {mode_str}"}
                except ValueError:
                    return {"status": "REJECTED", "message": f"Invalid mode {mode_str}"}
            elif command_type == "stop":
                self.esp32_locomotion.process_command("stop", {})
                return {"status": "ACK", "message": "System stop processed"}
        return {"status": "REJECTED", "message": f"No handler for target '{target}'"}

    def step(self, dt: float = 1.0) -> TelemetryMessage:
        """Advance physics and generate full telemetry packet."""
        self.sequence += 1
        now = datetime.now(timezone.utc)

        if self.connected:
            self.esp32_locomotion.update_physics(dt)
            self.esp32_arm.update_physics(dt)
            self.data_logger.update_physics(dt)

        base_seq = self.sequence * 20
        samples: List[TelemetryValue] = []
        if self.connected:
            samples.extend(self.esp32_locomotion.generate_telemetry(base_seq, now))
            samples.extend(self.esp32_arm.generate_telemetry(base_seq + 6, now))
            samples.extend(self.data_logger.generate_telemetry(base_seq + 14, now))

        return TelemetryMessage(
            schema_version="1.0",
            message_type="telemetry",
            timestamp=now,
            source="pi5_gateway",
            sequence=self.sequence,
            mode_context=self.mode_context,
            telemetry=samples,
        )


# Global singleton instance for simulated hardware layer
default_gateway_mock = Pi5GatewayMock()


def get_mock_gateway() -> Pi5GatewayMock:
    """Return the authoritative singleton instance of the simulated hardware gateway."""
    global default_gateway_mock
    return default_gateway_mock

