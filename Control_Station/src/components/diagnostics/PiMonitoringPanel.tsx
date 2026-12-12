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
      ? "#ef4444"
      : cpuTempVal > 60
      ? "#d4d4d8"
      : "#ffffff";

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
        <h3
          style={{
            margin: 0,
            fontSize: "13px",
            fontWeight: 700,
            letterSpacing: "1px",
            color: "var(--text-primary)",
          }}
        >
          RASPBERRY PI 5 HOST
        </h3>

        <StatusBadge status={gatewayStatus} />
      </div>

      {/* Grid of real Linux system metrics */}
      <div className="pi-metrics-grid">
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
            CPU TEMP
          </div>
          <div className="font-mono" style={{ fontSize: "20px", fontWeight: 700, color: tempColor, marginTop: "2px" }}>
            {isConnected && cpuTempVal !== null ? `${cpuTempVal.toFixed(1)} °C` : "--"}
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
            CPU LOAD
          </div>
          <div className="font-mono" style={{ fontSize: "20px", fontWeight: 700, color: "#ffffff", marginTop: "2px" }}>
            {isConnected && cpuUsageVal !== null ? `${cpuUsageVal.toFixed(1)} %` : "--"}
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
            MEMORY
          </div>
          <div className="font-mono" style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-primary)", marginTop: "4px" }}>
            {isConnected && ramUsedVal !== null && ramTotalVal !== null
              ? `${Math.round(ramUsedVal)} / ${Math.round(ramTotalVal)} MB`
              : "--"}
          </div>
          <div className="font-mono" style={{ fontSize: "10px", color: "#a1a1aa", marginTop: "2px" }}>
            {isConnected && ramPercentVal !== null ? `${Math.round(ramPercentVal)}%` : "--"}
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
            DISK
          </div>
          <div className="font-mono" style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-primary)", marginTop: "4px" }}>
            {isConnected && diskUsedVal !== null && diskTotalVal !== null
              ? `${diskUsedVal.toFixed(1)} / ${diskTotalVal.toFixed(1)} GB`
              : "--"}
          </div>
          <div className="font-mono" style={{ fontSize: "10px", color: "#a1a1aa", marginTop: "2px" }}>
            {isConnected && diskFreeVal !== null ? `${diskFreeVal.toFixed(1)} GB free` : "--"}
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
            UPTIME
          </div>
          <div className="font-mono" style={{ fontSize: "16px", fontWeight: 700, color: "#ffffff", marginTop: "4px" }}>
            {isConnected ? formatUptime(metrics?.uptimeSeconds) : "--"}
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
            LINK HEALTH
          </div>
          <div className="font-mono" style={{ fontSize: "16px", fontWeight: 700, color: isConnected ? "#22c55e" : isStale ? "#d4d4d8" : "#ef4444", marginTop: "4px" }}>
            {isConnected ? "HEALTHY" : isStale ? "STALE" : "OFFLINE"}
          </div>
          <div className="font-mono" style={{ fontSize: "10px", color: "var(--text-muted)", marginTop: "2px" }}>
            {isConnected && ageSecVal !== null ? `${ageSecVal.toFixed(1)}s` : isConnected ? "LIVE" : "--"}
          </div>
        </div>
      </div>
    </div>
  );
};
