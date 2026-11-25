import asyncio
from typing import Optional
from app.api.websocket import websocket_manager
from app.services.state_manager import StateManager
from app.adapters.mock_adapters import Pi5GatewayMock, get_mock_gateway


class TelemetryService:
    def __init__(
        self,
        state_manager: StateManager,
        gateway: Optional[Pi5GatewayMock] = None,
    ):
        self.state_manager = state_manager
        self.gateway = gateway or get_mock_gateway()

    async def run_simulation(self, interval_seconds: float = 1.0):
        while True:
            # Generate simulated telemetry from mock adapters
            message = self.gateway.step(dt=interval_seconds)
            self.state_manager.set_devices_override(self.gateway.get_devices_status())

            # Ingest into state manager (which enforces validation rules)
            self.state_manager.update(message)

            # Broadcast the authoritative snapshot to connected operator clients
            snapshot = self.state_manager.get_snapshot()
            await websocket_manager.broadcast(snapshot)

            await asyncio.sleep(interval_seconds)
