import os
import sqlite3
import json
import threading
from datetime import datetime, timezone
from typing import Any, Optional
from contextlib import contextmanager


DEFAULT_DB_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "rover.db"
)


class Database:
    def __init__(self, db_path: Optional[str] = None):
        self.db_path = db_path or os.getenv("ROVER_DB_PATH", DEFAULT_DB_PATH)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(
            self.db_path,
            timeout=30.0,
            check_same_thread=False
        )
        self._conn.row_factory = sqlite3.Row
        self._init_db()

    @contextmanager
    def get_connection(self):
        with self._lock:
            try:
                yield self._conn
                self._conn.commit()
            except Exception:
                self._conn.rollback()
                raise

    def close(self):
        with self._lock:
            try:
                self._conn.close()
            except Exception:
                pass

    def _init_db(self):
        with self.get_connection() as conn:
            # Users table
            conn.execute("""
                CREATE TABLE IF NOT EXISTS users (
                    username TEXT PRIMARY KEY,
                    password_hash TEXT NOT NULL,
                    role TEXT NOT NULL DEFAULT 'operator',
                    token TEXT UNIQUE NOT NULL,
                    created_at TEXT NOT NULL
                )
            """)

            # Telemetry logs table
            conn.execute("""
                CREATE TABLE IF NOT EXISTS telemetry_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    source TEXT NOT NULL,
                    name TEXT NOT NULL,
                    value TEXT NOT NULL,
                    value_type TEXT NOT NULL DEFAULT 'float',
                    unit TEXT,
                    validity TEXT NOT NULL,
                    sequence INTEGER NOT NULL,
                    timestamp TEXT NOT NULL,
                    recorded_at TEXT NOT NULL
                )
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_telemetry_source_name ON telemetry_logs (source, name)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_telemetry_timestamp ON telemetry_logs (timestamp)")

            # Commands table
            conn.execute("""
                CREATE TABLE IF NOT EXISTS commands (
                    id TEXT PRIMARY KEY,
                    source TEXT NOT NULL,
                    target TEXT NOT NULL,
                    command_type TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    status TEXT NOT NULL,
                    safety_status TEXT NOT NULL,
                    safety_reasons TEXT,
                    error_message TEXT,
                    created_at TEXT NOT NULL,
                    dispatched_at TEXT,
                    completed_at TEXT
                )
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_commands_status ON commands (status)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_commands_created ON commands (created_at)")

            # Command lifecycle events audit log
            conn.execute("""
                CREATE TABLE IF NOT EXISTS command_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    command_id TEXT NOT NULL,
                    from_status TEXT,
                    to_status TEXT NOT NULL,
                    message TEXT,
                    timestamp TEXT NOT NULL,
                    FOREIGN KEY (command_id) REFERENCES commands (id) ON DELETE CASCADE
                )
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_cmd_events_cmd_id ON command_events (command_id)")

            # Safety configuration table (persisted key-value)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS safety_config (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
            """)

            # Seed default operator user if not exists
            cursor = conn.cursor()
            cursor.execute("SELECT username FROM users WHERE username = ?", ("operator",))
            if not cursor.fetchone():
                import hashlib
                default_pw_hash = hashlib.sha256("rover2026".encode()).hexdigest()
                default_token = "rover-operator-token-secret"
                now = datetime.now(timezone.utc).isoformat()
                conn.execute(
                    "INSERT INTO users (username, password_hash, role, token, created_at) VALUES (?, ?, ?, ?, ?)",
                    ("operator", default_pw_hash, "operator", default_token, now)
                )

    # ------------------ User Operations ------------------
    def get_user_by_token(self, token: str) -> Optional[dict]:
        with self.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT username, role, token, created_at FROM users WHERE token = ?", (token,))
            row = cursor.fetchone()
            return dict(row) if row else None

    def get_user_by_username(self, username: str) -> Optional[dict]:
        with self.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT username, password_hash, role, token, created_at FROM users WHERE username = ?", (username,))
            row = cursor.fetchone()
            return dict(row) if row else None

    def create_user(self, username: str, password_hash: str, role: str, token: str) -> dict:
        now = datetime.now(timezone.utc).isoformat()
        with self.get_connection() as conn:
            conn.execute(
                "INSERT INTO users (username, password_hash, role, token, created_at) VALUES (?, ?, ?, ?, ?)",
                (username, password_hash, role, token, now)
            )
        return {"username": username, "role": role, "token": token, "created_at": now}

    # ------------------ Telemetry Ingestion / Query ------------------
    def log_telemetry_batch(self, samples: list[dict]) -> int:
        if not samples:
            return 0
        now = datetime.now(timezone.utc).isoformat()
        rows = []
        for s in samples:
            val = s.get("value")
            val_type = "str"
            if isinstance(val, bool):
                val_type = "bool"
                val_str = "1" if val else "0"
            elif isinstance(val, (int, float)):
                val_type = "float" if isinstance(val, float) else "int"
                val_str = str(val)
            elif val is None:
                val_type = "null"
                val_str = ""
            else:
                val_str = str(val)

            rows.append((
                s.get("source", "unknown"),
                s.get("name", "unknown"),
                val_str,
                val_type,
                s.get("unit"),
                s.get("validity", "valid"),
                int(s.get("sequence", 0)),
                s.get("timestamp", now),
                now
            ))

        with self.get_connection() as conn:
            conn.executemany(
                """INSERT INTO telemetry_logs 
                   (source, name, value, value_type, unit, validity, sequence, timestamp, recorded_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                rows
            )
        return len(rows)

    def query_telemetry(
        self,
        source: Optional[str] = None,
        name: Optional[str] = None,
        start_time: Optional[str] = None,
        end_time: Optional[str] = None,
        limit: int = 500,
        offset: int = 0
    ) -> list[dict]:
        query = "SELECT id, source, name, value, value_type, unit, validity, sequence, timestamp, recorded_at FROM telemetry_logs WHERE 1=1"
        params = []
        if source:
            query += " AND source = ?"
            params.append(source)
        if name:
            query += " AND name = ?"
            params.append(name)
        if start_time:
            query += " AND timestamp >= ?"
            params.append(start_time)
        if end_time:
            query += " AND timestamp <= ?"
            params.append(end_time)

        query += " ORDER BY timestamp DESC, id DESC LIMIT ? OFFSET ?"
        params.extend([limit, offset])

        with self.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, params)
            rows = cursor.fetchall()

        results = []
        for r in rows:
            d = dict(r)
            val_str = d["value"]
            vt = d["value_type"]
            if vt == "float":
                try:
                    d["value"] = float(val_str)
                except ValueError:
                    d["value"] = val_str
            elif vt == "int":
                try:
                    d["value"] = int(val_str)
                except ValueError:
                    d["value"] = val_str
            elif vt == "bool":
                d["value"] = val_str == "1"
            elif vt == "null":
                d["value"] = None
            results.append(d)
        return results

    # ------------------ Commands Lifecycle Tracking ------------------
    def create_command(
        self,
        command_id: str,
        source: str,
        target: str,
        command_type: str,
        payload: dict,
        status: str = "PENDING",
        safety_status: str = "PENDING",
        safety_reasons: Optional[list[str]] = None
    ) -> dict:
        now = datetime.now(timezone.utc).isoformat()
        payload_str = json.dumps(payload)
        safety_reasons_str = json.dumps(safety_reasons or [])

        with self.get_connection() as conn:
            conn.execute(
                """INSERT INTO commands 
                   (id, source, target, command_type, payload, status, safety_status, safety_reasons, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (command_id, source, target, command_type, payload_str, status, safety_status, safety_reasons_str, now)
            )
            conn.execute(
                """INSERT INTO command_events (command_id, from_status, to_status, message, timestamp)
                   VALUES (?, ?, ?, ?, ?)""",
                (command_id, None, status, f"Command created with initial status {status}", now)
            )

        return self.get_command(command_id)

    def update_command_status(
        self,
        command_id: str,
        to_status: str,
        message: Optional[str] = None,
        error_message: Optional[str] = None,
        safety_status: Optional[str] = None,
        safety_reasons: Optional[list[str]] = None
    ) -> Optional[dict]:
        now = datetime.now(timezone.utc).isoformat()
        current = self.get_command(command_id)
        if not current:
            return None

        from_status = current["status"]
        updates = ["status = ?"]
        params: list[Any] = [to_status]

        if error_message is not None:
            updates.append("error_message = ?")
            params.append(error_message)

        if safety_status is not None:
            updates.append("safety_status = ?")
            params.append(safety_status)

        if safety_reasons is not None:
            updates.append("safety_reasons = ?")
            params.append(json.dumps(safety_reasons))

        if to_status == "DISPATCHED" and not current.get("dispatched_at"):
            updates.append("dispatched_at = ?")
            params.append(now)

        if to_status in ("COMPLETED", "FAILED", "REJECTED") and not current.get("completed_at"):
            updates.append("completed_at = ?")
            params.append(now)

        params.append(command_id)
        update_sql = f"UPDATE commands SET {', '.join(updates)} WHERE id = ?"

        with self.get_connection() as conn:
            conn.execute(update_sql, params)
            conn.execute(
                """INSERT INTO command_events (command_id, from_status, to_status, message, timestamp)
                   VALUES (?, ?, ?, ?, ?)""",
                (command_id, from_status, to_status, message or f"Transitioned to {to_status}", now)
            )

        return self.get_command(command_id)

    def get_command(self, command_id: str) -> Optional[dict]:
        with self.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM commands WHERE id = ?", (command_id,))
            row = cursor.fetchone()
            if not row:
                return None
            d = dict(row)
            try:
                d["payload"] = json.loads(d["payload"])
            except Exception:
                pass
            try:
                d["safety_reasons"] = json.loads(d["safety_reasons"]) if d["safety_reasons"] else []
            except Exception:
                d["safety_reasons"] = []
            return d

    def list_commands(
        self,
        status: Optional[str] = None,
        target: Optional[str] = None,
        limit: int = 100,
        offset: int = 0
    ) -> list[dict]:
        query = "SELECT * FROM commands WHERE 1=1"
        params = []
        if status:
            query += " AND status = ?"
            params.append(status)
        if target:
            query += " AND target = ?"
            params.append(target)
        query += " ORDER BY created_at DESC LIMIT ? OFFSET ?"
        params.extend([limit, offset])

        with self.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, params)
            rows = cursor.fetchall()

        results = []
        for r in rows:
            d = dict(r)
            try:
                d["payload"] = json.loads(d["payload"])
            except Exception:
                pass
            try:
                d["safety_reasons"] = json.loads(d["safety_reasons"]) if d["safety_reasons"] else []
            except Exception:
                d["safety_reasons"] = []
            results.append(d)
        return results

    def get_command_events(self, command_id: str) -> list[dict]:
        with self.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT id, command_id, from_status, to_status, message, timestamp FROM command_events WHERE command_id = ? ORDER BY id ASC",
                (command_id,)
            )
            return [dict(r) for r in cursor.fetchall()]

    # ------------------ Safety Config ------------------
    def get_safety_config(self) -> dict[str, Any]:
        with self.get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT key, value FROM safety_config")
            rows = cursor.fetchall()
            result = {}
            for r in rows:
                k, v = r["key"], r["value"]
                try:
                    result[k] = json.loads(v)
                except Exception:
                    result[k] = v
            return result

    def set_safety_config_item(self, key: str, value: Any):
        now = datetime.now(timezone.utc).isoformat()
        val_str = json.dumps(value)
        with self.get_connection() as conn:
            conn.execute(
                """INSERT INTO safety_config (key, value, updated_at) 
                   VALUES (?, ?, ?) 
                   ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at""",
                (key, val_str, now)
            )


# Global singleton instance
_db_instance: Optional[Database] = None


def get_db(db_path: Optional[str] = None) -> Database:
    global _db_instance
    if _db_instance is None or db_path is not None:
        _db_instance = Database(db_path=db_path)
    return _db_instance
