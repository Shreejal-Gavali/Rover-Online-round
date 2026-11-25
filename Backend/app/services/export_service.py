import csv
import io
import json
from typing import Optional
from app.db.database import Database, get_db


class ExportService:
    def __init__(self, db: Optional[Database] = None):
        self.db = db or get_db()

    def export_telemetry_csv(
        self,
        source: Optional[str] = None,
        name: Optional[str] = None,
        start_time: Optional[str] = None,
        end_time: Optional[str] = None,
        limit: int = 5000,
    ) -> str:
        records = self.db.query_telemetry(
            source=source,
            name=name,
            start_time=start_time,
            end_time=end_time,
            limit=limit,
        )

        output = io.StringIO()
        fieldnames = [
            "id",
            "timestamp",
            "recorded_at",
            "source",
            "name",
            "value",
            "unit",
            "validity",
            "sequence",
        ]
        writer = csv.DictWriter(output, fieldnames=fieldnames, extrasaction="ignore")
        writer.writeheader()

        for row in records:
            writer.writerow(row)

        return output.getvalue()

    def export_commands_csv(
        self,
        target: Optional[str] = None,
        status: Optional[str] = None,
        limit: int = 5000,
    ) -> str:
        records = self.db.list_commands(target=target, status=status, limit=limit)

        output = io.StringIO()
        fieldnames = [
            "id",
            "created_at",
            "dispatched_at",
            "completed_at",
            "source",
            "target",
            "command_type",
            "status",
            "safety_status",
            "safety_reasons",
            "error_message",
            "payload",
        ]
        writer = csv.DictWriter(output, fieldnames=fieldnames, extrasaction="ignore")
        writer.writeheader()

        for row in records:
            csv_row = dict(row)
            # Format list/dict into JSON strings for CSV cells
            if isinstance(csv_row.get("safety_reasons"), list):
                csv_row["safety_reasons"] = "; ".join(csv_row["safety_reasons"])
            if isinstance(csv_row.get("payload"), dict):
                csv_row["payload"] = json.dumps(csv_row["payload"])
            writer.writerow(csv_row)

        return output.getvalue()


export_service = ExportService()
