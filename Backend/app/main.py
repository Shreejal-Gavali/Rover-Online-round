import asyncio
import os
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, Query, WebSocket
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.safety.safety_engine import safety_engine
from app.db.database import get_db
from app.database.connection import db as async_db
from app.adapters.mock_adapters import Pi5GatewayMock, get_mock_gateway
from app.services.state_manager import StateManager
from app.services.safety_service import SafetyService
from app.services.command_service import CommandService
from app.services.telemetry_service import TelemetryService
from app.schemas.telemetry import TelemetryMessage

from app.api.auth import router as auth_router
from app.api.commands import router as commands_router, set_command_service
from app.api.safety import router as safety_router, set_safety_service
from app.api.export import router as export_router
from app.api.v1_routes import router as v1_router, set_state_manager_ref
from app.api.websocket import (
    legacy_websocket_endpoint,
    operator_websocket_endpoint,
    rover_websocket_endpoint,
    websocket_manager,
)


# Authoritative singleton instances
db = get_db()
gateway_mock = get_mock_gateway()
state_manager = StateManager(db=db)
# Real hardware mode: do NOT set fake mock device override
set_state_manager_ref(state_manager)

safety_service = SafetyService(db=db, state_manager=state_manager)
command_service = CommandService(
    db=db,
    safety_service=safety_service,
    gateway=gateway_mock,
)

# Wire services into API route dependencies
set_safety_service(safety_service)
set_command_service(command_service)

telemetry_service = TelemetryService(state_manager=state_manager, gateway=gateway_mock)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # 1. Initialize SQLite Database
    await async_db.initialize()

    # 2. Watchdog monitoring loop (checks every 250ms)
    async def watchdog_loop():
        prev_link = safety_engine.gateway_link
        prev_arming = safety_engine.arming_state
        prev_drive = safety_engine.drive_controller_link
        while True:
            try:
                await asyncio.sleep(0.25)
                await safety_engine.check_watchdogs()
                current_link = safety_engine.gateway_link
                current_arming = safety_engine.arming_state
                current_drive = safety_engine.drive_controller_link
                if current_link != prev_link or current_arming != prev_arming or current_drive != prev_drive:
                    prev_link = current_link
                    prev_arming = current_arming
                    prev_drive = current_drive
                    await websocket_manager.broadcast(state_manager.get_snapshot())
            except asyncio.CancelledError:
                break
            except Exception:
                pass

    watchdog_task = asyncio.create_task(watchdog_loop())

    # 3. Simulation task is only started if explicitly in SIMULATION mode
    simulation_task = None
    if settings.mode == "SIMULATION":
        simulation_task = asyncio.create_task(
            telemetry_service.run_simulation(interval_seconds=1.0)
        )

    yield

    watchdog_task.cancel()
    try:
        await watchdog_task
    except asyncio.CancelledError:
        pass

    if simulation_task:
        simulation_task.cancel()
        try:
            await simulation_task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title="Rover Ground & Control Station Backend",
    version="2.0.0",
    description="Authoritative Windows Backend for Caterpillar Autonomy Challenge 6-Wheel Rover",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Include API Routers
app.include_router(v1_router)
app.include_router(auth_router)
app.include_router(commands_router)
app.include_router(safety_router)
app.include_router(export_router)


@app.get("/")
async def root():
    return {
        "service": "Rover Ground & Control Station Backend",
        "version": "2.0.0",
        "status": "online",
        "system_mode": settings.mode,
        "docs_url": "/docs",
        "health_url": "/health",
        "system_status_url": "/api/v1/system/status",
        "telemetry_url": "/api/v1/telemetry/snapshot",
        "message": "Backend API is online. To access the interactive web GUI, run the React Vite frontend at http://localhost:5173",
    }


@app.get("/health")
async def health_check():
    return {
        "status": "running",
        "service": "rover-backend",
        "data_source": state_manager.get_data_source(),
        "system_mode": settings.mode,
        "version": "2.0.0",
        "devices": state_manager.get_devices(),
    }


@app.get("/telemetry")
async def get_telemetry():
    return state_manager.get_snapshot()


@app.post("/telemetry/ingest")
async def ingest_telemetry(message: TelemetryMessage):
    """
    Ingest a validated TelemetryMessage v1.0 into authoritative state and SQLite.
    """
    result = state_manager.update_detailed(message)
    if result["accepted"] > 0:
        snapshot = state_manager.get_snapshot()
        await websocket_manager.broadcast(snapshot)

    return {
        "status": "accepted" if result["accepted"] > 0 else "ignored",
        "accepted_count": result["accepted"],
        "rejected_count": result["rejected"],
        "rejection_reasons": result["rejection_reasons"],
    }


# --- WebSocket Routes ---
@app.websocket("/ws/operator")
async def ws_operator(websocket: WebSocket):
    await operator_websocket_endpoint(websocket)


@app.websocket("/ws/rover")
async def ws_rover(websocket: WebSocket):
    await rover_websocket_endpoint(websocket)


@app.websocket("/ws")
async def ws_legacy(websocket: WebSocket):
    await legacy_websocket_endpoint(websocket)
