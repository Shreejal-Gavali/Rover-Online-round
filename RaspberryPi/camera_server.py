#!/usr/bin/env python3
"""
Raspberry Pi 5 USB Camera MJPEG Streamer (Future-Ready Multi-Camera)
OS: Ubuntu 24.04 LTS | Python: 3.12+ | Hardware: USB UVC Webcam(s) (e.g. Zebronics)

Runs independently from gateway_client.py on port 8081 so video bandwidth/USB
hotplug events never stall rover telemetry or UDP 4210/4211 safety commands.

Endpoints:
  GET /stream?cam=0      -> Live MJPEG stream (multipart/x-mixed-replace)
  GET /snapshot?cam=0    -> Single JPEG frame
  GET /cameras           -> JSON list of available / detected cameras
  GET /cameras/rescan    -> Re-scan USB video devices and return camera list
  GET /health            -> JSON health summary

Install dependency on Pi 5:
  pip install opencv-python-headless
  (or sudo apt install python3-opencv)
"""

from __future__ import annotations

import errno
import json
import logging
import os
import signal
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

try:
    import cv2
except ImportError:
    print("CRITICAL: OpenCV ('cv2') is required for camera streaming.")
    print("Install in your Pi venv: pip install opencv-python-headless")
    print("Or via apt:             sudo apt update && sudo apt install -y python3-opencv")
    sys.exit(1)

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from link_budget import LinkBudget  # noqa: E402  (next to this file)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] (Pi5-Camera) %(message)s",
)
logger = logging.getLogger("pi5_camera")

CAMERA_HOST = os.getenv("CAMERA_HOST", "0.0.0.0")
CAMERA_PORT = int(os.getenv("CAMERA_PORT", "8081"))
CAMERA_WIDTH = int(os.getenv("CAMERA_WIDTH", "640"))
CAMERA_HEIGHT = int(os.getenv("CAMERA_HEIGHT", "480"))
# Retuned defaults to satisfy CAC 2027 Rule 16 (<= 4,000 Kbps average link utilization)
CAMERA_FPS = max(5, min(30, int(os.getenv("CAMERA_FPS", "15"))))
CAMERA_QUALITY = max(25, min(95, int(os.getenv("CAMERA_QUALITY", "45"))))
CAMERA_MAX_AVG_KBPS = float(os.getenv("CAMERA_MAX_AVG_KBPS", "3400"))
# Total for ALL cameras and viewers together (two webcams since 2026-12-26):
# the rest of the 4,000 Kbps is telemetry and commands.
CAMERA_LINK_KBPS = float(os.getenv("CAMERA_LINK_KBPS", "3400"))
IDLE_STOP_SECONDS = float(os.getenv("CAMERA_IDLE_STOP_SECONDS", "20.0"))

SHUTDOWN_EVENT = threading.Event()
LINK_BUDGET = LinkBudget(CAMERA_LINK_KBPS)

# One webcam, two users: in autonomy the rover's ArUco localizer needs it.
# gateway_client.py creates this file while the rover reports autonomy_active
# and removes it in manual; while it exists this server holds no camera.
CAMERA_LOCK_FILE = os.getenv("ROVER_CAMERA_LOCK") or os.path.join(
    os.getenv("XDG_RUNTIME_DIR") or "/tmp", "rover_camera_lock")
LOCKED_MESSAGE = "camera in use by autonomy (ArUco localizer)"


def camera_locked() -> bool:
    return os.path.exists(CAMERA_LOCK_FILE)


def _create_capture(device_index: int) -> cv2.VideoCapture:
    if sys.platform.startswith("linux"):
        return cv2.VideoCapture(device_index, cv2.CAP_V4L2)
    return cv2.VideoCapture(device_index)


