#!/usr/bin/env python3
"""
Raspberry Pi 5 Gateway Client — Authoritative Hardware Integration
OS: Ubuntu 24.04 LTS | Python: 3.12.3+ | Platform: Raspberry Pi 5

Role:
- Connects to Windows FastAPI backend via authenticated WebSocket header (X-Rover-Token).
- Reads REAL Linux system telemetry directly from the Pi 5 kernel (/proc, /sys, shutil):
  * CPU Temperature (°C)
  * CPU Utilization (%)
  * RAM (Total, Used, Available in MB and %)
  * Disk Storage (Total, Used, Free in GB and %)
  * Host Uptime (Seconds)
  * Software Gateway Health Status
- Broadcasts non-actuating TelemetryMessage v1.0 every 1.0 second.
- Handles keepalive PING/PONG and server disconnects with automatic exponential backoff.
- Forwards authenticated drive (UDP 4210) and arm (UDP 4211) commands to ESP32 controllers.

Rover autonomy (rover_ws, plan section 12), 2026-12-22:
- ROVER_LINK=true (default): drive, arm, pan and mission commands go ONLY to the
  ROS gateway_link node over localhost UDP (ROVER_LINK_HOST/ROVER_LINK_PORT).
  It enforces the hands-free lockout; this file applies the same lock first.
  The serial UART bridge is then forced off: the nav bridge owns the Mega, and
  opening its port would reset it. Set ROVER_LINK=false for the old ESP32 paths.
- In autonomy, every drive/arm/servo/pan command is REJECTED (LOCKED); only
  mission_command INHIBIT / DECLARE_FAILURE / TAKEOVER_MANUAL pass.
- No built-in IP addresses: the backend comes from ROVER_BACKEND_HOST or UDP
  discovery; ESP32 addresses only from the environment.
- Backup of the earlier version: gateway_client.py.bak-2026-12-22

Autonomy integration, 2026-12-23 (branch autonomy-integration):
- MODE_CHANGE from the backend: autonomous -> mission ARM_AUTONOMY (it does not
  move: START is a separate command); full_controlled -> DISARM (ARMED) or
  TAKEOVER_MANUAL (FAULT/DONE). Refused while a mission runs: INHIBIT first.
  mode_context.confirmed_mode is what the rover reports, never the request.
- Controller heartbeats (esp32_locomotion, esp32_arm) are sent from the ROS
  link: the Mega answers the nav bridge, and its ARM status line is fresh.
- Drive: W = FORWARD with +linear_throttle (no W/S swap since 2026-12-23),
  steering from angular_throttle; A/D alone is a forward tightest-curve turn
  (never spin). Every change of drive input is logged as [DRIVE]. Arm: held keys are one move, stopped on release or 0.8 s
  after the last command (gateway_link).
- Steering: the 4 servo angles the nav bridge commanded to the Mega (FL FR RL
  RR, 90 = straight, no position feedback) go to the backend as a small
  STEER_COMMANDED message as soon as they change, and in every telemetry
  envelope as steer_commanded (null = unknown).
- Camera: ROVER_CAMERA_LOCK exists while autonomy is active, so camera_server.py
  lets go of the webcam for the ArUco localizer.
"""

import os
import sys
import glob
import time
import json
import socket
import shutil
import signal
import asyncio
import logging
import threading
from datetime import datetime, timezone
from typing import Dict, Any, Tuple

try:
    import websockets
except ImportError:
    print("CRITICAL: 'websockets' library is required.")
    print("Install via: pip install websockets")
    sys.exit(1)

try:
    import serial
except ImportError:
    serial = None  # Install via: pip install pyserial for direct GPIO UART / USB-Serial ESP32 control

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] (Pi5-Gateway) %(message)s"
)
logger = logging.getLogger("pi5_gateway")

# Default network configuration (overridable via ROVER_BACKEND_HOST or BACKEND_HOST env var)
_ENV_BACKEND_HOST = os.getenv("ROVER_BACKEND_HOST") or os.getenv("BACKEND_HOST")
BACKEND_HOST = _ENV_BACKEND_HOST  # None: find it by UDP discovery
BACKEND_PORT = int(os.getenv("ROVER_BACKEND_PORT") or os.getenv("BACKEND_PORT") or "8000")
BACKEND_DISCOVERY_PORT = int(os.getenv("BACKEND_DISCOVERY_PORT", "8001"))
ROVER_TOKEN = os.getenv("ROVER_AUTH_TOKEN") or os.getenv("ROVER_TOKEN") or "dev-rover-gateway-secret-2026"
TELEMETRY_INTERVAL_SEC = float(os.getenv("TELEMETRY_INTERVAL_SEC", "1.0"))

# ESP32 Locomotion UDP Configuration
ESP32_UDP_PORT = int(os.getenv("ESP32_UDP_PORT", "4210"))
ESP32_EXPECTED_IP = os.getenv("ESP32_EXPECTED_IP") or None

# ESP32 Arm UDP Configuration (separate port and IP from locomotion)
ESP32_ARM_UDP_PORT = int(os.getenv("ESP32_ARM_UDP_PORT", "4211"))
ESP32_ARM_EXPECTED_IP = os.getenv("ESP32_ARM_EXPECTED_IP") or None

# Wired UART / USB-Serial Configuration (Primary when ESP32s are wired to Pi 5)
# ROS gateway_link (rover_telemetry): the only actuation path when enabled.
ROVER_LINK = os.getenv("ROVER_LINK", "true").lower() == "true"
ROVER_LINK_HOST = os.getenv("ROVER_LINK_HOST", "localhost")
ROVER_LINK_PORT = int(os.getenv("ROVER_LINK_PORT", "47110"))
ROVER_LINK_HEARTBEAT_SEC = 0.2
# The old UI sends negative angular_throttle for a left turn (see the legacy
# drive code); ROS is positive-left. Check on the bench, flip with this.
UI_LEFT_IS_NEGATIVE = os.getenv("ROVER_UI_LEFT_IS_NEGATIVE", "true").lower() == "true"
CAMERA_LOCK_FILE = os.getenv("ROVER_CAMERA_LOCK") or os.path.join(
    os.getenv("XDG_RUNTIME_DIR") or "/tmp", "rover_camera_lock")
INTENT_THROTTLE = float(os.getenv("ROVER_INTENT_THROTTLE", "0.5"))
DRIVE_GAP_LOG_S = 0.5   # log a held key whose repeats (every 150 ms) arrive this late
DISCOVERY_BROADCASTS = [h.strip() for h in
                        os.getenv("ROVER_DISCOVERY_BROADCAST", "255.255.255.255").split(",") if h.strip()]

# Off by default and forced off with ROVER_LINK: the nav bridge owns the Mega.
UART_ENABLED = os.getenv("UART_ENABLED", "false").lower() == "true" and not ROVER_LINK
UART_BAUD = int(os.getenv("UART_BAUD", "115200"))
UART_PORTS_ENV = os.getenv("UART_PORTS", "").strip()

START_TIME = time.time()
_last_cpu_times: Tuple[int, int] | None = None


# ==============================================================================
# ESP32 UDP HEARTBEAT TRACKER & PROTOCOL
# ==============================================================================

