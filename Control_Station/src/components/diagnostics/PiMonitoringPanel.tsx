import React from "react";
import type { DeviceConnectionStatus, Pi5SystemMetrics } from "../../types/status";
import { StatusBadge } from "../common/StatusBadge";

interface PiMonitoringPanelProps {
  gatewayStatus: DeviceConnectionStatus;
  metrics?: Pi5SystemMetrics | null;
}

function safeNumber(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === "number") {
    return isNaN(val) ? null : val;
  }
  if (typeof val === "string") {
    const num = parseFloat(val);
    return isNaN(num) ? null : num;
  }
  return null;
}

function formatUptime(seconds?: unknown): string {
  const secNum = safeNumber(seconds);
  if (secNum === null || secNum < 0) return "--";
  const sec = Math.floor(secNum);
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export const PiMonitoringPanel: React.FC<PiMonitoringPanelProps> = ({
  gatewayStatus,
  metrics,
}) => {
  const isConnected = gatewayStatus === "CONNECTED";
  const isStale = gatewayStatus === "STALE";

  const cpuTempVal = safeNumber(metrics?.cpuTemp);
  const cpuUsageVal = safeNumber(metrics?.cpuUsage);
  const ramUsedVal = safeNumber(metrics?.ramUsedMb);
  const ramTotalVal = safeNumber(metrics?.ramTotalMb);
  const ramPercentVal = safeNumber(metrics?.ramPercent);
  const diskUsedVal = safeNumber(metrics?.diskUsedGb);
  const diskTotalVal = safeNumber(metrics?.diskTotalGb);
  const diskFreeVal = safeNumber(metrics?.diskFreeGb);
  const ageSecVal = safeNumber(metrics?.telemetryAgeSeconds);

  const tempColor =
    cpuTempVal === null
      ? "var(--text-muted)"
      : cpuTempVal > 75
      ? "#f85149"
      : cpuTempVal > 60
      ? "#e3b341"
      : "#3fb950";

  return (
    <div
      className="pi-monitoring-panel"
      style={{
        backgroundColor: "var(--bg-surface)",
        border: "1px solid var(--border-medium)",
        borderRadius: "8px",
        padding: "16px 20px",
        display: "flex",
        flexDirection: "column",
        gap: "12px",
      }}
    >
      {/* Header bar */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "10px",
          borderBottom: "1px solid var(--border-subtle)",
          paddingBottom: "10px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span
            style={{
              fontSize: "10px",
              fontWeight: 800,
              backgroundColor: "#161a1e",
              border: "1px solid #30363d",
              borderRadius: "4px",
              padding: "2px 8px",
              color: "#58a6ff",
              letterSpacing: "1px",
            }}
          >
            HOST TELEMETRY
          </span>
          <h3
            style={{
              margin: 0,
              fontSize: "13px",
              fontWeight: 700,
              letterSpacing: "1px",
              color: "var(--text-primary)",
            }}
          >
            RASPBERRY PI 5 SYSTEM MONITOR
          </h3>
          <span style={{ fontSize: "11px", color: "var(--text-secondary)", fontFamily: "var(--font-mono)" }}>
            Ubuntu 24.04 LTS &bull; Python 3.12.3 &bull; ws://10.42.0.136:8000/ws/rover
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <span
            style={{
              fontSize: "10px",
              fontWeight: 700,
              backgroundColor: "#162319",
              color: "#3fb950",
              border: "1px solid #238636",
              borderRadius: "4px",
              padding: "2px 8px",
            }}
          >
            ACTUATOR INTERLOCK: DEFAULT-DENY
          </span>
          <StatusBadge status={gatewayStatus} />
        </div>
      </div>

      {/* Grid of real Linux system metrics */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
          gap: "12px",
        }}
      >
        {/* Metric 1: CPU Temperature */}
        <div
          style={{
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "6px",
            padding: "10px 14px",
          }}
        >
          <div style={{ fontSize: "10px", color: "var(--text-secondary)", fontWeight: 600 }}>
            CPU TEMPERATURE
          </div>
          <div style={{ fontSize: "20px", fontWeight: 800, color: tempColor, marginTop: "2px" }}>
            {isConnected && cpuTempVal !== null ? `${cpuTempVal.toFixed(1)} °C` : "--"}
          </div>
          <div style={{ fontSize: "9px", color: "var(--text-muted)", marginTop: "2px" }}>
            {isConnected ? (cpuTempVal !== null && cpuTempVal > 75 ? "Warning: Hot" : "Thermal Zone 0 Nominal") : "Pi Offline"}
          </div>
        </div>

        {/* Metric 2: CPU Utilization */}
        <div
          style={{
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "6px",
            padding: "10px 14px",
          }}
        >
          <div style={{ fontSize: "10px", color: "var(--text-secondary)", fontWeight: 600 }}>
            CPU UTILIZATION
          </div>
          <div style={{ fontSize: "20px", fontWeight: 800, color: "#58a6ff", marginTop: "2px" }}>
            {isConnected && cpuUsageVal !== null ? `${cpuUsageVal.toFixed(1)} %` : "--"}
          </div>
          <div style={{ fontSize: "9px", color: "var(--text-muted)", marginTop: "2px" }}>
            /proc/stat Delta Sampling
          </div>
        </div>

        {/* Metric 3: RAM Memory */}
        <div
          style={{
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "6px",
            padding: "10px 14px",
          }}
        >
          <div style={{ fontSize: "10px", color: "var(--text-secondary)", fontWeight: 600 }}>
            MEMORY (RAM)
          </div>
          <div style={{ fontSize: "16px", fontWeight: 800, color: "#e6edf3", marginTop: "4px" }}>
            {isConnected && ramUsedVal !== null && ramTotalVal !== null
              ? `${Math.round(ramUsedVal)} / ${Math.round(ramTotalVal)} MB`
              : "--"}
          </div>
          <div style={{ fontSize: "9px", color: "#58a6ff", marginTop: "2px" }}>
            {isConnected && ramPercentVal !== null ? `${Math.round(ramPercentVal)}% Used` : "--"}
          </div>
        </div>

        {/* Metric 4: Disk Storage */}
        <div
          style={{
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "6px",
            padding: "10px 14px",
          }}
        >
          <div style={{ fontSize: "10px", color: "var(--text-secondary)", fontWeight: 600 }}>
            DISK STORAGE (/)
          </div>
          <div style={{ fontSize: "16px", fontWeight: 800, color: "#e6edf3", marginTop: "4px" }}>
            {isConnected && diskUsedVal !== null && diskTotalVal !== null
              ? `${diskUsedVal.toFixed(1)} / ${diskTotalVal.toFixed(1)} GB`
              : "--"}
          </div>
          <div style={{ fontSize: "9px", color: "#58a6ff", marginTop: "2px" }}>
            {isConnected && diskFreeVal !== null ? `${diskFreeVal.toFixed(1)} GB Free` : "--"}
          </div>
        </div>

        {/* Metric 5: System Uptime */}
        <div
          style={{
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "6px",
            padding: "10px 14px",
          }}
        >
          <div style={{ fontSize: "10px", color: "var(--text-secondary)", fontWeight: 600 }}>
            SYSTEM UPTIME
          </div>
          <div style={{ fontSize: "16px", fontWeight: 800, color: "#3fb950", marginTop: "4px" }}>
            {isConnected ? formatUptime(metrics?.uptimeSeconds) : "--"}
          </div>
          <div style={{ fontSize: "9px", color: "var(--text-muted)", marginTop: "2px" }}>
            /proc/uptime
          </div>
        </div>

        {/* Metric 6: Software Health & Latency */}
        <div
          style={{
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "6px",
            padding: "10px 14px",
          }}
        >
          <div style={{ fontSize: "10px", color: "var(--text-secondary)", fontWeight: 600 }}>
            GATEWAY HEALTH & AGE
          </div>
          <div style={{ fontSize: "16px", fontWeight: 800, color: isConnected ? "#3fb950" : isStale ? "#e3b341" : "#8b949e", marginTop: "4px" }}>
            {isConnected ? "HEALTHY" : isStale ? "STALE" : "OFFLINE"}
          </div>
          <div style={{ fontSize: "9px", color: "var(--text-muted)", marginTop: "2px" }}>
            {isConnected && ageSecVal !== null
              ? `Age: ${ageSecVal.toFixed(1)}s`
              : isConnected
              ? "Live Heartbeat"
              : "Awaiting Client"}
          </div>
        </div>
      </div>
    </div>
  );
};