def parse_camera_indices() -> List[int]:
    """Read explicit CAMERA_INDICES env var or auto-detect connected USB cameras."""
    env_val = os.getenv("CAMERA_INDICES", "").strip()
    if env_val:
        indices: List[int] = []
        for token in env_val.split(","):
            token = token.strip()
            if token.isdigit():
                indices.append(int(token))
        if indices:
            return indices

    # Auto-scan Linux V4L2 video nodes (0..7), skipping nonexistent devices to avoid noisy OpenCV warnings
    detected: List[int] = []
    for idx in range(8):
        if sys.platform.startswith("linux") and not os.path.exists(f"/dev/video{idx}"):
            continue
        cap = _create_capture(idx)
        if cap is not None and cap.isOpened():
            ok, _ = cap.read()
            if ok:
                detected.append(idx)
            cap.release()
    return detected if detected else [0]


class CameraWorker:
    """Thread-safe shared capture loop for a single camera index."""

    def __init__(self, cam_id: int, device_index: int) -> None:
        self.cam_id = cam_id
        self.device_index = device_index
        self._lock = threading.Lock()
        self._cond = threading.Condition(self._lock)
        self._latest_jpeg: Optional[bytes] = None
        self._frame_seq = 0
        self._last_viewer_ts = 0.0
        self._running = False
        self._thread: Optional[threading.Thread] = None
        self._online = False
        self._last_error: Optional[str] = None
        self._active_profile: Optional[str] = None
        self._bitrate_kbps: float = 0.0
        self._quality: int = CAMERA_QUALITY

    def mark_viewer_active(self) -> None:
        if SHUTDOWN_EVENT.is_set() or camera_locked():
            return
        with self._lock:
            self._last_viewer_ts = time.monotonic()
            if not self._running:
                self._running = True
                self._thread = threading.Thread(target=self._capture_loop, daemon=True)
                self._thread.start()

    def get_frame(self, timeout: float = 2.0, last_seq: int = -1) -> Tuple[Optional[bytes], int]:
        if SHUTDOWN_EVENT.is_set():
            return None, self._frame_seq
        self.mark_viewer_active()
        deadline = time.monotonic() + timeout
        with self._lock:
            while (
                not SHUTDOWN_EVENT.is_set()
                and (self._latest_jpeg is None or self._frame_seq == last_seq)
                and time.monotonic() < deadline
            ):
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                self._cond.wait(timeout=min(remaining, 0.5))
            if SHUTDOWN_EVENT.is_set():
                return None, self._frame_seq
            return self._latest_jpeg, self._frame_seq

    def status_dict(self) -> dict:
        with self._lock:
            return {
                "id": self.cam_id,
                "name": f"Camera {self.cam_id}",
                "device_index": self.device_index,
                "device": f"/dev/video{self.device_index}" if sys.platform.startswith("linux") else f"USB#{self.device_index}",
                "active": self._running and self._online,
                "profile": self._active_profile,
                "width": CAMERA_WIDTH,
                "height": CAMERA_HEIGHT,
                "fps": CAMERA_FPS,
                "quality": self._quality,
                "bitrate_kbps": self._bitrate_kbps,
                "stream_url": f"/stream?cam={self.cam_id}",
                "snapshot_url": f"/snapshot?cam={self.cam_id}",
                "error": self._last_error,
            }

    def stop(self) -> None:
        with self._lock:
            self._running = False
            self._cond.notify_all()

    def _open_working_capture(self) -> Tuple[Optional[cv2.VideoCapture], Optional[Any], Optional[str]]:
        """Open camera trying default V4L2 first (fast, avoids 10s MJPG hangs on UVC cams), falling back to MJPG."""
        profiles = [
            ("default+size", False, True, False),
            ("default-native", False, False, False),
            ("MJPG+size+fps", True, True, True),
            ("MJPG+size", True, True, False),
        ]

        for label, use_mjpg, set_size, set_fps in profiles:
            if SHUTDOWN_EVENT.is_set():
                return None, None, None
            cap = _create_capture(self.device_index)
            if not cap.isOpened():
                cap.release()
                continue

            if use_mjpg:
                cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
            if set_size:
                cap.set(cv2.CAP_PROP_FRAME_WIDTH, CAMERA_WIDTH)
                cap.set(cv2.CAP_PROP_FRAME_HEIGHT, CAMERA_HEIGHT)
            if set_fps:
                cap.set(cv2.CAP_PROP_FPS, CAMERA_FPS)
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)

            ok, frame = cap.read()
            if ok and frame is not None:
                logger.info(
                    "Camera cam=%d (device=%d) opened with profile '%s' (%dx%d)",
                    self.cam_id,
                    self.device_index,
                    label,
                    frame.shape[1],
                    frame.shape[0],
                )
                return cap, frame, label

            logger.warning(
                "Camera cam=%d (device=%d) profile '%s' failed first frame read; trying fallback",
                self.cam_id,
                self.device_index,
                label,
            )
            cap.release()

        return None, None, None

    def _capture_loop(self) -> None:
        logger.info("Starting capture worker cam=%d (device=%d)", self.cam_id, self.device_index)
        cap: Optional[cv2.VideoCapture] = None
        frame_interval = 1.0 / CAMERA_FPS
        active_quality = CAMERA_QUALITY
        window_start = time.monotonic()
        window_bytes = 0
        self._bitrate_kbps = 0.0
        self._quality = active_quality
        first_frame: Optional[Any] = None
        last_logged_error: Optional[str] = None

        try:
            while not SHUTDOWN_EVENT.is_set():
                if camera_locked():
                    with self._lock:
                        self._running = False
                        self._online = False
                        self._latest_jpeg = None
                        self._last_error = LOCKED_MESSAGE
                    logger.info("cam=%d: releasing the webcam, %s", self.cam_id, LOCKED_MESSAGE)
                    break
                with self._lock:
                    if not self._running:
                        break
                    if time.monotonic() - self._last_viewer_ts > IDLE_STOP_SECONDS:
                        self._running = False
                        self._online = False
                        self._latest_jpeg = None
                        logger.info("Pausing idle camera cam=%d (no viewers for %.0fs)", self.cam_id, IDLE_STOP_SECONDS)
                        break

                if cap is None or not cap.isOpened():
                    if cap is not None:
                        cap.release()
                    cap, first_frame, profile_name = self._open_working_capture()
                    if cap is None:
                        err = f"Unable to open or read from camera device {self.device_index}"
                        with self._lock:
                            self._online = False
                            self._last_error = err
                            self._active_profile = None
                        if err != last_logged_error:
                            logger.error("cam=%d: %s", self.cam_id, err)
                            last_logged_error = err
                        time.sleep(2.0)
                        continue
                    with self._lock:
                        self._active_profile = profile_name
                        self._last_viewer_ts = time.monotonic()

                loop_start = time.monotonic()
                if first_frame is not None:
                    ok, frame = True, first_frame
                    first_frame = None
                else:
                    ok, frame = cap.read()

                if not ok or frame is None:
                    err = "Frame read failed; retrying USB device"
                    with self._lock:
                        self._online = False
                        self._last_error = err
                    if err != last_logged_error:
                        logger.warning("cam=%d: %s", self.cam_id, err)
                        last_logged_error = err
                    cap.release()
                    cap = None
                    time.sleep(1.0)
                    continue

                encode_params = [int(cv2.IMWRITE_JPEG_QUALITY), active_quality]
                ok_jpg, buf = cv2.imencode(".jpg", frame, encode_params)
                if ok_jpg:
                    jpg_bytes = buf.tobytes()
                    last_logged_error = None
                    window_bytes += len(jpg_bytes)
                    now_ts = time.monotonic()
                    window_elapsed = now_ts - window_start
                    if window_elapsed >= 2.0:
                        kbps = round((window_bytes * 8.0) / (window_elapsed * 1000.0), 1)
                        self._bitrate_kbps = kbps
                        if kbps > CAMERA_MAX_AVG_KBPS and active_quality > 25:
                            active_quality = max(25, active_quality - 5)
                            logger.warning(
                                "cam=%d bitrate %.1f Kbps > %.0f Kbps cap -> stepped JPEG quality to %d",
                                self.cam_id, kbps, CAMERA_MAX_AVG_KBPS, active_quality,
                            )
                        elif kbps < CAMERA_MAX_AVG_KBPS * 0.72 and active_quality < CAMERA_QUALITY:
                            active_quality = min(CAMERA_QUALITY, active_quality + 2)
                        self._quality = active_quality
                        window_start = now_ts
                        window_bytes = 0

                    with self._lock:
                        self._latest_jpeg = jpg_bytes
                        self._frame_seq += 1
                        self._online = True
                        self._last_error = None
                        self._cond.notify_all()

                elapsed = time.monotonic() - loop_start
                sleep_time = frame_interval - elapsed
                if sleep_time > 0:
                    time.sleep(sleep_time)
        finally:
            if cap is not None:
                cap.release()
            with self._lock:
                self._online = False
                self._running = False
                self._latest_jpeg = None
                self._cond.notify_all()


