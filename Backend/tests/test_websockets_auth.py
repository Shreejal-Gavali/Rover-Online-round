import pytest
import json
from unittest.mock import AsyncMock, MagicMock
from app.api.websocket import operator_websocket_endpoint, rover_websocket_endpoint
from app.core.config import settings
from app.safety.safety_engine import safety_engine, LinkStateEnum


@pytest.mark.anyio
async def test_operator_websocket_auth_success():
    ws = AsyncMock()
    # Step 1: Client sends valid auth message
    auth_msg = json.dumps({"type": "AUTH", "token": settings.network.operator_auth_token})
    # Step 2: Client sends ping, then disconnects
    ping_msg = {"type": "PING", "timestamp": "2026-11-17T12:00:00Z"}

    ws.receive_text.side_effect = [auth_msg]
    ws.receive_json.side_effect = [ping_msg, Exception("TestDisconnect")]

    await operator_websocket_endpoint(ws)

    # Verify accept was called
    ws.accept.assert_awaited_once()
    # Verify auth success was sent
    sent_calls = [call.args[0] for call in ws.send_json.await_args_list]
    assert any(c.get("type") == "AUTH_SUCCESS" for c in sent_calls)
    assert any(c.get("type") == "PONG" for c in sent_calls)


@pytest.mark.anyio
async def test_operator_websocket_auth_failure():
    ws = AsyncMock()
    # Client sends invalid auth token
    invalid_auth_msg = json.dumps({"type": "AUTH", "token": "invalid-wrong-token"})
    ws.receive_text.side_effect = [invalid_auth_msg]

    await operator_websocket_endpoint(ws)

    # Should close with 4003
    ws.close.assert_awaited_once()
    assert ws.close.await_args.kwargs.get("code") == 4003


@pytest.mark.anyio
async def test_rover_websocket_auth_success_via_header():
    ws = AsyncMock()
    ws.headers = {"x-rover-token": settings.network.rover_auth_token}
    # Disconnect after connection
    ws.receive_json.side_effect = [Exception("TestDisconnect")]

    await rover_websocket_endpoint(ws)

    ws.accept.assert_awaited_once()
    sent_calls = [call.args[0] for call in ws.send_json.await_args_list]
    assert any(c.get("type") == "AUTH_SUCCESS" and c.get("role") == "pi5_gateway" for c in sent_calls)
    assert safety_engine.gateway_link == LinkStateEnum.DISCONNECTED  # Reset upon disconnect


@pytest.mark.anyio
async def test_rover_websocket_auth_failure():
    ws = AsyncMock()
    ws.headers = {"x-rover-token": "wrong-rover-token"}
    ws.receive_text.side_effect = [json.dumps({"type": "AUTH", "token": "wrong-rover-token"})]

    await rover_websocket_endpoint(ws)

    ws.close.assert_awaited_once()
    assert ws.close.await_args.kwargs.get("code") == 4003
