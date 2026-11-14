
import asyncio
import json
import websockets


async def main():
    uri = "ws://127.0.0.1:8000/ws"

    print(f"Connecting to: {uri}")

    try:
        async with websockets.connect(uri) as websocket:
            print("Connected to Rover Backend")
            print("Waiting for telemetry...\n")

            while True:
                message = await websocket.recv()
                data = json.loads(message)

                print(json.dumps(data, indent=2))
                print("-" * 50)

    except ConnectionRefusedError:
        print("ERROR: Backend server is not running or is unreachable.")

    except websockets.ConnectionClosed:
        print("ERROR: WebSocket connection was closed.")

    except json.JSONDecodeError:
        print("ERROR: Received malformed JSON.")

    except KeyboardInterrupt:
        print("\nWebSocket client stopped.")


if __name__ == "__main__":
    asyncio.run(main())
