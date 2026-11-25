import hashlib
import secrets
from typing import Optional
from fastapi import Depends, HTTPException, Security, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials, APIKeyHeader
from app.db.database import Database, get_db


bearer_scheme = HTTPBearer(auto_error=False)
api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)


def hash_password(password: str) -> str:
    return hashlib.sha256(password.encode("utf-8")).hexdigest()


def verify_password(password: str, hashed: str) -> bool:
    return hash_password(password) == hashed


class AuthService:
    def __init__(self, db: Optional[Database] = None):
        self.db = db or get_db()

    def authenticate(self, username: str, password: str) -> Optional[dict]:
        user = self.db.get_user_by_username(username)
        if not user:
            return None
        if not verify_password(password, user["password_hash"]):
            return None
        return {
            "username": user["username"],
            "role": user["role"],
            "token": user["token"],
            "created_at": user["created_at"],
        }

    def get_user_by_token(self, token: str) -> Optional[dict]:
        return self.db.get_user_by_token(token)

    def generate_token(self) -> str:
        return secrets.token_urlsafe(32)


auth_service = AuthService()


async def get_current_user(
    bearer: Optional[HTTPAuthorizationCredentials] = Security(bearer_scheme),
    api_key: Optional[str] = Security(api_key_header),
    db: Database = Depends(get_db),
) -> dict:
    token = None
    if bearer and bearer.credentials:
        token = bearer.credentials
    elif api_key:
        token = api_key

    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authentication credentials (provide Authorization: Bearer <token> or X-API-Key)",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user = db.get_user_by_token(token)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return user


async def require_operator(user: dict = Depends(get_current_user)) -> dict:
    if user.get("role") not in ("operator", "admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operator or Admin privilege required",
        )
    return user
