import os
import sys
import time
import subprocess

def run():
    backend_dir = os.path.dirname(os.path.abspath(__file__))
    python_exe = os.path.join(backend_dir, "venv", "Scripts", "python.exe")
    if not os.path.exists(python_exe):
        python_exe = sys.executable

    print(f"[Runner] Python interpreter: {python_exe}")
    print(f"[Runner] Backend directory: {backend_dir}")

    # Launch Uvicorn in background
    print("[Runner] Starting Uvicorn backend server on http://127.0.0.1:8000...")
    proc = subprocess.Popen(
        [python_exe, "-m", "uvicorn", "app.main:app", "--port", "8000", "--host", "127.0.0.1"],
        cwd=backend_dir,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    try:
        # Wait up to 10 seconds for server
        import urllib.request
        ready = False
        for i in range(20):
            time.sleep(0.5)
            try:
                with urllib.request.urlopen("http://127.0.0.1:8000/health", timeout=1.0) as resp:
                    if resp.status == 200:
                        ready = True
                        break
            except Exception:
                pass

        if not ready:
            print("[Runner] Server failed to become healthy within 10s!")
            proc.terminate()
            stdout, stderr = proc.communicate(timeout=3)
            print(f"STDOUT:\n{stdout.decode(errors='ignore')}")
            print(f"STDERR:\n{stderr.decode(errors='ignore')}")
            sys.exit(1)

        print("[Runner] Server is UP and healthy! Running verification tests...")

        # Run verify_fullstack_integration.py
        test_proc = subprocess.run(
            [python_exe, "verify_fullstack_integration.py"],
            cwd=backend_dir,
            capture_output=True,
            text=True,
        )

        print(test_proc.stdout)
        if test_proc.stderr:
            print("STDERR:\n", test_proc.stderr)

        if test_proc.returncode != 0:
            print(f"[Runner] Integration verification FAILED with exit code {test_proc.returncode}")
            # Print server output
            proc.terminate()
            stdout, stderr = proc.communicate(timeout=2)
            print("--- UVICORN STDOUT ---")
            print(stdout.decode(errors='ignore'))
            print("--- UVICORN STDERR ---")
            print(stderr.decode(errors='ignore'))
            sys.exit(test_proc.returncode)
        else:
            print("[Runner] Integration verification SUCCEEDED with exit code 0")

    finally:
        print("[Runner] Shutting down background Uvicorn server...")
        proc.terminate()
        try:
            proc.wait(timeout=3.0)
        except subprocess.TimeoutExpired:
            proc.kill()
        print("[Runner] Server cleanly stopped.")

if __name__ == "__main__":
    run()
