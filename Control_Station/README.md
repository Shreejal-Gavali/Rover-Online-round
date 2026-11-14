# ROVER CONTROL STATION (CS) — REPAIR, INTEGRATION READINESS & VERIFICATION

**Project:** Caterpillar Autonomy Challenge — Ground Segment  
**Subsystem:** Rover Control Station (CS) Operator Interface  
**Primary Tech Stack:** React 19, TypeScript 5.9, Vite 8, Vitest 5, FastAPI, WebSockets  
**Environment:** Windows 11 (PowerShell)

---

## 1. REPOSITORY ASSESSMENT & ARCHITECTURAL SUMMARY

The Rover Control Station (CS) is a dedicated operator interface designed for the Caterpillar Autonomy Challenge. It operates strictly in **Full-controlled mode** for telemetry monitoring, subsystem diagnostics, and local operator interaction. Physical command transmission is permanently inhibited.

```
+-----------------------------------------------------------------------------------+
|                            ROVER CONTROL STATION (CS)                             |
|                                                                                   |
|  [Header]: Transport Link | Data Source | Telemetry Health | Authority: DISABLED  |
|  [Safety Banner]: Physical Command Transmission Inhibited                         |
|  [Workspace Tabs]: (1) Driving Workspace      (2) Arm Subsystem                   |
|  +-------------------------------------+---------------------------------------+  |
|  |          DRIVING WORKSPACE          |             ARM SUBSYSTEM             |  |
|  | - Top-Down Static Rover Blueprint   | - 2D Static Mechanical Blueprint      |  |
|  | - Compact WASD Key Indicator        | - 8 Planned Components (All Visible)  |  |
|  | - Local Input State Display         |   (2 Linear Actuators, 2 BLDCs,       |  |
|  | - Genuine Locomotion Telemetry      |    4 DS5160 Servos - Locked Sliders)  |  |
|  | - Simulator Disclosure Banner       | - End-Effector Controls (Locked)      |  |
|  +-------------------------------------+---------------------------------------+  |
|  [Diagnostics Panel]: 8-Subsystem Health Matrix | Event Audit Log (Newest First)  |
|  [Footer]: Physical E-STOP Requirement | Contract Versions                        |
+----------------------------------------+------------------------------------------+
                                         | WebSocket (Configurable: VITE_ROVER_BACKEND_WS_URL)
                                         v
+-----------------------------------------------------------------------------------+
|                               FASTAPI ROVER BACKEND                               |
|  - GET  /health           (Server status & service health)                        |
|  - GET  /telemetry        (Authoritative snapshot v1.0)                           |
|  - POST /telemetry/ingest (Ingestion interface for Pi 5 / hardware adapters)      |
|  - WS   /ws               (1 Hz snapshot broadcast, incoming commands rejected)  |
|  - StateManager           (Segregated sequence tracking, out-of-order rejection)  |
|  - TelemetrySimulator     (Isolated synthetic speed & voltage generation)         |
+-----------------------------------------------------------------------------------+
```

---

## 2. REPAIRS & ENHANCEMENTS IMPLEMENTED

### A. Frontend Build & TypeScript Repair
* **Resolved Type Declarations:** Added `src/vite-env.d.ts` declaring typed environment variables (`VITE_ROVER_BACKEND_HTTP_URL`, `VITE_ROVER_BACKEND_WS_URL`, etc.) and triple-slash `<reference types="vite/client" />`.
* **Resolved Node Type Definitions:** Included `"types": ["vite/client", "node"]` in `tsconfig.app.json` and ensured `@types/node` is mapped.
* **Production Build Verified:** `tsc -b && vite build` succeeds with zero errors in ~180 ms.

### B. Frontend Test Configuration (Vitest)
* **Replaced brittle Node experimental loader:** Configured `vitest` in `vite.config.ts` and migrated test suites to native TypeScript (`.test.ts`).
* **21 Automated Frontend Tests:** Tests cover WASD repeat suppression, blur clearing, tab deactivation, text input protection, status vocabulary, schema validation, timestamp validation, sequence validation, mixed-validity snapshots, and networking resolution.

