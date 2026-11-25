import sqlite3
from pathlib import Path
from typing import Any
from app.core.config import settings
from app.database.models import INIT_SQL


class DatabaseManager:
    """Thread-safe SQLite manager with strict connection lifecycle management."""

    def __init__(self, db_path: str | None = None):
        self.db_path = db_path or settings.database_path

    def _get_connection(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, check_same_thread=False, timeout=10.0)
        conn.row_factory = sqlite3.Row
        return conn

    def initialize_sync(self):
        Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        conn = self._get_connection()
        try:
            conn.executescript(INIT_SQL)
            conn.commit()
        finally:
            conn.close()

    async def initialize(self):
        self.initialize_sync()

    async def execute_query(self, query: str, params: tuple = ()) -> list[dict[str, Any]]:
        conn = self._get_connection()
        try:
            cursor = conn.cursor()
            cursor.execute(query, params)
            rows = cursor.fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()

    async def execute_write(self, statement: str, params: tuple = ()) -> int:
        conn = self._get_connection()
        try:
            cursor = conn.cursor()
            cursor.execute(statement, params)
            conn.commit()
            return cursor.lastrowid or cursor.rowcount
        finally:
            conn.close()

    async def execute_write_many(self, statement: str, param_list: list[tuple]) -> int:
        if not param_list:
            return 0
        conn = self._get_connection()
        try:
            cursor = conn.cursor()
            cursor.executemany(statement, param_list)
            conn.commit()
            return cursor.rowcount
        finally:
            conn.close()


db = DatabaseManager()