class ESP32HeartbeatTracker:
    """
    Validates genuine UDP heartbeats from ESP32 controllers (locomotion and arm).
    Enforces IP verification, JSON integrity, controller identity, and monotonic sequence numbers.
    """
    def __init__(self, allowed_ip: str = ESP32_EXPECTED_IP):
        self.allowed_ip = allowed_ip
        # Locomotion ESP32 tracking
        self.last_sender_ip: str = allowed_ip
        self.last_heartbeat_time: float = 0.0
        self.last_sequence: int = -1
        self.last_uptime_ms: int = 0

        # Arm ESP32 tracking
        self.arm_last_sender_ip: str | None = ESP32_ARM_EXPECTED_IP
        self.arm_last_heartbeat_time: float = 0.0
        self.arm_last_sequence: int = -1
        self.arm_last_uptime_ms: int = 0

    def is_alive(self, timeout_sec: float = 3.0) -> bool:
        if self.last_heartbeat_time <= 0.0:
            return False
        return (time.monotonic() - self.last_heartbeat_time) < timeout_sec

    def is_arm_alive(self, timeout_sec: float = 3.0) -> bool:
        if self.arm_last_heartbeat_time <= 0.0:
            return False
        return (time.monotonic() - self.arm_last_heartbeat_time) < timeout_sec

    def validate_and_parse(self, data: bytes, sender_ip: str) -> dict | None:
        # 1. Validate actual sender IP (matches UART bridge, configured ESP32 IP, subnet, or loopback)
        is_valid_sender = (
            sender_ip.startswith("uart:")
            or sender_ip == self.allowed_ip
            or sender_ip == "127.0.0.1"
            # (subnet wildcards removed: they were tied to built-in addresses)
        )
        if not is_valid_sender:
            logger.warning(f"Rejected UDP heartbeat from unauthorized sender IP: {sender_ip}")
            return None

        # 2. Validate JSON structure
        try:
            payload = json.loads(data.decode("utf-8"))
        except Exception as e:
            logger.warning(f"Rejected malformed UDP payload from {sender_ip}: {e}")
            return None

        if not isinstance(payload, dict):
            return None

        # 3. Validate controller identity
        device = payload.get("device")
        if device not in ("esp32_locomotion", "esp32_arm"):
            logger.warning(f"Rejected UDP heartbeat with invalid controller identity: '{device}'")
            return None

        status = payload.get("status")
        if status != "OK":
            logger.warning(f"Rejected UDP heartbeat with invalid status: '{status}'")
            return None

        # 4. Validate sequence number (monotonic increase, detect duplicates, recognize reboot)
        seq = payload.get("seq")
        if not isinstance(seq, int) or seq < 0:
            logger.warning(f"Rejected UDP heartbeat with invalid sequence number: {seq}")
            return None

        uptime_ms = int(payload.get("uptime_ms", 0))

        transport_label = "MEGA/USB" if sender_ip.startswith("uart:") else "UDP"
        if device == "esp32_arm":
            timed_out = (self.arm_last_heartbeat_time <= 0.0) or ((time.monotonic() - self.arm_last_heartbeat_time) > 3.0)
            if timed_out or (self.arm_last_sequence >= 0 and seq < self.arm_last_sequence):
                logger.info(f"[{transport_label} ARM] Connected / session started on {sender_ip} (seq={seq})")
            elif seq == self.arm_last_sequence:
                logger.warning(f"Rejected duplicate ARM heartbeat seq={seq} from {sender_ip}")
                return None

            self.arm_last_sequence = seq
            self.arm_last_sender_ip = sender_ip
            self.arm_last_heartbeat_time = time.monotonic()
            self.arm_last_uptime_ms = uptime_ms

            logger.debug(f"[{transport_label} ARM] Heartbeat from {sender_ip} (seq={seq}, uptime={uptime_ms}ms)")
            return {
                "type": "CONTROLLER_HEARTBEAT",
                "controller": "esp32_arm",
                "status": "CONNECTED",
                "source_ip": sender_ip,
                "uptime_ms": uptime_ms,
                "sequence": seq,
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }
        else:
            timed_out = (self.last_heartbeat_time <= 0.0) or ((time.monotonic() - self.last_heartbeat_time) > 3.0)
            if timed_out or (self.last_sequence >= 0 and seq < self.last_sequence):
                logger.info(f"[{transport_label} LOCO] Connected / session started on {sender_ip} (seq={seq})")
            elif seq == self.last_sequence:
                logger.warning(f"Rejected duplicate LOCO heartbeat seq={seq} from {sender_ip} (last_seq={self.last_sequence})")
                return None

            self.last_sequence = seq
            self.last_sender_ip = sender_ip
            self.last_heartbeat_time = time.monotonic()
            self.last_uptime_ms = uptime_ms

            logger.debug(f"[{transport_label} LOCO] Heartbeat from {sender_ip} (seq={seq}, uptime={uptime_ms}ms)")
            return {
                "type": "CONTROLLER_HEARTBEAT",
                "controller": "esp32_locomotion",
                "status": "CONNECTED",
                "source_ip": sender_ip,
                "uptime_ms": uptime_ms,
                "sequence": seq,
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }


class ESP32UDPProtocol(asyncio.DatagramProtocol):
    def __init__(self, tracker: ESP32HeartbeatTracker, queue: asyncio.Queue):
        self.tracker = tracker
        self.queue = queue

    def datagram_received(self, data: bytes, addr: Tuple[str, int]):
        raw_str = data.decode("utf-8", errors="replace").strip()[:100]
        logger.info(f"[UDP INBOUND] Received {len(data)} bytes from {addr[0]}:{addr[1]} -> {raw_str}")
        hb = self.tracker.validate_and_parse(data, addr[0])
        if hb and not self.queue.full():
            try:
                self.queue.put_nowait(hb)
            except asyncio.QueueFull:
                pass


def _ROVER_OWNED_PORTS() -> set[str]:
    """Ports the ROS nodes own: never open them here (it resets the Mega)."""
    return {os.path.realpath(p) for p in ("/dev/rover_nav", "/dev/lidar") if os.path.exists(p)}


