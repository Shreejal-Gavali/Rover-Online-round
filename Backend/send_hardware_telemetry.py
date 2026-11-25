import time
import json
import urllib.request
from datetime import datetime, timezone

URL = "http://127.0.0.1:8000/telemetry/ingest"

def run_test(num_packets=5):
    # Use current timestamp as base sequence to guarantee strictly increasing sequences
    base_seq = int(time.time())
    print(f"Sending {num_packets} hardware telemetry packets starting at sequence {base_seq}...")
    
    for i in range(1, num_packets + 1):
        seq = base_seq + i
        now = datetime.now(timezone.utc).isoformat()
        
        payload = {
            "schema_version": "1.0",
            "message_type": "telemetry",
            "source": "pi5_gateway",
            "sequence": seq,
            "mode_context": {
                "selected_mode": "full_controlled",
                "confirmed_mode": "full_controlled",
                "autonomy_active": False
            },
            "telemetry": [
                {
                    "name": "arm_base_yaw",
                    "value": round(25.0 + (i % 5) * 3.0, 1),
                    "unit": "deg",
                    "validity": "valid",
                    "timestamp": now,
                    "source": "esp32_arm",
                    "sequence": seq
                },
                {
                    "name": "arm_shoulder_pitch",
                    "value": round(45.0 + (i % 3) * 2.0, 1),
                    "unit": "deg",
                    "validity": "valid",
                    "timestamp": now,
                    "source": "esp32_arm",
                    "sequence": seq
                },
                {
                    "name": "rover_speed",
                    "value": round(1.35 + (i % 4) * 0.1, 2),
                    "unit": "m/s",
                    "validity": "valid",
                    "timestamp": now,
                    "source": "esp32_locomotion",
                    "sequence": seq
                },
                {
                    "name": "battery_voltage",
                    "value": round(24.5 - i * 0.05, 2),
                    "unit": "V",
                    "validity": "valid",
                    "timestamp": now,
                    "source": "esp32_locomotion",
                    "sequence": seq
                },
                {
                    "name": "wheel_rpm_fl",
                    "value": round(52.0 + (i % 4) * 1.5, 1),
                    "unit": "rpm",
                    "validity": "valid",
                    "timestamp": now,
                    "source": "esp32_locomotion",
                    "sequence": seq
                },
                {
                    "name": "wheel_rpm_fr",
                    "value": round(51.8 + (i % 4) * 1.5, 1),
                    "unit": "rpm",
                    "validity": "valid",
                    "timestamp": now,
                    "source": "esp32_locomotion",
                    "sequence": seq
                },
                {
                    "name": "wheel_rpm_ml",
                    "value": round(52.1 + (i % 4) * 1.4, 1),
                    "unit": "rpm",
                    "validity": "valid",
                    "timestamp": now,
                    "source": "esp32_locomotion",
                    "sequence": seq
                },
                {
                    "name": "wheel_rpm_mr",
                    "value": round(51.9 + (i % 4) * 1.4, 1),
                    "unit": "rpm",
                    "validity": "valid",
                    "timestamp": now,
                    "source": "esp32_locomotion",
                    "sequence": seq
                },
                {
                    "name": "wheel_rpm_rl",
                    "value": round(52.2 + (i % 4) * 1.6, 1),
                    "unit": "rpm",
                    "validity": "valid",
                    "timestamp": now,
                    "source": "esp32_locomotion",
                    "sequence": seq
                },
                {
                    "name": "wheel_rpm_rr",
                    "value": round(52.0 + (i % 4) * 1.6, 1),
                    "unit": "rpm",
                    "validity": "valid",
                    "timestamp": now,
                    "source": "esp32_locomotion",
                    "sequence": seq
                },
                {
                    "name": "datalogger_temp",
                    "value": round(26.2 + i * 0.1, 1),
                    "unit": "°C",
                    "validity": "valid",
                    "timestamp": now,
                    "source": "data_logger",
                    "sequence": seq
                }
            ]
        }
        
        try:
            data_bytes = json.dumps(payload).encode("utf-8")
            req = urllib.request.Request(
                URL,
                data=data_bytes,
                headers={"Content-Type": "application/json"},
                method="POST"
            )
            with urllib.request.urlopen(req, timeout=2.0) as resp:
                res_data = json.loads(resp.read().decode())
                print(f"Packet #{i} (seq={seq}): status={res_data.get('status')} accepted={res_data.get('accepted_count')} rejected={res_data.get('rejected_count')}")
        except Exception as e:
            print(f"Packet #{i} failed: {e}")
            
        time.sleep(1.0)
        
    print("\nTelemetry test completed successfully! Check the Control Station UI.")

if __name__ == "__main__":
    run_test(5)
