import csv
import io
import json
from datetime import datetime, timezone
from typing import AsyncGenerator, Any
from app.database.connection import db


class TelemetryRepository:
    """Repository handling all telemetry, command lifecycle, and audit persistence."""

    @staticmethod
    async def save_raw_envelope(
        source_identifier: str,
        raw_payload: bytes | str,
        payload_format: str = "json",
        device_session_id: str | None = None,
        sequence_number: int | None = None,
        source_timestamp: str | None = None,
        clock_synchronized: bool = False,
    ) -> int:
        received_timestamp = datetime.now(timezone.utc).isoformat()
        if isinstance(raw_payload, str):
            raw_blob = raw_payload.encode("utf-8")
        else:
            raw_blob = raw_payload

        sql = """
        INSERT INTO raw_telemetry_envelopes (
            received_timestamp, source_identifier, device_session_id,
            sequence_number, source_timestamp, clock_synchronized,
            payload_format, raw_payload_blob
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """
        envelope_id = await db.execute_write(
            sql,
            (
                received_timestamp,
                source_identifier,
                device_session_id,
                sequence_number,
                source_timestamp,
                1 if clock_synchronized else 0,
                payload_format,
                raw_blob,
            ),
        )
        return envelope_id

    @staticmethod
    async def save_channels(envelope_id: int, channels: list[dict[str, Any]]):
        if not channels:
            return

        sql = """
        INSERT INTO telemetry_channels (
            envelope_id, channel_name, source_identifier,
            numeric_value, text_value, unit, validity_status, source_timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """
        rows = [
            (
                envelope_id,
                ch["channel_name"],
                ch["source_identifier"],
                ch.get("numeric_value"),
                ch.get("text_value"),
                ch.get("unit"),
                ch.get("validity_status", "VALID"),
                ch.get("source_timestamp") or datetime.now(timezone.utc).isoformat(),
            )
            for ch in channels
        ]
        await db.execute_write_many(sql, rows)

    @staticmethod
    async def record_command(
        cmd_id: str,
        target_subsystem: str,
        command_type: str,
        payload_text: str,
        initial_state: str = "COMMAND_RECEIVED",
    ):
        now = datetime.now(timezone.utc).isoformat()
        sql = """
        INSERT OR REPLACE INTO command_history (
            cmd_id, created_at, target_subsystem, command_type,
            payload_text, final_lifecycle_state, ack_received_at, round_trip_latency_ms, error_details
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL)
        """
        await db.execute_write(
            sql,
            (cmd_id, now, target_subsystem, command_type, payload_text, initial_state),
        )

    @staticmethod
    async def update_command_lifecycle(
        cmd_id: str,
        new_state: str,
        round_trip_latency_ms: float | None = None,
        error_details: str | None = None,
        ack_timestamp: str | None = None,
        verified_at: str | None = None,
    ):
        sql = """
        UPDATE command_history
        SET final_lifecycle_state = ?,
            round_trip_latency_ms = COALESCE(?, round_trip_latency_ms),
            error_details = COALESCE(?, error_details),
            ack_received_at = COALESCE(?, ack_received_at),
            verified_at = COALESCE(?, verified_at)
        WHERE cmd_id = ?
        """
        await db.execute_write(
            sql,
            (
                new_state,
                round_trip_latency_ms,
                error_details,
                ack_timestamp,
                verified_at,
                cmd_id,
            ),
        )

    @staticmethod
    async def log_event(severity: str, subsystem: str, message: str):
        now = datetime.now(timezone.utc).isoformat()
        sql = """
        INSERT INTO system_events (timestamp, severity, subsystem, event_message)
        VALUES (?, ?, ?, ?)
        """
        await db.execute_write(sql, (now, severity.upper(), subsystem.upper(), message))

    @staticmethod
    async def query_history(
        channel_name: str | None = None,
        source_identifier: str | None = None,
        start_time: str | None = None,
        end_time: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        clauses = []
        params: list[Any] = []

        if channel_name:
            clauses.append("channel_name = ?")
            params.append(channel_name)
        if source_identifier:
            clauses.append("source_identifier = ?")
            params.append(source_identifier)
        if start_time:
            clauses.append("source_timestamp >= ?")
            params.append(start_time)
        if end_time:
            clauses.append("source_timestamp <= ?")
            params.append(end_time)

        where_sql = ("WHERE " + " AND ".join(clauses)) if clauses else ""
        sql = f"""
        SELECT channel_name, source_identifier, numeric_value, text_value, unit, validity_status, source_timestamp
        FROM telemetry_channels
        {where_sql}
        ORDER BY source_timestamp DESC
        LIMIT ?
        """
        params.append(limit)
        return await db.execute_query(sql, tuple(params))

    @staticmethod
    async def export_csv_stream(
        channel_name: str | None = None,
        source_identifier: str | None = None,
        start_time: str | None = None,
        end_time: str | None = None,
    ) -> AsyncGenerator[str, None]:
        """Stream telemetry history as CSV chunks without buffering entire dataset in memory."""
        clauses = []
        params: list[Any] = []

        if channel_name:
            clauses.append("channel_name = ?")
            params.append(channel_name)
        if source_identifier:
            clauses.append("source_identifier = ?")
            params.append(source_identifier)
        if start_time:
            clauses.append("source_timestamp >= ?")
            params.append(start_time)
        if end_time:
            clauses.append("source_timestamp <= ?")
            params.append(end_time)

        where_sql = ("WHERE " + " AND ".join(clauses)) if clauses else ""
        sql = f"""
        SELECT source_timestamp, source_identifier, channel_name, numeric_value, text_value, unit, validity_status
        FROM telemetry_channels
        {where_sql}
        ORDER BY source_timestamp ASC
        """

        # Yield CSV Header
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow([
            "timestamp", "source", "channel", "numeric_value", "text_value", "unit", "validity"
        ])
        yield output.getvalue()
        output.seek(0)
        output.truncate(0)

        # Batch query for streaming
        offset = 0
        batch_size = 500
        while True:
            batch_sql = f"{sql} LIMIT ? OFFSET ?"
            batch_params = tuple(params + [batch_size, offset])
            rows = await db.execute_query(batch_sql, batch_params)
            if not rows:
                break

            for r in rows:
                writer.writerow([
                    r["source_timestamp"],
                    r["source_identifier"],
                    r["channel_name"],
                    r["numeric_value"],
                    r["text_value"],
                    r["unit"],
                    r["validity_status"],
                ])
            yield output.getvalue()
            output.seek(0)
            output.truncate(0)

            if len(rows) < batch_size:
                break
            offset += batch_size
