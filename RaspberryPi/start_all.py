#!/usr/bin/env python3
"""
Single-command Raspberry Pi 5 Launcher
Starts BOTH:
  1. RaspberryPi/gateway_client.py  (Telemetry + UDP 4210/4211 -> ESP32)
  2. RaspberryPi/camera_server.py   (Live USB Webcam MJPEG Stream on :8081)

Press Ctrl+C once to stop both cleanly.
"""

from __future__ import annotations

import errno
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
PYTHON_EXE = sys.executable

SERVICES = [
    ("GATEWAY", ROOT_DIR / "gateway_client.py"),
    ("CAMERA", ROOT_DIR / "camera_server.py"),
]


def main() -> None:
    for name, script in SERVICES:
        if not script.exists():
            print(f"[LAUNCHER ERROR] Missing {name} script: {script}")
            sys.exit(1)

    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"

    procs: list[tuple[str, subprocess.Popen | None]] = []
    disabled: set[str] = set()
    stopping = False

    def shutdown_all(_signum=None, _frame=None) -> None:
        nonlocal stopping
        if stopping:
            return
        stopping = True
        print("\n[LAUNCHER] Stopping gateway and camera server...")
        for name, proc in procs:
            if proc is not None and proc.poll() is None:
                try:
                    proc.send_signal(signal.SIGINT)
                except Exception:
                    proc.terminate()

        deadline = time.monotonic() + 5.0
        for name, proc in procs:
            if proc is None:
                continue
            while proc.poll() is None and time.monotonic() < deadline:
                time.sleep(0.1)
            if proc.poll() is None:
                print(f"[LAUNCHER] Force killing {name}...")
                proc.kill()

    signal.signal(signal.SIGINT, shutdown_all)
    signal.signal(signal.SIGTERM, shutdown_all)

    for name, script in SERVICES:
        print(f"[LAUNCHER] Starting {name}: {script.name}")
        proc = subprocess.Popen([PYTHON_EXE, str(script)], env=env)
        procs.append((name, proc))

    try:
        while not stopping:
            for idx, (name, proc) in enumerate(procs):
                if name in disabled or proc is None:
                    continue
                code = proc.poll()
                if code is not None and not stopping:
                    if code == errno.EADDRINUSE:
                        print(
                            f"[LAUNCHER] {name} stopped: port already in use (exit {code}). "
                            f"Not restarting in a loop. Free the port first (e.g. sudo fuser -k 8081/tcp) "
                            f"or inspect via: sudo ss -tlnp | grep 8081"
                        )
                        disabled.add(name)
                        procs[idx] = (name, None)
                        continue
                    print(f"[LAUNCHER] {name} exited with code {code}; restarting in 2s...")
                    time.sleep(2.0)
                    if stopping:
                        break
                    script = SERVICES[idx][1]
                    procs[idx] = (name, subprocess.Popen([PYTHON_EXE, str(script)], env=env))
            time.sleep(0.5)
    finally:
        shutdown_all()
        print("[LAUNCHER] All Pi 5 services stopped.")


if __name__ == "__main__":
    main()
