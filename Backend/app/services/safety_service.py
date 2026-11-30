import time
from collections import deque
from typing import Optional, List, Tuple
from app.db.database import Database, get_db
from app.schemas.safety import SafetyConfig, SafetyCheckResult
from app.services.state_manager import StateManager


class SafetyService:
    def __init__(self, db: Optional[Database] = None, state_manager: Optional[StateManager] = None):
        self.db = db or get_db()
        self.state_manager = state_manager
        self.config = self._load_config()
        self._command_timestamps = deque()

    def _load_config(self) -> SafetyConfig:
        persisted = self.db.get_safety_config()
        if not persisted:
            # Save default config
            default_cfg = SafetyConfig()
            self._save_config(default_cfg)
            return default_cfg
        try:
            return SafetyConfig(**persisted)
        except Exception:
            return SafetyConfig()

    def _save_config(self, cfg: SafetyConfig):
        for k, v in cfg.model_dump().items():
            self.db.set_safety_config_item(k, v)

    def get_config(self) -> SafetyConfig:
        return self.config

    def update_config(self, new_cfg: SafetyConfig) -> SafetyConfig:
        self.config = new_cfg
        self._save_config(new_cfg)
        return self.config

    def check_command(
        self,
        target: str,
        command_type: str,
        payload: dict
    ) -> SafetyCheckResult:
        if not self.config.enabled:
            return SafetyCheckResult(passed=True, status="PASSED", reasons=["Safety disabled by operator config"])

        reasons = []

        # 1. Rate Limit Gate
        if "rate_limit_gate" in self.config.enabled_gates:
            now = time.time()
            # Prune older than 1.0 second
            while self._command_timestamps and now - self._command_timestamps[0] > 1.0:
                self._command_timestamps.popleft()

            if len(self._command_timestamps) >= self.config.max_commands_per_sec:
                reasons.append(
                    f"Rate limit exceeded: maximum {self.config.max_commands_per_sec} commands/sec"
                )
            else:
                self._command_timestamps.append(now)

        # 2. Mode Compatibility Gate
        if "mode_gate" in self.config.enabled_gates and self.state_manager:
            snapshot = self.state_manager.get_snapshot()
            mode_ctx = snapshot.get("mode_context") or {}
            confirmed_mode = mode_ctx.get("confirmed_mode")
            autonomy_active = mode_ctx.get("autonomy_active", False)

            if target in ("locomotion", "arm"):
                if autonomy_active or confirmed_mode == "autonomous":
                    if command_type not in ("set_mode", "stop"):
                        reasons.append(
                            f"Manual actuator command rejected: rover is in autonomous mode ({confirmed_mode})"
                        )

        # 3. Voltage Protection Gate
        if "voltage_gate" in self.config.enabled_gates and self.state_manager:
            snapshot = self.state_manager.get_snapshot()
            telemetry_list = snapshot.get("telemetry", [])
            battery_sample = next((s for s in telemetry_list if s.get("name") == "battery_voltage"), None)
            if battery_sample and battery_sample.get("validity") == "valid":
                try:
                    volts = float(battery_sample.get("value", 0))
                    if volts > 0 and volts < self.config.battery_cutoff_volts:
                        if command_type not in ("set_mode", "stop"):
                            reasons.append(
                                f"Low voltage protection: battery {volts}V < cutoff threshold {self.config.battery_cutoff_volts}V"
                            )
                except (ValueError, TypeError):
                    pass

        # 4. Actuator Boundaries Gate
        if "boundary_gate" in self.config.enabled_gates:
            if target == "locomotion":
                # Check speed boundaries
                speed = payload.get("speed")
                if speed is not None:
                    try:
                        spd_val = float(speed)
                        if spd_val < 0 or spd_val > self.config.max_linear_speed:
                            reasons.append(
                                f"Locomotion speed {spd_val} outside safe boundary [0.0, {self.config.max_linear_speed}]"
                            )
                    except (ValueError, TypeError):
                        reasons.append(f"Invalid speed format: {speed}")

                # Check WASD keys
                keys = payload.get("keys")
                if keys is not None:
                    if not isinstance(keys, list):
                        reasons.append("Payload 'keys' must be a list of strings")
                    else:
                        for k in keys:
                            if not isinstance(k, str) or k.lower() not in ("w", "a", "s", "d"):
                                reasons.append(f"Invalid WASD key '{k}': must be one of ['w', 'a', 's', 'd']")

            elif target == "arm":
                # Check 3 linear actuators targets list if present
                targets = payload.get("targets") if isinstance(payload, dict) else (payload if isinstance(payload, list) else None)
                if isinstance(targets, list):
                    for t in targets:
                        act_id = str(t.get("actuator_id", "")).lower().replace("-", "_")
                        limits = self.config.joint_limits.get(act_id)
                        if not limits:
                            reasons.append(f"Unknown arm actuator '{act_id}'")
                        else:
                            val = t.get("target_value")
                            if val is not None:
                                try:
                                    v_float = float(val)
                                    if v_float < limits[0] or v_float > limits[1]:
                                        reasons.append(
                                            f"Actuator '{act_id}' target {v_float} outside safe boundary {limits}"
                                        )
                                except (ValueError, TypeError):
                                    reasons.append(f"Invalid target value for actuator '{act_id}': {val}")
                else:
                    joint = payload.get("joint")
                    angle = payload.get("angle")
                    if joint and angle is not None:
                        joint_norm = joint.lower().replace("-", "_")
                        limits = self.config.joint_limits.get(joint_norm)
                        if limits:
                            min_ang, max_ang = limits
                            try:
                                ang_val = float(angle)
                                if ang_val < min_ang or ang_val > max_ang:
                                    reasons.append(
                                        f"Arm joint '{joint}' angle {ang_val}° outside safe boundary [{min_ang}°, {max_ang}°]"
                                    )
                            except (ValueError, TypeError):
                                reasons.append(f"Invalid angle format for joint '{joint}': {angle}")

                    # Gripper check
                    gripper = payload.get("gripper")
                    if gripper is not None:
                        try:
                            grip_val = float(gripper)
                            grip_limits = self.config.joint_limits.get("gripper", (0.0, 100.0))
                            if grip_val < grip_limits[0] or grip_val > grip_limits[1]:
                                reasons.append(
                                    f"Gripper value {grip_val} outside safe boundary {grip_limits}"
                                )
                        except (ValueError, TypeError):
                            reasons.append(f"Invalid gripper format: {gripper}")

        passed = len(reasons) == 0
        return SafetyCheckResult(
            passed=passed,
            status="PASSED" if passed else "BLOCKED",
            reasons=reasons,
        )
