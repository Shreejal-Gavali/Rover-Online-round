import pytest
from app.db.database import Database
from app.services.auth_service import AuthService, hash_password, verify_password


@pytest.fixture
def auth_fixture(tmp_path):
    db_path = str(tmp_path / "test_auth.db")
    db = Database(db_path=db_path)
    service = AuthService(db=db)
    return service, db


def test_password_hashing():
    pw = "secret_pass"
    h = hash_password(pw)
    assert verify_password(pw, h)
    assert not verify_password("wrong", h)


def test_default_operator_login(auth_fixture):
    service, db = auth_fixture
    # Default credentials: operator / rover2026
    res = service.authenticate("operator", "rover2026")
    assert res is not None
    assert res["username"] == "operator"
    assert res["role"] == "operator"
    assert res["token"] == "rover-operator-token-secret"

    # Wrong password
    bad = service.authenticate("operator", "wrongpass")
    assert bad is None


def test_token_lookup(auth_fixture):
    service, db = auth_fixture
    user = service.get_user_by_token("rover-operator-token-secret")
    assert user is not None
    assert user["username"] == "operator"

    invalid = service.get_user_by_token("nonexistent-token")
    assert invalid is None
