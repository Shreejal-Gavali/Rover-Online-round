#!/usr/bin/env python3
"""
Archive and prune oversized test SQLite databases inside Backend/.
Preserves table schemas and operator user accounts while keeping DB lookups fast.
"""

from __future__ import annotations

import shutil
import sqlite3
from datetime import datetime
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
ARCHIVE_DIR = BASE_DIR / "db_archive"


def archive_and_prune(db_path: Path, tables_to_clear: list[str]) -> None:
    if not db_path.exists():
        print(f"[SKIP] Not found: {db_path.name}")
        return

    ARCHIVE_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    backup_path = ARCHIVE_DIR / f"{db_path.stem}_{stamp}{db_path.suffix}"

    before_mb = db_path.stat().st_size / (1024 * 1024)
    shutil.copy2(db_path, backup_path)

    conn = sqlite3.connect(str(db_path), timeout=30.0)
    try:
        cur = conn.cursor()
        for tbl in tables_to_clear:
            cur.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
                (tbl,),
            )
            if cur.fetchone():
                cur.execute(f"DELETE FROM {tbl}")
        conn.commit()
        cur.execute("VACUUM")
    finally:
        conn.close()

    after_kb = db_path.stat().st_size / 1024
    print(f"[PRUNED] {db_path.name}: {before_mb:.2f} MB -> {after_kb:.1f} KB (backup: {backup_path.name})")


def main() -> None:
    archive_and_prune(
        BASE_DIR / "rover.db",
        ["telemetry_logs", "command_events", "commands"],
    )
    archive_and_prune(
        BASE_DIR / "rover_telemetry.db",
        ["telemetry_channels", "raw_telemetry_envelopes", "command_history", "system_events"],
    )


if __name__ == "__main__":
    main()
