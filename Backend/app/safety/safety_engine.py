import asyncio
import logging
import time
from typing import Callable, Coroutine, Any
from app.core.config import settings
from app.schemas.device import SoftwareArmingState, LinkStateEnum
from app.database.repository import TelemetryRepository

logger = logging.getLogger(__name__)


class SafetyEngine:
    """
    Central safety engine enforcing software arming state,
    hardware authorization gates, and multi-tier watchdog monitoring.
    """

    def __init__(self):
        self._arming_state: SoftwareArmingState = SoftwareArmingState.DISARMED
        self._active_fault: str | None = None
        self._last_operator_heartbeat: float = time.time()
        self._last_operator_source: str | None = None
        self._last_rover_heartbeat: float = time.time()
        self._last_drive_controller_heartbeat: float = 0.0
        self._last_drive_controller_seq: int = -1
        self._last_arm_controller_heartbeat: float = 0.0
        self._last_arm_controller_seq: int = -1

        self._gateway_link: LinkStateEnum = LinkStateEnum.DISCONNECTED
        self._drive_controller_link: LinkStateEnum = LinkStateEnum.DISCONNECTED
        self._arm_controller_link: LinkStateEnum = LinkStateEnum.DISCONNECTED
        self._data_logger_link: LinkStateEnum = LinkStateEnum.DISCONNECTED

        self._on_failsafe_callbacks: list[Callable[[], Coroutine[Any, Any, None]]] = []

    @property
    def arming_state(self) -> SoftwareArmingState:
        return self._arming_state

    @property
    def active_fault(self) -> str | None:
        return self._active_fault

    @property
    def gateway_link(self) -> LinkStateEnum:
        return self._gateway_link

    @property
    def drive_controller_link(self) -> LinkStateEnum:
        return self._drive_controller_link

    @property
    def arm_controller_link(self) -> LinkStateEnum:
        return self._arm_controller_link

    @property
    def data_logger_link(self) -> LinkStateEnum:
        return self._data_logger_link

    def set_gateway_link(self, state: LinkStateEnum):
        self._gateway_link = state

    def set_drive_controller_link(self, state: LinkStateEnum):
        self._drive_controller_link = state

    def set_arm_controller_link(self, state: LinkStateEnum):
        self._arm_controller_link = state

    def set_data_logger_link(self, state: LinkStateEnum):
        self._data_logger_link = state

    def register_failsafe_callback(self, cb: Callable[[], Coroutine[Any, Any, None]]):
        self._on_failsafe_callbacks.append(cb)

    def record_operator_activity(self, source: str | None = None):
        """Update last operator activity timestamp."""
        self._last_operator_heartbeat = time.time()
        self._last_operator_source = source

    def record_rover_heartbeat(self):
        """Update last rover gateway activity timestamp."""
        self._last_rover_heartbeat = time.time()
        if self._gateway_link != LinkStateEnum.CONNECTED:
            self._gateway_link = LinkStateEnum.CONNECTED

    def record_drive_controller_heartbeat(self, sequence: int | None = None) -> bool:
        """
        Record genuine ESP32 locomotion controller heartbeat.
        Enforces monotonic sequence check and updates link state to CONNECTED.
        When disconnected or timed out, accepts the incoming sequence as a new session.
        """
        return self._record_controller_heartbeat(
            link_attr="_drive_controller_link",
            hb_attr="_last_drive_controller_heartbeat",
            seq_attr="_last_drive_controller_seq",
            sequence=sequence,
        )

    def record_arm_controller_heartbeat(self, sequence: int | None = None) -> bool:
        """
        Record genuine ESP32 arm controller heartbeat.
        Enforces monotonic sequence check and updates link state to CONNECTED.
        """
        return self._record_controller_heartbeat(
            link_attr="_arm_controller_link",
            hb_attr="_last_arm_controller_heartbeat",
            seq_attr="_last_arm_controller_seq",
            sequence=sequence,
        )

    def _record_controller_heartbeat(
        self,
        link_attr: str,
        hb_attr: str,
        seq_attr: str,
        sequence: int | None = None,
    ) -> bool:
        current_link = getattr(self, link_attr)
        last_hb = getattr(self, hb_attr)
        last_seq = getattr(self, seq_attr)

        is_disconnected = (current_link != LinkStateEnum.CONNECTED)
        timed_out = last_hb > 0.0 and (time.monotonic() - last_hb) > 3.0

        if sequence is not None:
            if is_disconnected or timed_out:
                setattr(self, seq_attr, sequence)
            elif sequence <= last_seq:
                return False
            else:
                setattr(self, seq_attr, sequence)

        setattr(self, hb_attr, time.monotonic())
        if current_link != LinkStateEnum.CONNECTED:
            setattr(self, link_attr, LinkStateEnum.CONNECTED)
        return True

    async def arm_rover(self) -> tuple[bool, str]:
        """Attempt to arm the rover. Blocked if a fault is latched or hardware unauthorized in hardware mode."""
        if self._arming_state == SoftwareArmingState.FAULT_LATCHED:
            return False, f"Cannot arm rover: fault latched ({self._active_fault}). Clear fault first."

        # Software Arming Gate: Only permitted in SIMULATION mode or verified HARDWARE mode
        if settings.mode == "UNCONFIGURED":
            return False, "Cannot arm: System mode is UNCONFIGURED. Hardware configuration pending Stage 6."

        if settings.mode == "HARDWARE":
            if not settings.hardware_drive_authorized:
                return False, "Cannot arm: Hardware drive is unauthorized (hardware mode locked pending Stage 6 verification)."
            if self._gateway_link != LinkStateEnum.CONNECTED:
                return False, "Cannot arm: Raspberry Pi gateway is not connected."

        self.record_operator_activity()
        self._arming_state = SoftwareArmingState.ARMED
        await TelemetryRepository.log_event("INFO", "SAFETY", "Rover software armed by operator.")
        return True, "Rover successfully armed."

    async def disarm_rover(self, reason: str = "Operator request") -> tuple[bool, str]:
        """Disarm the rover safely."""
        self._arming_state = SoftwareArmingState.DISARMED
        await TelemetryRepository.log_event("INFO", "SAFETY", f"Rover software disarmed ({reason}).")
        return True, "Rover disarmed."

    async def latch_fault(self, fault_message: str):
        """Transition into FAULT_LATCHED state and trigger failsafe actions."""
        self._arming_state = SoftwareArmingState.FAULT_LATCHED
        self._active_fault = fault_message
        await TelemetryRepository.log_event("CRITICAL", "SAFETY", f"Fault latched: {fault_message}")

        # Trigger all registered failsafe callbacks (e.g. command manager neutral reset)
        for cb in self._on_failsafe_callbacks:
            try:
                await cb()
            except Exception:
                pass

    async def clear_fault(self) -> tuple[bool, str]:
        """Clear latched fault and return to DISARMED state."""
        if self._arming_state != SoftwareArmingState.FAULT_LATCHED:
            return True, "No fault was latched."

        prev = self._active_fault
        self._active_fault = None
        self._arming_state = SoftwareArmingState.DISARMED
        self.record_operator_activity()
        await TelemetryRepository.log_event("INFO", "SAFETY", f"Fault cleared: was ({prev}). System DISARMED.")
        return True, "Fault cleared. System in DISARMED state; explicit re-arm required."

    def validate_command_allowed(self, target_subsystem: str) -> tuple[bool, str]:
        """Validate whether a command is permitted under current safety state."""
        if self._arming_state == SoftwareArmingState.FAULT_LATCHED:
            return False, f"Safety rejection: Fault latched ({self._active_fault})."

        if self._arming_state == SoftwareArmingState.DISARMED:
            return False, "Safety rejection: Rover is DISARMED. Arm rover before issuing commands."

        if settings.mode == "UNCONFIGURED":
            return False, "Safety rejection: System mode is UNCONFIGURED (hardware setup pending Stage 6)."

        if settings.mode == "HARDWARE" and not settings.hardware_drive_authorized:
            return False, "Safety rejection: Hardware drive unauthorized (pending Stage 6 verification)."

        return True, "OK"

    async def check_watchdogs(self):
        """Periodic watchdog timer check."""
        now = time.time()

        # 1. Operator Heartbeat
        op_timeout_ms = settings.watchdogs.operator_heartbeat_timeout_ms
        if op_timeout_ms and self._arming_state == SoftwareArmingState.ARMED:
            if (now - self._last_operator_heartbeat) > (op_timeout_ms / 1000.0):
                # Logging only (2026-12-24): what the gap was and what reset it last,
                # to tell a throttled/frozen browser tab from a reconnect.
                try:
                    from app.api.websocket import operator_ws_manager
                    n_ops = len(operator_ws_manager.active_operators)
                except Exception:
                    n_ops = None
                logger.warning(
                    "[HEARTBEAT] operator timeout: %.1f s since the last operator message "
                    "(last: %s); %s operator connection(s) open",
                    now - self._last_operator_heartbeat,
                    self._last_operator_source or "unknown", n_ops,
                )
                await self.latch_fault(f"Operator heartbeat timeout (> {op_timeout_ms} ms)")

        # 2. Rover Gateway Heartbeat
        pi_timeout_ms = settings.watchdogs.pi_network_timeout_ms
        if pi_timeout_ms and self._gateway_link == LinkStateEnum.CONNECTED:
            if (now - self._last_rover_heartbeat) > (pi_timeout_ms / 1000.0):
                self._gateway_link = LinkStateEnum.DISCONNECTED
                await self.latch_fault(f"Rover gateway Wi-Fi link timeout (> {pi_timeout_ms} ms)")

        # 3. Drive & Arm Controller (ESP32) Heartbeat Watchdogs (3-second timeout using monotonic time)
        controller_timeout_sec = 3.0
        if self._drive_controller_link == LinkStateEnum.CONNECTED:
            if (time.monotonic() - self._last_drive_controller_heartbeat) > controller_timeout_sec:
                self._drive_controller_link = LinkStateEnum.DISCONNECTED
        if self._arm_controller_link == LinkStateEnum.CONNECTED:
            if (time.monotonic() - self._last_arm_controller_heartbeat) > controller_timeout_sec:
                self._arm_controller_link = LinkStateEnum.DISCONNECTED


safety_engine = SafetyEngine()
