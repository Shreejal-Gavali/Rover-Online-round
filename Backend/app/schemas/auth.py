from pydantic import BaseModel, Field


class LoginRequest(BaseModel):
    username: str = Field(min_length=1)
    password: str = Field(min_length=1)


class LoginResponse(BaseModel):
    token: str
    username: str
    role: str
    message: str = "Authentication successful"


class UserResponse(BaseModel):
    username: str
    role: str
    created_at: str
