import time
from datetime import datetime, timezone, timedelta
from typing import Any, Dict, Optional
from app.core.config import settings
from app.schemas.telemetry import ModeContext, RoverMode, TelemetryMessage, TelemetryValue
from app.db.database import Database, get_db


class StateManager:
    """
    Maintains the latest accepted telemetry samples.

    Stores validated telemetry in memory and persists to SQLite.
    Rejects duplicate and out-of-order samples per (source, name).
    Rejects excessively future-dated samples.
    """

    def __init__(
        self,
        future_skew_tolerance_seconds: float = 5.0,
        db: Optional[Database] = None,
    ):
        self._telemetry: dict[tuple[str, str], TelemetryValue] = {}
        self._last_sequence: dict[tuple[str, str], int] = {}
        self._mode_context: Optional[ModeContext] = None   # as the Pi reports it
        self._operator_selected: Optional[RoverMode] = None
        self._autonomy: Optional[Dict[str, Any]] = None
        # Commanded steering servo angles FL, FR, RL, RR (90 = straight) as the
        # Pi reports them; None = unknown. No position feedback exists.
        self._steer_commanded: Optional[list] = None
        self._steer_time: float = 0.0
        self._last_message_time: datetime | None = None
        self._data_source: str = "hardware"
        self._last_hardware_telemetry_time: float = 0.0
        self._pi5_system_metrics: Optional[Dict[str, Any]] = None
        self._future_tolerance = timedelta(seconds=future_skew_tolerance_seconds)
        self.db = db
        self._devices_override: Optional[Dict[str, bool]] = None
        self._last_db_persist_time: float = 0.0
        self._db_persist_interval_seconds: float = 5.0

    def set_devices_override(self, devices: Optional[Dict[str, bool]]):
        self._devices_override = devices

    def set_pi5_system_metrics(self, metrics: Dict[str, Any]):
        self._pi5_system_metrics = metrics

    def set_operator_mode(self, mode: RoverMode) -> ModeContext:
        """The operator's request only. The confirmed mode is what the Pi reports."""
        self._operator_selected = mode
        return self.mode_context()

    def set_pi_mode_context(self, ctx: Any) -> None:
        try:
            self._mode_context = ModeContext(**ctx) if isinstance(ctx, dict) else None
        except Exception:
            pass

    def set_autonomy(self, autonomy: Any) -> None:
        """One-way mission telemetry from the rover (state, cycle, time left, faults)."""
        self._autonomy = autonomy if isinstance(autonomy, dict) else None

    def set_steer_commanded(self, value: Any) -> bool:
        """Store the Pi's commanded servo angles; returns True if they changed."""
        ok = (isinstance(value, list) and len(value) == 4
              and all(isinstance(a, (int, float)) and not isinstance(a, bool) for a in value))
        new = [float(a) for a in value] if ok else None
        changed = new != self._steer_commanded
        self._steer_commanded = new
        self._steer_time = time.time()
        return changed

    def steer_commanded(self) -> dict:
        return {
            "commanded_deg": self._steer_commanded,
            "age_seconds": round(time.time() - self._steer_time, 2) if self._steer_time else None,
        }

    def mode_context(self) -> ModeContext:
        pi = self._mode_context
        if pi is None and settings.mode == "SIMULATION" and self._operator_selected:
            sel = self._operator_selected            # no Pi: the mock follows at once
            return ModeContext(selected_mode=sel, confirmed_mode=sel,
                               autonomy_active=(sel == RoverMode.AUTONOMOUS))
        return ModeContext(
            selected_mode=self._operator_selected or (pi.selected_mode if pi else None),
            confirmed_mode=pi.confirmed_mode if pi else None,
            autonomy_active=pi.autonomy_active if pi else None,
        )

    def is_autonomy_active(self) -> bool:
        """Blocks manual commands: requested OR confirmed autonomy."""
        ctx = self.mode_context()
        return ctx.selected_mode == RoverMode.AUTONOMOUS or bool(ctx.autonomy_active)

    def get_data_source(self) -> str:
        return self._data_source

    def update(self, message: TelemetryMessage) -> int:
        """
        Accept newer telemetry samples.

        Duplicate and out-of-order samples are rejected.
        Returns the number of samples accepted.
        """
        result = self.update_detailed(message)
        return result["accepted"]

    def update_detailed(self, message: TelemetryMessage) -> dict:
        """
        Accept newer telemetry samples with detailed acceptance and rejection metrics.
        Persists accepted samples to SQLite database if database is configured.
        """
        now = datetime.now(timezone.utc)
        accepted = 0
        rejected = 0
        rejection_reasons = []
        accepted_samples_dict = []

        # Check message-level timestamp
        msg_time = message.timestamp
        if msg_time.tzinfo is None:
            msg_time = msg_time.replace(tzinfo=timezone.utc)

        if msg_time - now > self._future_tolerance:
            return {
                "accepted": 0,
                "rejected": len(message.telemetry),
                "rejection_reasons": ["Message timestamp is excessively future-dated"],
                "accepted_samples": [],
            }

        for sample in message.telemetry:
            key = (sample.source, sample.name)
            previous_sequence = self._last_sequence.get(key)

            # Sequence check: strictly reject duplicates and out-of-order
            if (
                previous_sequence is not None
                and sample.sequence <= previous_sequence
            ):
                rejected += 1
                rejection_reasons.append(
                    f"Sample ({sample.source}:{sample.name}) sequence {sample.sequence} <= previous {previous_sequence}"
                )
                continue

            # Sample timestamp check
            sample_time = sample.timestamp
            if sample_time.tzinfo is None:
                sample_time = sample_time.replace(tzinfo=timezone.utc)

            if sample_time - now > self._future_tolerance:
                rejected += 1
                rejection_reasons.append(
                    f"Sample ({sample.source}:{sample.name}) timestamp is excessively future-dated"
                )
                continue

            # Accept sample
            self._telemetry[key] = sample
            self._last_sequence[key] = sample.sequence
            accepted += 1
            accepted_samples_dict.append(sample.model_dump(mode="json"))

        if accepted > 0:
            self._mode_context = message.mode_context
            self._last_message_time = message.timestamp

            # Correction 4: Require valid, accepted hardware telemetry before marking hardware active
            is_hardware_packet = (
                message.source in ("pi5_gateway", "hardware")
                or any(s.source in ("pi5_gateway", "hardware") for s in message.telemetry)
            )
            if is_hardware_packet:
                self._last_hardware_telemetry_time = now.timestamp()
                self._data_source = "hardware"
            elif self._last_hardware_telemetry_time == 0.0:
                self._data_source = message.source

            # Persist to database (throttled to avoid high-frequency disk I/O)
            if self.db:
                current_time = now.timestamp()
                if (current_time - self._last_db_persist_time) >= self._db_persist_interval_seconds:
                    try:
                        self.db.log_telemetry_batch(accepted_samples_dict)
                        self._last_db_persist_time = current_time
                    except Exception:
                        pass

        return {
            "accepted": accepted,
            "rejected": rejected,
            "rejection_reasons": rejection_reasons,
            "accepted_samples": accepted_samples_dict,
        }

    def get_devices(self) -> Dict[str, bool]:
        if self._devices_override is not None:
            return dict(self._devices_override)

        from app.safety.safety_engine import safety_engine
        from app.schemas.device import LinkStateEnum

        pi_connected = (safety_engine.gateway_link == LinkStateEnum.CONNECTED)
        drive_connected = (safety_engine.drive_controller_link == LinkStateEnum.CONNECTED)
        arm_connected = (safety_engine.arm_controller_link == LinkStateEnum.CONNECTED)
        data_logger_connected = (safety_engine.data_logger_link == LinkStateEnum.CONNECTED)

        return {
            "pi5_gateway": pi_connected,
            "esp32_locomotion": drive_connected,
            "esp32_arm": arm_connected,
            "data_logger": data_logger_connected,
        }

    def get_snapshot(self) -> dict:
        """
        Return the authoritative rover state.
        Never silently substitutes simulation data for hardware telemetry.
        Detects stale hardware telemetry explicitly and reports real gateway status.
        """
        from app.safety.safety_engine import safety_engine
        from app.schemas.device import LinkStateEnum

        pi_connected = (safety_engine.gateway_link == LinkStateEnum.CONNECTED)
        staleness_ms = settings.watchdogs.telemetry_staleness_threshold_ms
        is_stale = False

        if self._last_hardware_telemetry_time > 0.0:
            if staleness_ms:
                elapsed_sec = time.time() - self._last_hardware_telemetry_time
                if elapsed_sec > (staleness_ms / 1000.0):
                    data_source = "hardware_stale"
                    is_stale = True
                else:
                    data_source = "hardware"
            else:
                data_source = "hardware"
        elif pi_connected:
            data_source = "hardware_waiting"
        elif settings.mode == "SIMULATION":
            data_source = "simulator"
        else:
            data_source = "hardware_offline"

        link_state = "DISCONNECTED"
        if pi_connected:
            link_state = "STALE" if is_stale else "CONNECTED"

        gateway_status = {
            "connected": pi_connected,
            "link_state": link_state,
            "last_heartbeat": safety_engine._last_rover_heartbeat if pi_connected else None,
            "telemetry_age_seconds": (
                round(time.time() - self._last_hardware_telemetry_time, 2)
                if self._last_hardware_telemetry_time > 0
                else None
            ),
            "system_metrics": self._pi5_system_metrics,
        }

        active_mode_ctx = self.mode_context()
        return {
            "schema_version": "1.0",
            "message_type": "telemetry_snapshot",
            "data_source": data_source,
            "devices": self.get_devices(),
            "gateway_status": gateway_status,
            "system_metrics": self._pi5_system_metrics,
            "last_message_time": (
                self._last_message_time.isoformat()
                if self._last_message_time
                else None
            ),
            "mode_context": (
                active_mode_ctx.model_dump(mode="json")
                if active_mode_ctx
                else None
            ),
            "autonomy": self._autonomy,
            "steer_commanded": self.steer_commanded(),
            "telemetry": [
                sample.model_dump(mode="json")
                for sample in self._telemetry.values()
            ],
        }

    def reset_sources(self, sources: tuple[str, ...]) -> None:
        """Clear last-seen sequence numbers for reconnecting sources (e.g. Pi gateway restart)."""
        keys_to_clear = [k for k in self._last_sequence if k[0] in sources]
        for k in keys_to_clear:
            self._last_sequence.pop(k, None)

    def clear(self) -> None:
        """Clear all stored state."""
        self._telemetry.clear()
        self._last_sequence.clear()
        self._mode_context = None
        self._operator_selected = None
        self._autonomy = None
        self._steer_commanded = None
        self._steer_time = 0.0
        self._last_message_time = None
        self._data_source = "hardware"
        self._last_hardware_telemetry_time = 0.0
        self._pi5_system_metrics = None
        self._devices_override = None
