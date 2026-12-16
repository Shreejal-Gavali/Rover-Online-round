import os
import sys
from pathlib import Path
from typing import Any
import yaml
from dotenv import load_dotenv
from pydantic import BaseModel, Field


BASE_DIR = Path(__file__).resolve().parent.parent.parent


class NetworkConfig(BaseModel):
    backend_host: str = "0.0.0.0"
    backend_port: int = 8000
    operator_auth_token: str = "dev-operator-secret-2026"
    rover_auth_token: str = "dev-rover-gateway-secret-2026"


class WatchdogConfig(BaseModel):
    operator_heartbeat_timeout_ms: int | None = None
    pi_network_timeout_ms: int | None = None
    telemetry_staleness_threshold_ms: int | None = None


class ControllerConfig(BaseModel):
    interface_type: str = "UNCONFIGURED"
    port: str = "UNCONFIGURED"
    baud_rate: int | None = None
    command_format: str = "UNCONFIGURED"
    ack_supported: bool | None = None


class SystemSettings(BaseModel):
    mode: str = "HARDWARE"  # "UNCONFIGURED", "SIMULATION", "HARDWARE"
    hardware_drive_authorized: bool = False
    database_path: str = str(BASE_DIR / "rover_telemetry.db")
    network: NetworkConfig = Field(default_factory=NetworkConfig)
    watchdogs: WatchdogConfig = Field(default_factory=WatchdogConfig)
    drive_controller: ControllerConfig = Field(default_factory=ControllerConfig)
    arm_controller: ControllerConfig = Field(default_factory=ControllerConfig)
    data_logger: ControllerConfig = Field(default_factory=ControllerConfig)


def load_settings() -> SystemSettings:
    """
    Load system settings from config file if available, or fall back to defaults.
    In active runtime, defaults to HARDWARE mode loading active_rover_config.yaml.
    During pytest unit test execution, falls back to simulation config for regression safety.
    """
    is_pytest_env = "pytest" in sys.modules
    dotenv_path = BASE_DIR / ".env"
    if not is_pytest_env and dotenv_path.exists():
        load_dotenv(dotenv_path=dotenv_path, override=False)

    config_env = os.getenv("ROVER_CONFIG_FILE")
    config_path = None

    if config_env and Path(config_env).exists():
        config_path = Path(config_env)
    else:
        dev_path = BASE_DIR / "config" / "example_dev_config.yaml"
        active_path = BASE_DIR / "config" / "active_rover_config.yaml"

        is_pytest = "pytest" in sys.modules
        default_sim = "true" if is_pytest else "false"
        sim_env = os.getenv("SIMULATION_MODE", default_sim).lower() == "true"

        if sim_env and dev_path.exists():
            config_path = dev_path
        elif active_path.exists():
            config_path = active_path
        elif dev_path.exists():
            config_path = dev_path

    data: dict[str, Any] = {}
    if config_path and config_path.exists():
        try:
            with open(config_path, "r", encoding="utf-8") as f:
                loaded = yaml.safe_load(f)
                if isinstance(loaded, dict):
                    data = loaded
        except Exception:
            data = {}

    # Allow environment variable overrides
    sys_section = data.setdefault("system", {})
    if "ROVER_MODE" in os.environ:
        sys_section["mode"] = os.environ["ROVER_MODE"]

    if "mode" in sys_section:
        data["mode"] = sys_section["mode"]
    if "hardware_drive_authorized" in sys_section:
        data["hardware_drive_authorized"] = sys_section["hardware_drive_authorized"]

    net_section = data.setdefault("network", {})
    if "ROVER_HOST" in os.environ:
        net_section["backend_host"] = os.environ["ROVER_HOST"]
    if "ROVER_PORT" in os.environ:
        net_section["backend_port"] = int(os.environ["ROVER_PORT"])
    if "OPERATOR_TOKEN" in os.environ:
        net_section["operator_auth_token"] = os.environ["OPERATOR_TOKEN"]
    if "ROVER_TOKEN" in os.environ:
        net_section["rover_auth_token"] = os.environ["ROVER_TOKEN"]

    # In simulation mode, ensure dev timeouts are available for bench tests
    if sys_section.get("mode") == "SIMULATION":
        watchdogs = data.setdefault("watchdogs", {})
        if watchdogs.get("operator_heartbeat_timeout_ms") is None:
            watchdogs["operator_heartbeat_timeout_ms"] = 1000
        if watchdogs.get("pi_network_timeout_ms") is None:
            watchdogs["pi_network_timeout_ms"] = 1500
        if watchdogs.get("telemetry_staleness_threshold_ms") is None:
            watchdogs["telemetry_staleness_threshold_ms"] = 2500

    return SystemSettings(**data)


settings = load_settings()
