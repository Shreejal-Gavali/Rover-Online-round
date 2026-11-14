import asyncio

from app.api.websocket import websocket_manager
from app.services.state_manager import StateManager
from simulator.telemetry_source import TelemetrySimulator


class TelemetryService:
    def __init__(self, state_manager: StateManager):
        self.state_manager = state_manager
        self.simulator = TelemetrySimulator()

    async def run_simulation(self):
        while True:
            message = self.simulator.generate()

            self.state_manager.update(message)

            # Broadcast the same authoritative snapshot
            # that the HTTP telemetry endpoint returns.
            snapshot = self.state_manager.get_snapshot()

            await websocket_manager.broadcast(snapshot)

            await asyncio.sleep(1)