import React from "react";
import type { SystemStatus } from "../../types/status";
import { StatusBadge } from "./StatusBadge";

interface HeaderProps {
  overallStatus: SystemStatus;
}

export const Header: React.FC<HeaderProps> = ({ overallStatus }) => {
  return (
    <header className="header-bar compact-header">
      <div className="header-brand">
        <div className="brand-logo">R</div>
        <div className="brand-text">
          <h1>ROVER CONTROL STATION</h1>
          <p className="subtext">OPERATOR CONTROL INTERFACE</p>
        </div>
      </div>

      <div className="header-status-area">
        <span className="header-label">OVERALL CONNECTION</span>
        <StatusBadge status={overallStatus} size="medium" />
      </div>
    </header>
  );
};
