import React from "react";
import type { SystemStatus, ControlAuthorityStatus, DeviceConnectionStatus } from "../../types/status";

interface StatusBadgeProps {
  status: SystemStatus | ControlAuthorityStatus | DeviceConnectionStatus;
  label?: string;
  size?: "small" | "medium";
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  status,
  label,
  size = "small",
}) => {
  const displayLabel = label || status;
  const statusClass = `status-badge status-${status.toLowerCase()} size-${size}`;

  return (
    <span className={statusClass}>
      <span className="status-dot" />
      <span className="status-text">{displayLabel}</span>
    </span>
  );
};
