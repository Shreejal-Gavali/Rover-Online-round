import hmac
from typing import Literal
from fastapi import Header, HTTPException, status
from app.core.config import settings


def verify_token(provided_token: str | None, expected_token: str) -> bool:
    """Constant-time token comparison to prevent timing attacks."""
    if not provided_token or not expected_token:
        return False
    return hmac.compare_digest(provided_token.strip(), expected_token.strip())


def verify_operator_token(token: str | None) -> bool:
    """Verify operator credentials."""
    return verify_token(token, settings.network.operator_auth_token)


def verify_rover_token(token: str | None) -> bool:
    """Verify Raspberry Pi gateway credentials."""
    return verify_token(token, settings.network.rover_auth_token)


async def get_authenticated_operator(
    authorization: str | None = Header(None, alias="Authorization"),
    x_operator_token: str | None = Header(None, alias="X-Operator-Token"),
) -> Literal["operator"]:
    """FastAPI Dependency for REST endpoints requiring operator credentials."""
    token = x_operator_token
    if not token and authorization:
        parts = authorization.split()
        if len(parts) == 2 and parts[0].lower() == "bearer":
            token = parts[1]
        elif len(parts) == 1:
            token = parts[0]

    if not verify_operator_token(token):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing operator authorization token",
        )
    return "operator"


async def get_authenticated_rover(
    authorization: str | None = Header(None, alias="Authorization"),
    x_rover_token: str | None = Header(None, alias="X-Rover-Token"),
) -> Literal["rover"]:
    """FastAPI Dependency for REST/WebSocket endpoints requiring Pi gateway credentials."""
    token = x_rover_token
    if not token and authorization:
        parts = authorization.split()
        if len(parts) == 2 and parts[0].lower() == "bearer":
            token = parts[1]
        elif len(parts) == 1:
            token = parts[0]

    if not verify_rover_token(token):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing rover gateway authorization token",
        )
    return "rover"