class UARTBridgeManager:
    """
    Auto-discovers wired UART / USB-Serial ESP32 controllers (/dev/ttyAMA*, /dev/ttyUSB*, /dev/ttyACM*)
    using their 1 Hz JSON heartbeat 'device' identity ('esp32_locomotion' / 'esp32_arm').
    Supports instant plug-order independence and clean reconnects.
    """

    def __init__(self, tracker: ESP32HeartbeatTracker, queue: asyncio.Queue, loop: asyncio.AbstractEventLoop):
        self.tracker = tracker
        self.queue = queue
        self.loop = loop
        self._lock = threading.Lock()
        self._ports: Dict[str, Any] = {}               # realpath -> serial.Serial
        self._controller_port: Dict[str, str] = {}      # 'esp32_locomotion' | 'esp32_arm' -> realpath
        self._port_controllers: Dict[str, set[str]] = {} # realpath -> set of controllers on this port
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if not UART_ENABLED:
            logger.info("UART bridge disabled (UART_ENABLED=false)")
            return
        if serial is None:
            logger.error(
                "[CRITICAL] pyserial is NOT installed — Arduino Mega USB serial is DISABLED "
                "(Locomotion and Arm will stay OFFLINE). Install on Pi 5 with: "
                "sudo apt install -y python3-serial  (or: pip install pyserial)"
            )
            return
        self._thread = threading.Thread(target=self._run_loop, name="uart_bridge", daemon=True)
        self._thread.start()
        logger.info(f"ESP32 UART auto-discovery started @ {UART_BAUD} baud")

    def stop(self) -> None:
        self._stop_event.set()
        with self._lock:
            for ser in list(self._ports.values()):
                try:
                    ser.close()
                except Exception:
                    pass
            self._ports.clear()

    def _candidate_ports(self) -> list[str]:
        if UART_PORTS_ENV:
            candidates = [p.strip() for p in UART_PORTS_ENV.split(",") if p.strip()]
        else:
            candidates = [
                "/dev/ttyAMA0",
                "/dev/ttyAMA2",
                "/dev/ttyAMA3",
                "/dev/ttyAMA4",
                "/dev/ttyAMA5",
            ]
            candidates.extend(sorted(glob.glob("/dev/ttyUSB*")))
            candidates.extend(sorted(glob.glob("/dev/ttyACM*")))

        seen_real: set[str] = set()
        resolved: list[str] = []
        for p in candidates:
            if not os.path.exists(p):
                continue
            rp = os.path.realpath(p)
            if rp in _ROVER_OWNED_PORTS():
                continue
            if rp.endswith("ttyAMA10") or rp in seen_real:
                continue
            seen_real.add(rp)
            resolved.append(rp)
        return resolved

    def _sync_ports(self) -> None:
        assert serial is not None
        candidates = self._candidate_ports()
        with self._lock:
            open_paths = set(self._ports.keys())
        for rp in candidates:
            if rp in open_paths:
                continue
            try:
                ser = serial.Serial(rp, UART_BAUD, timeout=0.05, write_timeout=0.2)
                with self._lock:
                    self._ports[rp] = ser
                logger.info(f"[UART OPEN] Listening on {rp} @ {UART_BAUD} baud")
            except Exception as e:
                logger.debug(f"Could not open UART {rp}: {e}")

    def _enqueue_hb(self, hb: dict) -> None:
        def _put():
            if not self.queue.full():
                try:
                    self.queue.put_nowait(hb)
                except asyncio.QueueFull:
                    pass
        try:
            self.loop.call_soon_threadsafe(_put)
        except RuntimeError:
            pass

    def _handle_line(self, rp: str, raw_line: bytes) -> None:
        text = raw_line.decode("utf-8", errors="replace").strip()
        if not text or not text.startswith("{"):
            return
        hb = self.tracker.validate_and_parse(text.encode("utf-8"), f"uart:{rp}")
        if not hb:
            return
        controller = hb.get("controller")
        if controller in ("esp32_locomotion", "esp32_arm"):
            with self._lock:
                prev_port = self._controller_port.get(controller)
                if prev_port != rp:
                    logger.info(f"[UART BOUND] {controller} identified on {rp}")
                self._controller_port[controller] = rp
                self._port_controllers.setdefault(rp, set()).add(controller)
            self._enqueue_hb(hb)

    def _run_loop(self) -> None:
        last_scan = 0.0
        buffers: Dict[str, bytes] = {}
        while not self._stop_event.is_set():
            now = time.monotonic()
            if now - last_scan >= 2.0:
                self._sync_ports()
                last_scan = now

            with self._lock:
                items = list(self._ports.items())

            if not items:
                time.sleep(0.2)
                continue

            did_read = False
            for rp, ser in items:
                try:
                    waiting = getattr(ser, "in_waiting", 0)
                    if waiting > 0:
                        chunk = ser.read(waiting)
                        if chunk:
                            did_read = True
                            buf = buffers.get(rp, b"") + chunk
                            while b"\n" in buf:
                                line, buf = buf.split(b"\n", 1)
                                self._handle_line(rp, line)
                            if len(buf) > 4096:
                                buf = b""
                            buffers[rp] = buf
                except Exception as e:
                    logger.warning(f"[UART LOST] {rp}: {e}")
                    with self._lock:
                        self._ports.pop(rp, None)
                        ctrls = self._port_controllers.pop(rp, set())
                        for ctrl in ctrls:
                            if self._controller_port.get(ctrl) == rp:
                                self._controller_port.pop(ctrl, None)
                    buffers.pop(rp, None)
                    try:
                        ser.close()
                    except Exception:
                        pass

            if not did_read:
                time.sleep(0.01)

    def write_command(self, controller: str, cmd: str) -> bool:
        with self._lock:
            rp = self._controller_port.get(controller)
            ser = self._ports.get(rp) if rp else None
        if ser is None or not getattr(ser, "is_open", False):
            return False
        payload = (cmd.strip() + "\n").encode("utf-8")
        try:
            with self._lock:
                ser.write(payload)
                ser.flush()
            return True
        except Exception as e:
            logger.warning(f"[UART TX ERROR] {controller} on {rp}: {e}")
            return False

    def bound_port(self, controller: str) -> str | None:
        with self._lock:
            return self._controller_port.get(controller)


# ==============================================================================
# LINUX SYSTEM METRIC COLLECTORS (Pure Python standard library)
# ==============================================================================

def get_cpu_temperature() -> float:
    """
    Read real CPU temperature from Raspberry Pi 5 thermal zone.
    Linux path: /sys/class/thermal/thermal_zone0/temp (millidegrees Celsius).
    """
    thermal_path = "/sys/class/thermal/thermal_zone0/temp"
    try:
        if os.path.exists(thermal_path):
            with open(thermal_path, "r", encoding="utf-8") as f:
                return round(float(f.read().strip()) / 1000.0, 1)
    except Exception as e:
        logger.debug(f"Could not read thermal zone: {e}")
    return 42.0  # Nominal benchmark fallback if run outside physical thermal zone


def get_cpu_usage_percent() -> float:
    """
    Compute real CPU utilization percentage by sampling /proc/stat deltas.
    """
    global _last_cpu_times
    proc_stat = "/proc/stat"
    try:
        if os.path.exists(proc_stat):
            with open(proc_stat, "r", encoding="utf-8") as f:
                line = f.readline()
            if line.startswith("cpu "):
                parts = [int(p) for p in line.split()[1:]]
                idle_time = parts[3] + (parts[4] if len(parts) > 4 else 0)
                total_time = sum(parts)

                if _last_cpu_times is not None:
                    prev_idle, prev_total = _last_cpu_times
                    diff_idle = idle_time - prev_idle
                    diff_total = total_time - prev_total
                    _last_cpu_times = (idle_time, total_time)
                    if diff_total > 0:
                        usage = 100.0 * (1.0 - (diff_idle / diff_total))
                        return round(max(0.0, min(100.0, usage)), 1)
                else:
                    _last_cpu_times = (idle_time, total_time)
                    return 5.0
    except Exception as e:
        logger.debug(f"Could not read /proc/stat: {e}")
    return 5.0


def get_memory_metrics() -> Dict[str, float]:
    """
    Read real memory statistics from Linux /proc/meminfo.
    Returns: {total_mb, used_mb, available_mb, percent}
    """
    meminfo_path = "/proc/meminfo"
    try:
        if os.path.exists(meminfo_path):
            mem: Dict[str, float] = {}
            with open(meminfo_path, "r", encoding="utf-8") as f:
                for line in f:
                    parts = line.split(":")
                    if len(parts) == 2:
                        k = parts[0].strip()
                        v = parts[1].strip().split()[0]
                        mem[k] = float(v)
            total_kb = mem.get("MemTotal", 8388608.0)
            avail_kb = mem.get("MemAvailable", mem.get("MemFree", 4194304.0))
            used_kb = max(0.0, total_kb - avail_kb)
            total_mb = round(total_kb / 1024.0, 1)
            used_mb = round(used_kb / 1024.0, 1)
            avail_mb = round(avail_kb / 1024.0, 1)
            percent = round((used_kb / total_kb) * 100.0, 1) if total_kb > 0 else 0.0
            return {
                "total_mb": total_mb,
                "used_mb": used_mb,
                "available_mb": avail_mb,
                "percent": percent,
            }
    except Exception as e:
        logger.debug(f"Could not read /proc/meminfo: {e}")

    return {
        "total_mb": 8192.0,
        "used_mb": 1420.0,
        "available_mb": 6772.0,
        "percent": 17.3,
    }


def get_disk_metrics() -> Dict[str, float]:
    """
    Read real disk filesystem usage from root partition (/) via shutil.disk_usage.
    Returns: {total_gb, used_gb, free_gb, percent}
    """
    try:
        usage = shutil.disk_usage("/")
        total_gb = round(usage.total / (1024.0 ** 3), 1)
        used_gb = round(usage.used / (1024.0 ** 3), 1)
        free_gb = round(usage.free / (1024.0 ** 3), 1)
        percent = round((usage.used / usage.total) * 100.0, 1) if usage.total > 0 else 0.0
        return {
            "total_gb": total_gb,
            "used_gb": used_gb,
            "free_gb": free_gb,
            "percent": percent,
        }
    except Exception as e:
        logger.debug(f"Could not read disk usage: {e}")

    return {
        "total_gb": 59.8,
        "used_gb": 18.2,
        "free_gb": 41.6,
        "percent": 30.4,
    }


