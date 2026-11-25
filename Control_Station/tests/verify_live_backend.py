import subprocess
import time
import sys
import os
import urllib.request
import json
import asyncio
import websockets

def main():
    backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "Backend"))
    python_exe = os.path.join(backend_dir, ".venv", "Scripts", "python.exe")
    if not os.path.exists(python_exe):
        python_exe = os.path.join(backend_dir, "venv", "Scripts", "python.exe")
    if not os.path.exists(python_exe):
        python_exe = sys.executable

    print(f"Target Backend: {backend_dir}")
    print(f"Target Python: {python_exe}")

    # Start backend server
    print("Launching Uvicorn server in background on port 8000...")
    proc = subprocess.Popen(
        [python_exe, "-m", "uvicorn", "app.main:app", "--port", "8000", "--host", "127.0.0.1"],
        cwd=backend_dir,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    try:
        # 1. Wait up to 5s for server to respond on /health
        healthy = False
        for _ in range(10):
            time.sleep(0.5)
            try:
                with urllib.request.urlopen("http://127.0.0.1:8000/health", timeout=1) as resp:
                    if resp.status == 200:
                        data = json.loads(resp.read().decode())
                        print(f"PASS: /health returned {data}")
                        healthy = True
                        break
            except Exception:
                pass

        if not healthy:
            print("FAIL: Server did not respond on /health within 5s")
            proc.terminate()
            stdout_out, stderr_out = proc.communicate(timeout=2)
            print(f"Server STDERR:\n{stderr_out.decode(errors='ignore') if stderr_out else ''}")
            print(f"Server STDOUT:\n{stdout_out.decode(errors='ignore') if stdout_out else ''}")
            sys.exit(1)

        # 2. Test GET /telemetry
        with urllib.request.urlopen("http://127.0.0.1:8000/telemetry", timeout=1) as resp:
            assert resp.status == 200
            snapshot = json.loads(resp.read().decode())
            print(f"PASS: /telemetry returned valid snapshot: schema_version={snapshot.get('schema_version')}, data_source={snapshot.get('data_source')}")
            assert snapshot.get("schema_version") == "1.0"
            assert snapshot.get("message_type") == "telemetry_snapshot"

        # 3. Test POST /telemetry/ingest (Hardware ingestion endpoint)
        ingest_payload = {
            "schema_version": "1.0",
            "message_type": "telemetry",
            "source": "pi5_gateway",
            "sequence": 1,
            "telemetry": [
                {
                    "name": "rover_speed",
                    "value": 1.45,
                    "unit": "m/s",
                    "validity": "valid",
                    "timestamp": "2026-11-10T15:00:00Z",
                    "source": "pi5_gateway",
                    "sequence": 1
                }
            ]
        }
        req = urllib.request.Request(
            "http://127.0.0.1:8000/telemetry/ingest",
            data=json.dumps(ingest_payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST"
        )
        with urllib.request.urlopen(req, timeout=1) as resp:
            assert resp.status == 200
            res_data = json.loads(resp.read().decode())
            print(f"PASS: POST /telemetry/ingest accepted sample: {res_data}")
            assert res_data["status"] == "accepted"
            assert res_data["accepted_count"] == 1

        # 4. Test duplicate sequence rejection on ingestion
        dup_req = urllib.request.Request(
            "http://127.0.0.1:8000/telemetry/ingest",
            data=json.dumps(ingest_payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST"
        )
        with urllib.request.urlopen(dup_req, timeout=1) as resp:
            assert resp.status == 200
            dup_res = json.loads(resp.read().decode())
            print(f"PASS: Duplicate sequence rejected on ingestion: {dup_res}")
            assert dup_res["accepted_count"] == 0
            assert dup_res["rejected_count"] == 1

        # 5. Test WebSocket endpoint
        async def test_ws():
            uri = "ws://127.0.0.1:8000/ws"
            async with websockets.connect(uri) as ws:
                print(f"PASS: Connected to WebSocket at {uri}")
                raw = await asyncio.wait_for(ws.recv(), timeout=3.0)
                data = json.loads(raw)
                print(f"PASS: Received WebSocket snapshot: schema_version={data.get('schema_version')}, samples={len(data.get('telemetry', []))}")
                assert data.get("schema_version") == "1.0"
                assert data.get("message_type") == "telemetry_snapshot"

        asyncio.run(test_ws())
        print("\nALL BACKEND INTEGRATION & INGESTION CONTRACTS VERIFIED SUCCESSFULLY!")

    finally:
        print("Terminating test backend server...")
        proc.terminate()
        try:
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            proc.kill()
        print("Backend server stopped.")

if __name__ == "__main__":
    main()