### C. Configurable Networking
* **Explicit Environment Variables:** Supports `VITE_ROVER_BACKEND_HTTP_URL` and `VITE_ROVER_BACKEND_WS_URL` with automatic protocol derivation (`ws://` / `wss://`).
* **Provided `.env.example`:** Documents laptop-to-Raspberry-Pi configuration without hardcoding loopback `127.0.0.1` or arbitrary Pi IPs.
* **Connection Lifecycle & Cleanup:** 5000 ms connection timeout guard, duplicate socket connection prevention, auto-reconnect backoff (2500 ms), and complete unmount teardown (cancelling timers and closing sockets).

### D. Telemetry Source Identification
* **Segregated Source Tracking:** Preserves explicit distinction between `HARDWARE`, `SIMULATOR`, and `UNKNOWN`.
* **Simulator Disclosure:** Synthetic data from `TelemetrySimulator` is flagged with `[SIMULATED]` badges and disclosure banners.
* **Non-Hardware Operational State:** Simulator output can **never** establish rover hardware connectivity, hardware health, or control authority.

### E. Independent Status & Telemetry Health Model
Separated the concepts of carrier transport, telemetry health, and data source:
* **Carrier Transport:** `CONNECTED` | `DISCONNECTED` | `CONNECTING` | `RECONNECTING`
* **Telemetry Health:** `LIVE` | `STALE` | `INVALID` | `DEGRADED` | `UNAVAILABLE` | `UNKNOWN`
* **Data Source:** `HARDWARE` | `SIMULATOR` | `UNKNOWN`
* **Control Authority:** `DISABLED` (safety restriction)

### F. Telemetry Validity & Freshness Enforcement
* **Missing Measurements:** Displayed as `UNAVAILABLE` (zero is never substituted).
* **Invalid Measurements:** Displayed as `INVALID (REJECTED)` (cannot appear as numeric values).
* **Timestamp-Based Freshness:** Freshness is verified using measurement timestamps against a configurable threshold (`VITE_FRESHNESS_THRESHOLD_MS`, default 3000 ms).
* **Future-Dated Rejection:** Measurements with timestamps exceeding `VITE_FUTURE_SKEW_TOLERANCE_MS` (default 2000 ms ahead of wall clock) are rejected.
* **Mixed-Validity Snapshot Protection:** Ingesting a snapshot with duplicate/out-of-order samples accepts valid new samples while rejecting outdated samples without corrupting trusted state.

### G. Backend Architecture & Ingestion Interface
* **Separation of Ingestion and Distribution:** Added `POST /telemetry/ingest` accepting `TelemetryMessage` v1.0.
* **Segregated Sequence Tracking:** `StateManager` tracks sequences per `(source, name)` tuple, preventing cross-source sequence conflicts.
* **Hardware Ingestion Readiness:** Defined a clean adapter interface ready for the future Raspberry Pi 5 UART daemon.

---

## 3. TELEMETRY SCHEMA (v1.0) & CONTRACTS

| Field | Type | Description |
| :--- | :--- | :--- |
| `schema_version` | `"1.0"` | Telemetry schema version |
| `message_type` | `"telemetry_snapshot"` / `"telemetry"` | Message envelope identifier |
| `data_source` | `string` | Origin classification (`"simulator"`, `"hardware"`, etc.) |
| `last_message_time`| `string` (ISO-8601) | Timestamp of latest snapshot update |
| `mode_context` | `object` / `null` | Rover mode (`selected_mode`, `confirmed_mode`, `autonomy_active`) |
| `telemetry` | `Array<TelemetryValue>` | List of validated telemetry samples |

**TelemetryValue Sample:**
```json
{
  "name": "rover_speed",
  "value": 0.60,
  "unit": "m/s",
  "validity": "valid",
  "timestamp": "2026-11-10T15:20:00.000Z",
  "source": "simulator",
  "sequence": 42
}
```

---

## 4. ENVIRONMENT CONFIGURATION

Create `.env` or `.env.local` in `Control_Station/` (see `.env.example`):

```bash
# Laptop-to-Pi rover network configuration:
VITE_ROVER_BACKEND_HTTP_URL=http://192.168.1.100:8000
VITE_ROVER_BACKEND_WS_URL=ws://192.168.1.100:8000/ws

# Freshness and clock skew thresholds (in milliseconds):
VITE_FRESHNESS_THRESHOLD_MS=3000
VITE_FUTURE_SKEW_TOLERANCE_MS=2000
```