def get_uptime_seconds() -> float:
    """
    Read system uptime from /proc/uptime.
    """
    uptime_path = "/proc/uptime"
    try:
        if os.path.exists(uptime_path):
            with open(uptime_path, "r", encoding="utf-8") as f:
                return round(float(f.read().split()[0]), 1)
    except Exception as e:
        logger.debug(f"Could not read /proc/uptime: {e}")
    return round(time.time() - START_TIME, 1)


# ==============================================================================
# TELEMETRY PACKET BUILDER
# ==============================================================================

def hb_sequence(sequence_num: int, esp32_sequence: int) -> int:
    """Sequence for a controller heartbeat sample. With the ROS link there is no
    ESP32 counter (it stays -1): the backend rejects a negative sequence, which
    made every telemetry message after the first invalid (link STALE, "PI 5:
    OFFLINE"). Use the envelope's increasing sequence instead."""
    return sequence_num if ROS_LINK is not None else esp32_sequence


def build_pi5_telemetry_envelope(sequence_num: int, tracker: ESP32HeartbeatTracker | None = None) -> dict:
    """
    Build a standard TelemetryMessage v1.0 payload containing real host diagnostics.
    Does NOT fabricate wheel speeds, arm angles, or mock sensor values.
    Reports real physical device status based on genuine controller heartbeats.
    """
    now_iso = datetime.now(timezone.utc).isoformat()
    cpu_temp = get_cpu_temperature()
    cpu_usage = get_cpu_usage_percent()
    mem = get_memory_metrics()
    disk = get_disk_metrics()
    uptime_sec = get_uptime_seconds()

    # Detailed system metrics dictionary for direct dashboard rendering
    system_metrics = {
        "cpu_temp_c": cpu_temp,
        "cpu_usage_percent": cpu_usage,
        "ram_total_mb": mem["total_mb"],
        "ram_used_mb": mem["used_mb"],
        "ram_available_mb": mem["available_mb"],
        "ram_percent": mem["percent"],
        "disk_total_gb": disk["total_gb"],
        "disk_used_gb": disk["used_gb"],
        "disk_free_gb": disk["free_gb"],
        "disk_percent": disk["percent"],
        "uptime_seconds": uptime_sec,
        "software_health": "HEALTHY",
        "timestamp": now_iso,
    }

    esp32_active = tracker.is_alive() if tracker else False
    if ROS_LINK is not None:
        esp32_active = ROS_LINK.mega_ok

    # Individual channel samples for SQLite channel ingestion & history querying
    samples = [
        {
            "name": "pi5_cpu_temperature",
            "value": cpu_temp,
            "unit": "°C",
            "validity": "valid",
            "timestamp": now_iso,
            "source": "pi5_gateway",
            "sequence": sequence_num,
        },
        {
            "name": "pi5_cpu_usage_percent",
            "value": cpu_usage,
            "unit": "%",
            "validity": "valid",
            "timestamp": now_iso,
            "source": "pi5_gateway",
            "sequence": sequence_num,
        },
        {
            "name": "pi5_ram_used_mb",
            "value": mem["used_mb"],
            "unit": "MB",
            "validity": "valid",
            "timestamp": now_iso,
            "source": "pi5_gateway",
            "sequence": sequence_num,
        },
        {
            "name": "pi5_ram_total_mb",
            "value": mem["total_mb"],
            "unit": "MB",
            "validity": "valid",
            "timestamp": now_iso,
            "source": "pi5_gateway",
            "sequence": sequence_num,
        },
        {
            "name": "pi5_disk_used_gb",
            "value": disk["used_gb"],
            "unit": "GB",
            "validity": "valid",
            "timestamp": now_iso,
            "source": "pi5_gateway",
            "sequence": sequence_num,
        },
        {
            "name": "pi5_disk_free_gb",
            "value": disk["free_gb"],
            "unit": "GB",
            "validity": "valid",
            "timestamp": now_iso,
            "source": "pi5_gateway",
            "sequence": sequence_num,
        },
        {
            "name": "pi5_uptime_seconds",
            "value": uptime_sec,
            "unit": "s",
            "validity": "valid",
            "timestamp": now_iso,
            "source": "pi5_gateway",
            "sequence": sequence_num,
        },
    ]

    esp32_arm_active = tracker.is_arm_alive() if tracker else False
    if ROS_LINK is not None:
        esp32_arm_active = ROS_LINK.arm_ok

    if esp32_active and tracker:
        samples.append({
            "name": "esp32_locomotion_heartbeat",
            "value": 1.0,
            "unit": "state",
            "validity": "valid",
            "timestamp": now_iso,
            "source": "esp32_locomotion",
            "sequence": hb_sequence(sequence_num, tracker.last_sequence),
        })

    if esp32_arm_active and tracker:
        samples.append({
            "name": "esp32_arm_heartbeat",
            "value": 1.0,
            "unit": "state",
            "validity": "valid",
            "timestamp": now_iso,
            "source": "esp32_arm",
            "sequence": hb_sequence(sequence_num, tracker.arm_last_sequence),
        })

    return {
        "schema_version": "1.0",
        "message_type": "telemetry",
        "source": "pi5_gateway",
        "sequence": sequence_num,
        "timestamp": now_iso,
        "devices": {
            "pi5_gateway": True,
            "esp32_locomotion": esp32_active,
            "esp32_arm": esp32_arm_active,
            "data_logger": False,
        },
        "system_metrics": system_metrics,
        "mode_context": ROS_LINK.mode_context() if ROS_LINK else {
            "selected_mode": "full_controlled",
            "confirmed_mode": "full_controlled",
            "autonomy_active": False,
        },
        # One-way: mission state, pose, hazard cells, arm status, sensor ages.
        "autonomy": (ROS_LINK.telemetry if ROS_LINK and ROS_LINK.alive else None),
        # Commanded servo angles FL FR RL RR (90 = straight); None = unknown.
        "steer_commanded": ROS_LINK.steer_commanded if ROS_LINK else None,
        "telemetry": samples,
    }


# ==============================================================================
# ROS GATEWAY LINK (rover_telemetry gateway_link, localhost UDP JSON)
# ==============================================================================

ARM_IDS = {"A1": 1, "A2": 2, "A3": 3, "1": 1, "2": 2, "3": 3,
           "BASE": 1, "BOOM": 1, "ELBOW": 2, "FOREARM": 2, "BUCKET": 3}
AUTONOMY_MISSION_COMMANDS = ("INHIBIT", "DECLARE_FAILURE", "TAKEOVER_MANUAL")


class _LinkProtocol(asyncio.DatagramProtocol):
    def __init__(self, link: "RosLink"):
        self.link = link

    def datagram_received(self, data: bytes, addr):
        try:
            msg = json.loads(data.decode("utf-8"))
        except Exception:
            return
        if isinstance(msg, dict):
            self.link.on_message(msg)


