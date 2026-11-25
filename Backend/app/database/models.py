# SQL table definitions and DDL scripts

INIT_SQL = """
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
PRAGMA foreign_keys=ON;

-- 1. Complete Raw Telemetry Envelopes (Binary and Text preservation)
CREATE TABLE IF NOT EXISTS raw_telemetry_envelopes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    received_timestamp TEXT NOT NULL,
    source_identifier TEXT NOT NULL,       -- 'esp32_drive', 'esp32_arm', 'pi5_gateway', 'data_logger', 'simulator'
    device_session_id TEXT,
    sequence_number INTEGER,
    source_timestamp TEXT,
    clock_synchronized INTEGER DEFAULT 0,
    payload_format TEXT NOT NULL,          -- 'binary', 'ascii_delimited', 'json'
    raw_payload_blob BLOB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_raw_source_time 
ON raw_telemetry_envelopes(source_identifier, received_timestamp);

-- 2. Parsed Individual Channels (Fast queries, graphs & statistics)
CREATE TABLE IF NOT EXISTS telemetry_channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    envelope_id INTEGER,
    channel_name TEXT NOT NULL,            -- e.g. 'wheel_ticks_FL', 'rover_speed', 'battery_voltage'
    source_identifier TEXT NOT NULL,
    numeric_value REAL,
    text_value TEXT,
    unit TEXT,
    validity_status TEXT NOT NULL,         -- 'VALID', 'STALE', 'UNAVAILABLE', 'INVALID'
    source_timestamp TEXT,
    FOREIGN KEY(envelope_id) REFERENCES raw_telemetry_envelopes(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_channel_name_time 
ON telemetry_channels(channel_name, source_timestamp);

-- 3. Command Audit Trail
CREATE TABLE IF NOT EXISTS command_history (
    cmd_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    target_subsystem TEXT NOT NULL,        -- 'drive', 'arm'
    command_type TEXT NOT NULL,
    payload_text TEXT NOT NULL,
    final_lifecycle_state TEXT NOT NULL,   -- 'COMMAND_RECEIVED', 'PI_RECEIVED', 'ESP32_TRANSMITTED', etc.
    ack_received_at TEXT,
    verified_at TEXT,
    round_trip_latency_ms REAL,
    error_details TEXT
);

CREATE INDEX IF NOT EXISTS idx_command_created 
ON command_history(created_at);

-- 4. System & Watchdog Event Log
CREATE TABLE IF NOT EXISTS system_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    severity TEXT NOT NULL,                -- 'INFO', 'WARNING', 'ERROR', 'CRITICAL'
    subsystem TEXT NOT NULL,               -- 'GATEWAY', 'WATCHDOG', 'COMM', 'SAFETY', 'DATABASE'
    event_message TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_timestamp 
ON system_events(timestamp);
"""
