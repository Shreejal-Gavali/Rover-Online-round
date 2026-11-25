import time
from datetime import datetime, timezone
from typing import Any
from app.schemas.telemetry import DataLoggerSample, DataValidity
from app.database.repository import TelemetryRepository


class DataLoggerService:
    """
    Manages onboard data logger sensor ingestion, persistence, and state retrieval.
    Handles environmental sensor channels (temperature, humidity, atmospheric pressure, voltage).
    """

    def __init__(self):
        self._latest_samples: dict[str, dict[str, Any]] = {}
        self._last_update_time: float | None = None

    def ingest_sample(self, sample: DataLoggerSample):
        """Store in-memory snapshot and record timestamp."""
        ts_str = sample.timestamp.isoformat() if hasattr(sample.timestamp, "isoformat") else str(sample.timestamp)
        self._latest_samples[sample.channel_name] = {
            "channel": sample.channel_name,
            "value": sample.value,
            "unit": sample.unit,
            "validity": sample.validity.value if hasattr(sample.validity, "value") else str(sample.validity),
            "timestamp": ts_str,
        }
        self._last_update_time = time.time()

    async def ingest_and_persist(self, samples: list[DataLoggerSample]) -> int:
        """Store and persist a batch of data logger samples into SQLite."""
        if not samples:
            return 0

        raw_channels = []
        for s in samples:
            self.ingest_sample(s)
            numeric_val = float(s.value) if isinstance(s.value, (int, float)) else None
            text_val = str(s.value) if numeric_val is None else None
            raw_channels.append({
                "channel_name": s.channel_name,
                "source_identifier": "data_logger",
                "numeric_value": numeric_val,
                "text_value": text_val,
                "unit": s.unit,
                "validity_status": s.validity.value if hasattr(s.validity, "value") else str(s.validity),
                "source_timestamp": s.timestamp.isoformat() if hasattr(s.timestamp, "isoformat") else str(s.timestamp),
            })

        # Save envelope and channels to SQLite
        envelope_id = await TelemetryRepository.save_raw_envelope(
            source_identifier="data_logger",
            raw_payload=str([s.model_dump(mode="json") for s in samples]),
            payload_format="json",
            sequence_number=int(time.time()),
        )
        await TelemetryRepository.save_channels(envelope_id, raw_channels)
        return len(samples)

    def get_latest(self) -> dict[str, Any]:
        """Return the current snapshot of all environmental readings."""
        return {
            "source": "data_logger",
            "last_updated": self._last_update_time,
            "readings": list(self._latest_samples.values()),
        }


data_logger_service = DataLoggerService()