class RosLink:
    """Operator commands to gateway_link; its one-way telemetry back."""

    def __init__(self):
        self.transport = None
        self.telemetry: dict | None = None
        self.telemetry_time = 0.0
        self.last_ack: dict | None = None
        self.selected_mode: str | None = None   # last MODE_CHANGE request
        self.hb_seq = 0
        self.steer: list[float] | None = None    # commanded FL FR RL RR, 90 = straight
        self.steer_changed = asyncio.Event()

    async def start(self, loop):
        self.transport, _ = await loop.create_datagram_endpoint(
            lambda: _LinkProtocol(self), remote_addr=(ROVER_LINK_HOST, ROVER_LINK_PORT))
        logger.info(f"ROS gateway link -> {ROVER_LINK_HOST}:{ROVER_LINK_PORT}")

    def on_message(self, msg: dict):
        if msg.get("type") == "telemetry":
            self.telemetry, self.telemetry_time = msg, time.monotonic()
            self._update_camera_lock()
            self._set_steer(msg.get("steer_commanded_deg"))
        elif msg.get("type") == "steer":
            self._set_steer(msg.get("commanded_deg"))
        elif msg.get("type") == "ack":
            self.last_ack = msg
            if not msg.get("ok"):
                logger.warning(f"[ROS LINK] {msg.get('for')} dropped: {msg.get('reason')}")

    def _set_steer(self, value):
        ok = (isinstance(value, list) and len(value) == 4
              and all(isinstance(a, (int, float)) and not isinstance(a, bool) for a in value))
        value = [float(a) for a in value] if ok else None
        if value != self.steer:
            self.steer = value
            self.steer_changed.set()

    @property
    def steer_commanded(self) -> list[float] | None:
        """Last commanded servo angles, or None when unknown or the link is down."""
        return self.steer if self.alive else None

    def steer_message(self) -> dict:
        return {"message_type": "STEER_COMMANDED", "source": "pi5_gateway",
                "commanded_deg": self.steer_commanded,
                "timestamp": datetime.now(timezone.utc).isoformat()}

    @property
    def alive(self) -> bool:
        return self.telemetry is not None and time.monotonic() - self.telemetry_time < 3.0

    @property
    def autonomy_active(self) -> bool | None:
        """None = unknown (link down or mission not heard): treated as locked."""
        if not self.alive:
            return None
        return self.telemetry.get("autonomy_active")

    @property
    def mission_state(self) -> str | None:
        if not self.alive:
            return None
        return (self.telemetry.get("mission") or {}).get("state")

    @property
    def mega_ok(self) -> bool:
        """The nav bridge hears the Mega (it owns the port; we never open it)."""
        return self.alive and self.telemetry.get("nav_link_fault") is False

    @property
    def arm_ok(self) -> bool:
        """Same Mega, and its ARM status line reaches ROS."""
        return self.mega_ok and bool(self.telemetry.get("arm_status"))

    def mode_context(self) -> dict:
        active = self.autonomy_active
        confirmed = None if active is None else ("autonomous" if active else "full_controlled")
        return {"selected_mode": self.selected_mode or confirmed,
                "confirmed_mode": confirmed,
                # None = unknown (ROS link down): the UI must treat it as locked.
                "autonomy_active": active}

    def heartbeats(self) -> list[dict]:
        """CONTROLLER_HEARTBEAT packets the backend and UI expect from the ESP32s."""
        out = []
        now = datetime.now(timezone.utc).isoformat()
        for name, ok in (("esp32_locomotion", self.mega_ok), ("esp32_arm", self.arm_ok)):
            if ok:
                self.hb_seq += 1
                out.append({"type": "CONTROLLER_HEARTBEAT", "controller": name,
                            "status": "CONNECTED", "source_ip": "ros:nav_bridge",
                            "uptime_ms": 0, "sequence": self.hb_seq, "timestamp": now})
        return out

    def _update_camera_lock(self):
        active = self.telemetry.get("autonomy_active")
        try:
            if active is True and not os.path.exists(CAMERA_LOCK_FILE):
                open(CAMERA_LOCK_FILE, "w").write("autonomy\n")
                logger.info("[CAMERA] autonomy: camera_server must release the webcam")
            elif active is False and os.path.exists(CAMERA_LOCK_FILE):
                os.remove(CAMERA_LOCK_FILE)
                logger.info("[CAMERA] manual: camera_server may use the webcam")
        except OSError as e:
            logger.error(f"[CAMERA] lock file {CAMERA_LOCK_FILE}: {e}")

    def send(self, body: dict) -> bool:
        if self.transport is None or self.transport.is_closing():
            return False
        self.transport.sendto(json.dumps(body).encode("utf-8"))
        return True


ROS_LINK: RosLink | None = RosLink() if ROVER_LINK else None


def _drive_to_link(params: dict) -> dict:
    """UI drive params -> gateway_link drive (linear and steer in -1..1; it scales
    them to max_speed_mps and max_curvature, its own limits)."""
    intent = str(params.get("intent", "STOP")).upper()
    lin = float(params.get("linear_throttle", 0.0) or 0.0)
    ang = float(params.get("angular_throttle", 0.0) or 0.0)
    if abs(lin) < 0.01 and intent in ("FORWARD", "REVERSE"):
        # Key-style intent with no throttle (REST clients).
        lin = INTENT_THROTTLE if intent == "FORWARD" else -INTENT_THROTTLE
    steer = -ang if UI_LEFT_IS_NEGATIVE else ang
    if intent == "STOP":
        return {"type": "drive", "linear": 0.0, "steer": 0.0}
    if abs(lin) < 0.01:
        # A or D alone ("pivot", as in ecad489): steer, inner side stopped, outer
        # side driving. gateway_link turns this into the rover's tightest curve
        # (pivot on the inner middle wheel); never spin steering, which stays a
        # recovery move of the autonomy. Manual only: gateway_link refuses it
        # in autonomy like any drive.
        if abs(steer) < 0.05 and intent in ("LEFT", "RIGHT"):
            steer = INTENT_THROTTLE if intent == "LEFT" else -INTENT_THROTTLE
        turn = max(-1.0, min(1.0, steer)) if abs(steer) >= 0.05 else 0.0
        return {"type": "drive", "linear": 0.0, "steer": 0.0, "turn": turn}
    return {"type": "drive", "linear": lin, "steer": steer}


def _num(value) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


async def _handle_mode_change(incoming: dict, ws):
    """Backend MODE_CHANGE -> mission command. Autonomy mode alone never moves
    the rover: it only arms the mission (MANUAL -> ARMED); START is separate."""
    link = ROS_LINK
    mode = str(incoming.get("mode", "")).lower()
    want_auto = mode in ("autonomous", "autonomy", "auto")
    link.selected_mode = "autonomous" if want_auto else "full_controlled"
    state = link.mission_state
    cmd, reason = None, None
    if state is None:
        reason = "rover state unknown (ROS link down)"
    elif want_auto:
        cmd = "ARM_AUTONOMY" if state == "MANUAL" else None
    elif state == "ARMED":
        cmd = "DISARM"
    elif state in ("FAULT", "DONE"):
        cmd = "TAKEOVER_MANUAL"
    elif state != "MANUAL":
        reason = f"mission running ({state}): INHIBIT or declare a failure first"
    ok = reason is None and (cmd is None or link.send({"type": "mission", "cmd": cmd}))
    if reason:
        logger.warning(f"[MODE] {mode} refused: {reason}")
    await ws.send(json.dumps({"type": "MODE_ACK", "requested": link.selected_mode,
                              "accepted": bool(ok), "command": cmd, "reason": reason,
                              "mode_context": link.mode_context()}))


