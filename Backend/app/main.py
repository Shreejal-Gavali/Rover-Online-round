import asyncio
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket

from app.api.websocket import websocket_endpoint, websocket_manager
from app.services.state_manager import StateManager
from app.services.telemetry_service import TelemetryService
from app.schemas.telemetry import TelemetryMessage


state_manager = StateManager()
telemetry_service = TelemetryService(state_manager)


@asynccontextmanager
async def lifespan(app: FastAPI):
    if os.getenv("SIMULATION_MODE", "true").lower() == "true":
        simulation_task = asyncio.create_task(
            telemetry_service.run_simulation()
        )
    else:
        simulation_task = None

    yield

    simulation_task.cancel()

    try:
        await simulation_task
    except asyncio.CancelledError:
        pass


app = FastAPI(
    title="Rover Backend",
    version="0.1.0",
    lifespan=lifespan,
)


@app.get("/health")
async def health_check():
    return {
        "status": "running",
        "service": "rover-backend",
        "data_source": "simulator",
    }


@app.get("/telemetry")
async def get_telemetry():
    return state_manager.get_snapshot()


@app.post("/telemetry/ingest")
async def ingest_telemetry(message: TelemetryMessage):
    """
    Ingest a validated TelemetryMessage v1.0 into the authoritative state.
    Designed as a clean ingestion interface for future hardware adapters
    (e.g., Raspberry Pi 5 UART ingestion gateway).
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


@app.websocket("/ws")
async def websocket_route(websocket: WebSocket):
    await websocket_endpoint(websocket)
