from datetime import datetime, timezone, timedelta
from app.schemas.telemetry import TelemetryMessage, TelemetryValue


class StateManager:
    """
    Maintains the latest accepted telemetry samples.

    Stores validated telemetry in memory.
    Rejects duplicate and out-of-order samples per (source, name).
    Rejects excessively future-dated samples.
    """

    def __init__(self, future_skew_tolerance_seconds: float = 5.0):
        self._telemetry: dict[tuple[str, str], TelemetryValue] = {}
        self._last_sequence: dict[tuple[str, str], int] = {}
        self._mode_context = None
        self._last_message_time: datetime | None = None
        self._data_source: str = "unknown"
        self._future_tolerance = timedelta(seconds=future_skew_tolerance_seconds)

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
        """
        now = datetime.now(timezone.utc)
        accepted = 0
        rejected = 0
        rejection_reasons = []

        # Check message-level timestamp
        msg_time = message.timestamp
        if msg_time.tzinfo is None:
            msg_time = msg_time.replace(tzinfo=timezone.utc)

        if msg_time - now > self._future_tolerance:
            return {
                "accepted": 0,
                "rejected": len(message.telemetry),
                "rejection_reasons": ["Message timestamp is excessively future-dated"],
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

        if accepted > 0:
            self._mode_context = message.mode_context
            self._last_message_time = message.timestamp
            self._data_source = message.source

        return {
            "accepted": accepted,
            "rejected": rejected,
            "rejection_reasons": rejection_reasons,
        }

    def get_snapshot(self) -> dict:
        """
        Return the authoritative rover state.

        This JSON-compatible structure is shared by HTTP and WebSocket.
        """
        # Determine data_source from accepted telemetry if available
        data_source = self._data_source
        if self._telemetry:
            sources = {s.source for s in self._telemetry.values()}
            if "simulator" in sources and len(sources) == 1:
                data_source = "simulator"
            elif any("hardware" in s or "pi" in s or "mega" in s for s in sources):
                data_source = "hardware"

        return {
            "schema_version": "1.0",
            "message_type": "telemetry_snapshot",
            "data_source": data_source,
            "last_message_time": (
                self._last_message_time.isoformat()
                if self._last_message_time
                else None
            ),
            "mode_context": (
                self._mode_context.model_dump(mode="json")
                if self._mode_context
                else None
            ),
            "telemetry": [
                sample.model_dump(mode="json")
                for sample in self._telemetry.values()
            ],
        }

    def clear(self) -> None:
        """Clear all stored state."""
        self._telemetry.clear()
        self._last_sequence.clear()
        self._mode_context = None
        self._last_message_time = None
        self._data_source = "simulator"