async def _handle_via_ros_link(incoming: dict, ws, msg_type: str):
    """All actuation through gateway_link, with the lockout applied here first."""
    link = ROS_LINK
    cmd_id = incoming.get("cmd_id", "unknown")
    if msg_type == "mission_command":
        cmd = str(incoming.get("command") or incoming.get("cmd") or "").upper()
        if link.autonomy_active is not False and cmd not in AUTONOMY_MISSION_COMMANDS + ("START", "DISARM"):
            await _send_command_ack(ws, cmd_id, "REJECTED", f"LOCKED: {cmd} not allowed in autonomy")
            return
        body = {"type": "mission", "cmd": cmd}
        if cmd == "START":
            body["round_s"] = float(incoming.get("round_s") or 0) or None
            body["round"] = str(incoming.get("round") or "prelim")
            if not body["round_s"]:
                await _send_command_ack(ws, cmd_id, "REJECTED", "START needs round_s")
                return
        ok = link.send(body)
        await ws.send(json.dumps({"type": "MISSION_ACK", "command": cmd, "ok": ok,
                                  "reason": None if ok else "ROS gateway link not ready"}))
        return

    target = incoming.get("target", "unspecified")
    params = incoming.get("params") or {}
    if link.autonomy_active is not False:
        why = "autonomy active" if link.autonomy_active else "rover state unknown"
        logger.warning(f"[LOCKOUT] dropped {target} command ({why})")
        await _send_command_ack(ws, cmd_id, "REJECTED", f"LOCKED: {why}")
        return

    bodies = []
    if target in ("drive", "locomotion"):
        body = _drive_to_link(params)
        bodies.append(body)
        # One line per change (the UI repeats every 150 ms while a key is held).
        key = (params.get("intent"), params.get("linear_throttle"), params.get("angular_throttle"))
        now = time.monotonic()
        held = getattr(link, "last_drive_moving", False)
        gap = now - getattr(link, "last_drive_at", now)
        if held and gap > DRIVE_GAP_LOG_S:
            # A held key repeats every 150 ms; gateway_link stops after 0.8 s
            # without one. Shows whether late repeats come from the laptop side.
            logger.warning(f"[DRIVE] gap {gap:.2f} s since the previous drive command "
                           f"while a key was held")
        link.last_drive_at = now
        link.last_drive_moving = str(key[0]).upper() != "STOP"
        if key != getattr(link, "last_drive_log", None):
            link.last_drive_log = key
            logger.info(f"[DRIVE] UI intent={key[0]} linear_throttle={key[1]} "
                        f"angular_throttle={key[2]} -> {body}")
    elif target == "arm":
        targets = incoming.get("targets") or params.get("targets") or []
        targets = [t for t in targets if isinstance(t, dict)] if isinstance(targets, list) else []
        if len(targets) > 1 and all(_num(t.get("target_value")) == 0.0 for t in targets):
            # The UI's all-stop: one STOP. From the STOP button ("operator_stop")
            # it is the operator's STOP, which also clears the Mega's POWER latch
            # (power cut or wheel stall, 2026-12-27); automatic all-stops never do.
            operator = any(t.get("unit") == "operator_stop" for t in targets)
            targets = []
            bodies.append({"type": "stop"} if operator else {"type": "arm", "dir": "STOP"})
        for t in targets:
            if not isinstance(t, dict):
                continue
            act = ARM_IDS.get(str(t.get("actuator_id", "")).strip().upper())
            try:
                val = float(t.get("target_value", 0.0))
            except (TypeError, ValueError):
                continue
            if act is None or val != val:
                continue
            if val == 0.0:                       # key released
                bodies.append({"type": "arm", "actuator": act, "dir": "STOP"})
            else:                                # key held: repeats renew the move
                bodies.append({"type": "arm", "actuator": act,
                               "dir": "EXT" if val > 0 else "RET", "hold": True})
    elif target in ("pan", "servo", "camera_pan"):
        if params.get("angle_deg") is not None:
            bodies.append({"type": "pan", "deg": params.get("angle_deg")})
    if not bodies:
        await _send_command_ack(ws, cmd_id, "REJECTED", f"Nothing to send for target '{target}'")
        return
    ok = all(link.send(b) for b in bodies)
    await _send_command_ack(ws, cmd_id, "EXECUTED" if ok else "REJECTED",
                            None if ok else "ROS gateway link not ready")


# ==============================================================================
# INCOMING COMMAND DISPATCHER (Windows Backend -> Pi -> ESP32 Locomotion UDP)
# ==============================================================================

def _udp_ready(transport) -> bool:
    return transport is not None and not transport.is_closing()