---

## 5. HARDWARE INTEGRATION BLOCKERS & UNRESOLVED DECISIONS

1. **Hardware Absent:** Raspberry Pi 5, Arduino Mega 1 (Arm), and Arduino Mega 2 (Locomotion) are physically unavailable. Physical hardware integration is unverified.
2. **Missing Pi-to-Backend Adapter:** Embedded UART bridge daemon on Pi 5 translating Arduino serial packets to `POST /telemetry/ingest` is not yet implemented.
3. **Arm Mapping Uncalibrated:** Axis assignments, actuator stroke limits, and servo angles for the 8 arm components (2 Linear Actuators, 2 BLDCs, 4 DS5160 Servos) are unverified.
4. **Networking Decision (Hotspot vs Router):** Internal spec proposed Pi 5 Wi-Fi hotspot; competition rules require an IEEE 802.11 dual-band router (competition SSID, WPA2/WPA3). Recorded as an unresolved team decision.
5. **Physical E-STOP Mandate:** Unmodified COTS red push-button (&ge; 40 mm) isolating batteries is required. The GUI does not substitute for the physical E-STOP.

---

## 6. VERIFIED TEST RESULTS

| Test Suite | Tests | Result | Duration | Notes |
| :--- | :---: | :---: | :---: | :--- |
| `tests/keyboardDriveLogic.test.ts` | 6 | **PASS** | 8 ms | Repeat ignored, blur cleared, input protected, 0 commands sent |
| `tests/sequenceAndValidity.test.ts` | 4 | **PASS** | 10 ms | Duplicate & out-of-order rejected, mixed snapshot protected |
| `tests/statusModel.test.ts` | 3 | **PASS** | 8 ms | Status vocabulary, 8 arm components, authority locked |
| `tests/telemetryValidator.test.ts` | 5 | **PASS** | 8 ms | Schema 1.0, staleness, future skew, and source classification |
| `tests/networkingConfig.test.ts` | 3 | **PASS** | 4 ms | Default loopback, env override, WS protocol derivation |
| **Total Frontend Unit Tests** | **21** | **PASS** | **392 ms** | Executed via Vitest 5.1 |
| `tests/verify_live_backend.py` | 5 | **PASS** | 1.8 s | `/health`, `/telemetry`, `POST /telemetry/ingest`, duplicate reject, `/ws` |
| **Backend Pytest** (`test_manager.py`)| **8** | **PASS** | **120 ms** | Sequence tracking, mixed snapshot, future-dated reject, data source |
| **TypeScript Build** (`tsc -b`) | - | **PASS** | 189 ms | Zero errors, verbatimModuleSyntax compliant |
| **ESLint** (`eslint .`) | - | **PASS** | 4.2 s | Zero errors, zero warnings |

---

## 7. EXECUTION INSTRUCTIONS (WINDOWS POWERSHELL)

### 1. Install Dependencies
```powershell
# Control Station
cd "c:\Users\Shreejal Gavali\OneDrive\Documents\space club\Rover 2026\code\GUI_online_round\Control_Station"
npm install

# Backend (.venv already configured)
cd "c:\Users\Shreejal Gavali\OneDrive\Documents\space club\Rover 2026\code\GUI_online_round\Backend"
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### 2. Start Backend Server
```powershell
cd "c:\Users\Shreejal Gavali\OneDrive\Documents\space club\Rover 2026\code\GUI_online_round\Backend"
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --port 8000 --host 127.0.0.1
```

### 3. Start Control Station Frontend
```powershell
cd "c:\Users\Shreejal Gavali\OneDrive\Documents\space club\Rover 2026\code\GUI_online_round\Control_Station"
npm run dev
```
Open `http://localhost:5173/` in a web browser.

### 4. Run Automated Test Suites
```powershell
# Frontend Unit Tests (Vitest)
npm test

# Full Frontend & Live Backend Integration Tests
npm run test:all

# Backend Pytest Tests
cd "..\Backend"
.\.venv\Scripts\python -m pytest
```