class CameraRegistry:
    """Manages one or more CameraWorkers dynamically."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.workers: Dict[int, CameraWorker] = {}
        self.refresh_devices()

    def refresh_devices(self) -> List[dict]:
        indices = parse_camera_indices()
        with self._lock:
            for cam_id, dev_idx in enumerate(indices):
                existing = self.workers.get(cam_id)
                if existing is None:
                    self.workers[cam_id] = CameraWorker(cam_id=cam_id, device_index=dev_idx)
                elif existing.device_index != dev_idx:
                    existing.stop()
                    self.workers[cam_id] = CameraWorker(cam_id=cam_id, device_index=dev_idx)

            stale_ids = [cid for cid in self.workers if cid >= len(indices)]
            for cid in stale_ids:
                self.workers.pop(cid).stop()

            return [self.workers[cid].status_dict() for cid in sorted(self.workers.keys())]

    def get_worker(self, cam_id: int) -> Optional[CameraWorker]:
        with self._lock:
            return self.workers.get(cam_id)

    def list_cameras(self) -> List[dict]:
        with self._lock:
            return [self.workers[cid].status_dict() for cid in sorted(self.workers.keys())]

    def stop_all(self) -> None:
        with self._lock:
            for w in self.workers.values():
                w.stop()


REGISTRY = CameraRegistry()


class CameraHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class CameraRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return  # Keep console logs uncluttered

    def _send_cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._send_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _parse_cam_id(self, query: dict, path: str) -> int:
        if "cam" in query and query["cam"]:
            try:
                return max(0, int(query["cam"][0]))
            except ValueError:
                return 0
        parts = [p for p in path.split("/") if p]
        if len(parts) >= 2 and parts[1].isdigit():
            return int(parts[1])
        return 0

    def _send_json(self, code: int, payload: object) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _write_mjpeg_frame(self, frame: bytes) -> None:
        header = (
            b"--frame\r\n"
            b"Content-Type: image/jpeg\r\n"
            + f"Content-Length: {len(frame)}\r\n\r\n".encode("ascii")
        )
        self.wfile.write(header + frame + b"\r\n")
        self.wfile.flush()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query)
        path = parsed.path

        if path == "/health":
            cams = REGISTRY.list_cameras()
            total_kbps = round(sum(float(c.get("bitrate_kbps", 0.0) or 0.0) for c in cams), 1)
            self._send_json(
                200,
                {
                    "status": "LOCKED_AUTONOMY" if camera_locked() else "OK",
                    "autonomy_lock": camera_locked(),
                    "port": CAMERA_PORT,
                    "width": CAMERA_WIDTH,
                    "height": CAMERA_HEIGHT,
                    "fps": CAMERA_FPS,
                    "quality": CAMERA_QUALITY,
                    "max_avg_kbps": CAMERA_MAX_AVG_KBPS,
                    "bitrate_kbps": total_kbps,
                    "cameras": cams,
                },
            )
            return

        if path == "/cameras":
            self._send_json(200, {"cameras": REGISTRY.list_cameras()})
            return

        if path == "/cameras/rescan":
            self._send_json(200, {"cameras": REGISTRY.refresh_devices()})
            return

        if (path.startswith("/snapshot") or path.startswith("/stream")) and camera_locked():
            self._send_json(503, {"error": LOCKED_MESSAGE, "autonomy_lock": True})
            return

        if path.startswith("/snapshot"):
            cam_id = self._parse_cam_id(query, path)
            worker = REGISTRY.get_worker(cam_id)
            if worker is None:
                self._send_json(404, {"error": f"Camera {cam_id} not found"})
                return
            frame, _ = worker.get_frame(timeout=5.0)
            if frame is None:
                self._send_json(503, {"error": f"Camera {cam_id} offline or warming up", "details": worker.status_dict()})
                return
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(frame)))
            self.end_headers()
            LINK_BUDGET.spend(len(frame))
            self.wfile.write(frame)
            return

        if path.startswith("/stream"):
            cam_id = self._parse_cam_id(query, path)
            worker = REGISTRY.get_worker(cam_id)
            if worker is None:
                self._send_json(404, {"error": f"Camera {cam_id} not found"})
                return

            first_frame, last_seq = worker.get_frame(timeout=5.0)
            if first_frame is None:
                self._send_json(503, {"error": f"Camera {cam_id} failed to produce initial frame", "details": worker.status_dict()})
                return

            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
            self.send_header("Pragma", "no-cache")
            self.send_header("Connection", "close")
            self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
            self.end_headers()

            try:
                LINK_BUDGET.spend(len(first_frame))
                self._write_mjpeg_frame(first_frame)
                while not SHUTDOWN_EVENT.is_set() and not camera_locked():
                    frame, seq = worker.get_frame(timeout=3.0, last_seq=last_seq)
                    if frame is None or seq == last_seq:
                        continue
                    last_seq = seq
                    if not LINK_BUDGET.take(len(frame)):
                        continue        # over the shared link budget: skip this frame
                    self._write_mjpeg_frame(frame)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass
            return

        self._send_json(404, {"error": "Unknown route. Use /stream, /snapshot, /cameras, or /health."})


def main() -> None:
    try:
        server = CameraHTTPServer((CAMERA_HOST, CAMERA_PORT), CameraRequestHandler)
    except OSError as exc:
        if exc.errno == errno.EADDRINUSE:
            logger.error(
                "Port %d is already in use (another camera_server.py is running). "
                "Stop it first with: sudo fuser -k %d/tcp  (or inspect via: sudo ss -tlnp | grep %d)",
                CAMERA_PORT,
                CAMERA_PORT,
                CAMERA_PORT,
            )
            sys.exit(errno.EADDRINUSE)
        raise
    logger.info(
        "Raspberry Pi 5 Camera Server listening on http://%s:%d (cams=%s, %dx%d @ %dfps)",
        CAMERA_HOST,
        CAMERA_PORT,
        [c["device"] for c in REGISTRY.list_cameras()],
        CAMERA_WIDTH,
        CAMERA_HEIGHT,
        CAMERA_FPS,
    )

    def shutdown_handler(_signum: int, _frame: object) -> None:
        logger.info("Shutting down Pi 5 Camera Server...")
        SHUTDOWN_EVENT.set()
        REGISTRY.stop_all()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGINT, shutdown_handler)
    signal.signal(signal.SIGTERM, shutdown_handler)

    try:
        server.serve_forever()
    finally:
        SHUTDOWN_EVENT.set()
        REGISTRY.stop_all()
        server.server_close()


if __name__ == "__main__":
    main()