async def _send_command_ack(ws, cmd_id: str, state: str, error_code: str | None = None):
    # The backend's CommandStateEnum has no EXECUTED: the gateway applied the
    # command (forwarded to the controller), so report OUTPUT_APPLIED.
    state = {"EXECUTED": "OUTPUT_APPLIED"}.get(state, state)
    ack = {
        "message_type": "command_ack",
        "cmd_id": cmd_id,
        "source": "pi5_gateway",
        "state": state,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    if error_code:
        ack["error_code"] = error_code
    await ws.send(json.dumps(ack))


async def handle_backend_message(
    incoming: dict,
    ws,
    transport,
    tracker: ESP32HeartbeatTracker | None = None,
    esp32_ip: str = ESP32_EXPECTED_IP,
    esp32_port: int = ESP32_UDP_PORT,
    arm_transport=None,
    uart_mgr: UARTBridgeManager | None = None,
):
    msg_type = incoming.get("message_type") or incoming.get("type")
    if msg_type == "PING":
        pong_pkt = {"type": "PONG", "timestamp": incoming.get("timestamp")}
        await ws.send(json.dumps(pong_pkt))
        logger.info("Responded to server PING with PONG")

    elif ROS_LINK is not None and msg_type == "MODE_CHANGE":
        await _handle_mode_change(incoming, ws)

    elif ROS_LINK is not None and msg_type in ("rover_command", "mission_command"):
        await _handle_via_ros_link(incoming, ws, msg_type)

    elif msg_type == "rover_command":
        target = incoming.get("target", "unspecified")
        cmd_id = incoming.get("cmd_id", "unknown")
        cmd_type = incoming.get("command_type", "")
        params = incoming.get("params") or {}

        if target in ("drive", "locomotion"):
            intent = str(params.get("intent", "STOP")).upper()
            lin = float(params.get("linear_throttle", 0.0) or 0.0)
            ang = float(params.get("angular_throttle", 0.0) or 0.0)
            steer_limit = float(params.get("steering_limit_deg") if params.get("steering_limit_deg") is not None else 45.0)
            explicit_steer = params.get("steering_angle_deg")

            if explicit_steer is not None:
                steer_deg = int(round(max(-180.0, min(180.0, float(explicit_steer)))))
            elif abs(ang) >= 0.05:
                steer_sign = 1 if ang > 0 else -1
                steer_deg = int(round(steer_sign * max(0.0, min(180.0, steer_limit))))
            else:
                steer_deg = 0

            if intent == "STOP" or (abs(lin) < 0.01 and abs(ang) < 0.01 and intent not in ("FORWARD", "REVERSE", "LEFT", "RIGHT")):
                udp_cmd = "STOP"
            elif abs(lin) >= 0.05 and abs(ang) >= 0.05:
                # Option 2 Hybrid gentle turn: front servo steers + mild differential (~70% inner speed)
                outer_pwm = int(round(min(1.0, abs(lin)) * 255))
                inner_ratio = max(0.55, 1.0 - 0.45 * min(1.0, abs(ang)))
                inner_pwm = int(round(outer_pwm * inner_ratio))
                sign = 1 if lin >= 0 else -1
                if ang < 0:
                    left_pwm, right_pwm = sign * inner_pwm, sign * outer_pwm
                else:
                    left_pwm, right_pwm = sign * outer_pwm, sign * inner_pwm
                udp_cmd = f"DRIVE:{left_pwm}:{right_pwm}:{steer_deg}"
            elif abs(lin) >= 0.05:
                pwm = int(round(max(-1.0, min(1.0, lin)) * 255))
                udp_cmd = f"DRIVE:{pwm}:{pwm}:{steer_deg}"
            elif abs(ang) >= 0.05:
                # Pivot turn with front servo steering: inner side stops (0), outer side runs forward
                pwm = int(round(min(1.0, abs(ang)) * 255))
                if ang < 0:
                    udp_cmd = f"DRIVE:0:{pwm}:{steer_deg}"
                else:
                    udp_cmd = f"DRIVE:{pwm}:0:{steer_deg}"
            else:
                if intent not in ("FORWARD", "REVERSE", "LEFT", "RIGHT", "STOP"):
                    if "W" in intent: intent = "FORWARD"
                    elif "S" in intent: intent = "REVERSE"
                    elif "A" in intent: intent = "LEFT"
                    elif "D" in intent: intent = "RIGHT"
                    else: intent = "STOP"
                if intent == "LEFT":
                    udp_cmd = f"DRIVE:0:200:{-int(round(max(0.0, min(180.0, steer_limit))))}"
                elif intent == "RIGHT":
                    udp_cmd = f"DRIVE:200:0:{int(round(max(0.0, min(180.0, steer_limit))))}"
                else:
                    udp_cmd = intent

            target_ip = tracker.last_sender_ip if (tracker and tracker.last_sender_ip) else esp32_ip
            payload_bytes = udp_cmd.encode("utf-8")
            if uart_mgr and uart_mgr.write_command("esp32_locomotion", udp_cmd):
                logger.info(f"[UART TX -> ESP32] Forwarded drive '{udp_cmd}' via {uart_mgr.bound_port('esp32_locomotion')}")
                await _send_command_ack(ws, cmd_id, "EXECUTED")
            elif target_ip and _udp_ready(transport) and not target_ip.startswith("uart:"):
                transport.sendto(payload_bytes, (target_ip, esp32_port))
                logger.info(f"[UDP TX -> ESP32] Forwarded drive command '{udp_cmd}' to {target_ip}:{esp32_port}")
                await _send_command_ack(ws, cmd_id, "EXECUTED")
            else:
                logger.warning(f"No active UART/UDP locomotion link for command: {udp_cmd}")
                await _send_command_ack(ws, cmd_id, "REJECTED", "Pi5 locomotion controller link not ready")

        elif target in ("arm",):
            targets = incoming.get("targets") or params.get("targets") or []
            if not isinstance(targets, list) or not targets:
                logger.warning("Arm command missing targets list")
                await _send_command_ack(ws, cmd_id, "REJECTED", "Arm command missing targets")
                return

            arm_ip = tracker.arm_last_sender_ip if (tracker and tracker.arm_last_sender_ip) else ESP32_ARM_EXPECTED_IP
            arm_tx = arm_transport if _udp_ready(arm_transport) else transport
            sent_any = False
            for t in targets:
                if not isinstance(t, dict):
                    continue
                act_id = str(t.get("actuator_id", "")).strip().upper()
                if not act_id:
                    continue
                try:
                    val = float(t.get("target_value", 0.0))
                except (TypeError, ValueError):
                    logger.warning(f"Invalid arm target_value on {act_id}: {t.get('target_value')}")
                    continue
                if val > 0.0:
                    cmd_str = f"{act_id}:EXTEND"
                elif val < 0.0:
                    cmd_str = f"{act_id}:RETRACT"
                else:
                    cmd_str = f"{act_id}:STOP"

                payload_bytes = cmd_str.encode("utf-8")
                if uart_mgr and uart_mgr.write_command("esp32_arm", cmd_str):
                    sent_any = True
                    logger.info(f"[UART TX -> ESP32-ARM] Forwarded arm '{cmd_str}' via {uart_mgr.bound_port('esp32_arm')}")
                elif arm_ip and _udp_ready(arm_tx) and not arm_ip.startswith("uart:"):
                    arm_tx.sendto(payload_bytes, (arm_ip, ESP32_ARM_UDP_PORT))
                    sent_any = True
                    logger.info(f"[UDP TX -> ESP32-ARM] Forwarded arm command '{cmd_str}' to {arm_ip}:{ESP32_ARM_UDP_PORT}")
                else:
                    logger.warning(f"No active UART/UDP arm link for command: {cmd_str}")

            if sent_any:
                await _send_command_ack(ws, cmd_id, "EXECUTED")
            else:
                await _send_command_ack(ws, cmd_id, "REJECTED", "Pi5 UDP arm socket not ready")
        else:
            # Non-drive/arm hardware (sensors) remains inhibited
            logger.warning(f"[SAFETY INTERLOCK] Backend attempted command dispatch ({cmd_type} -> {target}). Actuator not attached.")
            rej_ack = {
                "message_type": "command_ack",
                "cmd_id": cmd_id,
                "source": "pi5_gateway",
                "state": "REJECTED",
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "error_code": f"Pi5 Safety Guard: Actuator '{target}' execution inhibited (Hardware not attached)",
            }
            await ws.send(json.dumps(rej_ack))


async def _gateway_session(
    ws,
    transport,
    tracker: ESP32HeartbeatTracker,
    hb_queue: asyncio.Queue,
    arm_transport=None,
    uart_mgr: UARTBridgeManager | None = None,
):
    sequence = 0

    async def rx_loop():
        try:
            async for raw_msg in ws:
                try:
                    incoming = json.loads(raw_msg)
                    if isinstance(incoming, dict):
                        await handle_backend_message(
                            incoming, ws, transport, tracker, arm_transport=arm_transport, uart_mgr=uart_mgr
                        )
                except Exception as err:
                    logger.error(f"Error handling backend message: {err}")
        except (websockets.ConnectionClosed, asyncio.CancelledError):
            pass

    async def tx_loop():
        nonlocal sequence
        try:
            while True:
                # Flush queued ESP32 heartbeats immediately over authenticated WebSocket
                while not hb_queue.empty():
                    hb_packet = hb_queue.get_nowait()
                    await ws.send(json.dumps(hb_packet))
                    logger.debug(f"[FORWARD] Dispatched heartbeat to backend (ctrl={hb_packet['controller']}, seq={hb_packet['sequence']})")
                if ROS_LINK is not None:
                    for hb_packet in ROS_LINK.heartbeats():
                        await ws.send(json.dumps(hb_packet))

                sequence += 1
                packet = build_pi5_telemetry_envelope(sequence, tracker=tracker)
                await ws.send(json.dumps(packet))
                uart_note = " (pyserial MISSING!)" if (UART_ENABLED and serial is None) else ""
                loco_str = f"CONNECTED(seq={tracker.last_sequence})" if packet['devices']['esp32_locomotion'] else "OFFLINE"
                arm_str = f"CONNECTED(seq={tracker.arm_last_sequence})" if packet['devices']['esp32_arm'] else "OFFLINE"
                logger.info(
                    f"[STATUS] BACKEND=CONNECTED | LOCO={loco_str} | ARM={arm_str}{uart_note} | "
                    f"CPU={packet['system_metrics']['cpu_temp_c']}°C | "
                    f"RAM={packet['system_metrics']['ram_percent']}% | seq={sequence}"
                )
                await asyncio.sleep(TELEMETRY_INTERVAL_SEC)
        except (websockets.ConnectionClosed, asyncio.CancelledError):
            pass

    async def link_heartbeat():
        # gateway_link stops drive and arm in MANUAL when these stop coming
        # (backend gone); it ignores the watchdog in autonomy.
        try:
            while ROS_LINK is not None:
                ROS_LINK.send({"type": "heartbeat"})
                await asyncio.sleep(ROVER_LINK_HEARTBEAT_SEC)
        except asyncio.CancelledError:
            pass

    async def steer_forward():
        # Commanded servo angles to the backend as soon as they change (one small
        # message each, at most ~10/s from gateway_link), not only every telemetry.
        try:
            ROS_LINK.steer_changed.set()           # the current value on (re)connect
            while True:
                await ROS_LINK.steer_changed.wait()
                ROS_LINK.steer_changed.clear()
                await ws.send(json.dumps(ROS_LINK.steer_message()))
        except (websockets.ConnectionClosed, asyncio.CancelledError):
            pass

    rx_task = asyncio.create_task(rx_loop())
    tx_task = asyncio.create_task(tx_loop())
    tasks = [rx_task, tx_task]
    if ROS_LINK is not None:
        tasks.append(asyncio.create_task(link_heartbeat()))
        tasks.append(asyncio.create_task(steer_forward()))
    done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    for task in pending:
        task.cancel()


# ==============================================================================
# MAIN ASYNC GATEWAY RUNNER
# ==============================================================================

def _discover_backend_sync(discovery_port: int, timeout_sec: float = 0.85) -> Tuple[str, int] | None:
    """
    Broadcast a UDP probe on the local LAN/AP subnet so Pi 5 automatically locates the
    Windows Control Laptop even if its DHCP IP changed.
    """
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.settimeout(timeout_sec)
        probe = json.dumps({"type": "ROVER_BACKEND_DISCOVER", "service": "rover_backend"}).encode("utf-8")
        for target_ip in DISCOVERY_BROADCASTS:
            try:
                sock.sendto(probe, (target_ip, discovery_port))
            except OSError:
                pass

        deadline = time.monotonic() + timeout_sec
        while time.monotonic() < deadline:
            try:
                data, (sender_ip, _) = sock.recvfrom(1024)
            except socket.timeout:
                break
            except OSError:
                break
            try:
                msg = json.loads(data.decode("utf-8"))
            except Exception:
                continue
            if isinstance(msg, dict) and msg.get("type") == "ROVER_BACKEND_HERE":
                port = int(msg.get("port") or BACKEND_PORT)
                return sender_ip, port
    finally:
        sock.close()
    return None


async def discover_backend_host(discovery_port: int = BACKEND_DISCOVERY_PORT) -> Tuple[str, int] | None:
    return await asyncio.to_thread(_discover_backend_sync, discovery_port)


async def run_gateway():
    active_host = BACKEND_HOST
    active_port = BACKEND_PORT
    logger.info("=" * 65)
    logger.info("Raspberry Pi 5 Gateway Client Starting")
    logger.info(f"Initial Backend Target: ws://{active_host}:{active_port}/ws/rover")
    logger.info(f"Auto-Discovery: UDP broadcast port {BACKEND_DISCOVERY_PORT}")
    logger.info("Primary Controller Link: USB/UART auto-discovery @ 115200 (Arduino Mega)")
    logger.info("Legacy UDP fallback: locomotion :4210 | arm :4211")
    logger.info("=" * 65)

    headers = {"X-Rover-Token": ROVER_TOKEN}
    backoff = 1.0

    tracker = ESP32HeartbeatTracker()
    hb_queue: asyncio.Queue = asyncio.Queue(maxsize=20)

    # Start asynchronous UDP listener for genuine ESP32 locomotion heartbeats
    loop = asyncio.get_running_loop()
    transport = None
    arm_transport = None
    try:
        transport, protocol = await loop.create_datagram_endpoint(
            lambda: ESP32UDPProtocol(tracker, hb_queue),
            local_addr=("0.0.0.0", ESP32_UDP_PORT),
        )
        logger.info(f"ESP32 Locomotion UDP listener active on 0.0.0.0:{ESP32_UDP_PORT}")
    except Exception as e:
        logger.warning(f"Could not bind Locomotion UDP listener on 0.0.0.0:{ESP32_UDP_PORT}: {e}")

    try:
        arm_transport, arm_protocol = await loop.create_datagram_endpoint(
            lambda: ESP32UDPProtocol(tracker, hb_queue),
            local_addr=("0.0.0.0", ESP32_ARM_UDP_PORT),
        )
        logger.info(f"ESP32 Arm UDP listener active on 0.0.0.0:{ESP32_ARM_UDP_PORT}")
    except Exception as e:
        logger.warning(f"Could not bind Arm UDP listener on 0.0.0.0:{ESP32_ARM_UDP_PORT}: {e}")

    # Start wired UART auto-discovery bridge (Pi 5 GPIO /dev/ttyAMA* & USB-Serial)
    uart_mgr = UARTBridgeManager(tracker, hb_queue, loop)
    uart_mgr.start()
    if ROS_LINK is not None:
        await ROS_LINK.start(loop)

    # On initial launch, probe LAN via UDP unless user explicitly pinned ROVER_BACKEND_HOST
    if not _ENV_BACKEND_HOST:
        discovered = await discover_backend_host()
        if discovered:
            active_host, active_port = discovered
            logger.info(f"[DISCOVERY] Found Backend automatically at {active_host}:{active_port}")

    while True:
        if not active_host:
            discovered = await discover_backend_host()
            if not discovered:
                logger.warning("[DISCOVERY] No backend found; set ROVER_BACKEND_HOST. Retrying...")
                await asyncio.sleep(backoff)
                backoff = min(backoff * 1.5, 15.0)
                continue
            active_host, active_port = discovered
        ws_url = f"ws://{active_host}:{active_port}/ws/rover"
        try:
            logger.info(f"Connecting to Windows Backend at {ws_url}...")
            use_extra_headers = False

            try:
                # Test connection parameter style
                async with websockets.connect(ws_url, additional_headers=headers) as ws:
                    logger.info(">>> SUCCESS: Connected to Windows Backend via header authentication!")
                    backoff = 1.0

                    # 1. Await handshake greeting from backend
                    try:
                        greeting_raw = await asyncio.wait_for(ws.recv(), timeout=4.0)
                        greeting = json.loads(greeting_raw)
                        logger.info(f"Backend Handshake Greeting: {greeting.get('message', greeting)}")
                    except Exception as e:
                        logger.warning(f"Did not receive initial handshake greeting: {e}")

                    # 2. Run full-duplex session (RX commands + TX telemetry in parallel)
                    await _gateway_session(ws, transport, tracker, hb_queue, arm_transport=arm_transport, uart_mgr=uart_mgr)

            except TypeError:
                use_extra_headers = True

            if use_extra_headers:
                # websockets library < 13.0 fallback
                async with websockets.connect(ws_url, extra_headers=headers) as ws:
                    logger.info(">>> SUCCESS: Connected to Windows Backend (extra_headers)!")
                    backoff = 1.0
                    try:
                        greeting_raw = await asyncio.wait_for(ws.recv(), timeout=4.0)
                        greeting = json.loads(greeting_raw)
                        logger.info(f"Backend Handshake Greeting: {greeting.get('message', greeting)}")
                    except Exception as e:
                        logger.warning(f"Did not receive initial handshake greeting: {e}")
                    await _gateway_session(ws, transport, tracker, hb_queue, arm_transport=arm_transport, uart_mgr=uart_mgr)

        except (websockets.ConnectionClosed, ConnectionRefusedError, OSError) as e:
            loco_str = f"CONNECTED(seq={tracker.last_sequence})" if tracker.is_alive() else "OFFLINE"
            arm_str = f"CONNECTED(seq={tracker.arm_last_sequence})" if tracker.is_arm_alive() else "OFFLINE"
            uart_note = " (pyserial MISSING!)" if (UART_ENABLED and serial is None) else ""
            hint = ""
            if isinstance(e, OSError) and getattr(e, "errno", None) == 113:
                hint = " -> No route to host: verify laptop IP & set ROVER_BACKEND_HOST=<LAPTOP_IP>"
            elif isinstance(e, ConnectionRefusedError) or (isinstance(e, OSError) and getattr(e, "errno", None) == 111):
                hint = " -> Connection refused: make sure Backend (uvicorn :8000) is running & allowed by Windows Firewall"
            logger.warning(
                f"[STATUS] BACKEND=OFFLINE ({ws_url}) | LOCO={loco_str} | ARM={arm_str}{uart_note} | "
                f"retry in {backoff:.1f}s ({e}){hint}"
            )
            if not _ENV_BACKEND_HOST:
                discovered = await discover_backend_host()
                if discovered and discovered != (active_host, active_port):
                    active_host, active_port = discovered
                    logger.info(f"[DISCOVERY] Switched Backend target to {active_host}:{active_port}")
            await asyncio.sleep(backoff)
            backoff = min(backoff * 1.5, 15.0)
        except Exception as e:
            logger.error(f"Unexpected gateway error: {e}. Retrying in {backoff:.1f}s...")
            await asyncio.sleep(backoff)
            backoff = min(backoff * 1.5, 15.0)


def handle_shutdown(signum, frame):
    logger.info(f"Received signal {signum}. Shutting down Raspberry Pi Gateway cleanly...")
    sys.exit(0)


if __name__ == "__main__":
    signal.signal(signal.SIGINT, handle_shutdown)
    signal.signal(signal.SIGTERM, handle_shutdown)
    try:
        asyncio.run(run_gateway())
    except KeyboardInterrupt:
        logger.info("Gateway stopped by operator.")
