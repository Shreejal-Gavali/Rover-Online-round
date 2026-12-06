import React from "react";
import type { DeviceConnectionStatus } from "../../types/status";

export interface RoverWheelMetrics {
  fl?: number;
  fr?: number;
  ml?: number;
  mr?: number;
  rl?: number;
  rr?: number;
}

interface RoverTopDownProps {
  wheelRpms?: RoverWheelMetrics;
  wheelEncoders?: Record<string, number | undefined>;
  wheelStates?: Record<string, string | undefined>;
  speed?: number;
  activeDirection?: string | null;
  esp32LocomotionStatus?: DeviceConnectionStatus;
  leftPower?: number;
  rightPower?: number;
  steerAngleDeg?: number;
  steerLimitDeg?: number;
}

export const RoverTopDown: React.FC<RoverTopDownProps> = ({
  wheelRpms,
  wheelEncoders: _wheelEncoders,
  wheelStates,
  speed: _speed,
  activeDirection,
  esp32LocomotionStatus = "DISCONNECTED",
  leftPower = 0,
  rightPower = 0,
  steerAngleDeg = 0,
  steerLimitDeg = 45,
}) => {
  const isConnected = esp32LocomotionStatus === "CONNECTED";
  // Visual front-wheel tilt capped at +/- 45 deg so SVG remains readable even when testing 90/180 deg limits
  const visualWheelTilt = Math.max(-45, Math.min(45, steerAngleDeg * 0.5));

  const getSidePower = (wheelName: string) => {
    const key = wheelName.toLowerCase();
    return key.endsWith("l") ? leftPower : rightPower;
  };

  const getWheelFill = (wheelName: string) => {
    const key = wheelName.toLowerCase();
    const st = wheelStates?.[key];
    if (st === "FAULT") return "#3a1619";

    const pwr = getSidePower(wheelName);
    if (pwr > 0.5) return "#1f3b2d";     // Fast Forward (green)
    if (pwr > 0.01) return "#142a46";    // Slow Forward (blue - inner curve)
    if (pwr < -0.01) return "#3b2a10";   // Reverse (amber)
    if (st === "RUNNING" || activeDirection) return "#1f3b2d";
    return "#262c33";
  };

  const getWheelStroke = (wheelName: string) => {
    const key = wheelName.toLowerCase();
    const st = wheelStates?.[key];
    if (st === "FAULT") return "#f85149";

    const pwr = getSidePower(wheelName);
    if (pwr > 0.5) return "#3fb950";     // Fast Forward
    if (pwr > 0.01) return "#58a6ff";    // Slow Forward
    if (pwr < -0.01) return "#d29922";   // Reverse
    if (st === "RUNNING" || activeDirection) return "#3fb950";
    return "#505a66";
  };

  return (
    <div className="rover-top-down-container">
      <div className="schematic-header">
        <span className="schematic-title">CHASSIS ORIENTATION REFERENCE (6-WHEEL ROCKER-BOGIE)</span>
        <span className="schematic-tag">TOP-DOWN</span>
      </div>

      <div className="rover-canvas-wrapper">
        <svg
          className="rover-svg"
          viewBox="0 0 340 330"
          role="img"
          aria-label="Top-down structural diagram of the 6-wheel rocker-bogie rover chassis"
        >
          <defs>
            <pattern
              id="rover-grid"
              width="20"
              height="20"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 20 0 L 0 0 0 20"
                fill="none"
                stroke="#1f2429"
                strokeWidth="0.8"
              />
            </pattern>
          </defs>

          {/* Blueprint background grid */}
          <rect width="340" height="330" fill="url(#rover-grid)" />

          {/* Reference coordinate axes */}
          <line x1="170" y1="15" x2="170" y2="315" stroke="#252b31" strokeDasharray="3 3" />
          <line x1="15" y1="165" x2="325" y2="165" stroke="#252b31" strokeDasharray="3 3" />

          {/* Forward Direction Indicator */}
          <g transform="translate(170, 32)">
            <polygon points="0,-10 -7,4 7,4" fill="#58a6ff" />
            <text x="0" y="15" fill="#88939e" fontSize="9" textAnchor="middle" letterSpacing="1">
              FORWARD
            </text>
          </g>

          {/* Rocker-Bogie Suspension Linkages (Left Side) */}
          <line x1="60" y1="65" x2="85" y2="155" stroke="#3d454f" strokeWidth="4" />
          <line x1="85" y1="155" x2="60" y2="160" stroke="#485361" strokeWidth="3" />
          <line x1="60" y1="160" x2="60" y2="255" stroke="#3d454f" strokeWidth="4" />
          <circle cx="85" cy="155" r="5" fill="#2d333b" stroke="#58a6ff" strokeWidth="1.5" />

          {/* Rocker-Bogie Suspension Linkages (Right Side) */}
          <line x1="280" y1="65" x2="255" y2="155" stroke="#3d454f" strokeWidth="4" />
          <line x1="255" y1="155" x2="280" y2="160" stroke="#485361" strokeWidth="3" />
          <line x1="280" y1="160" x2="280" y2="255" stroke="#3d454f" strokeWidth="4" />
          <circle cx="255" cy="155" r="5" fill="#2d333b" stroke="#58a6ff" strokeWidth="1.5" />

          {/* Transverse Crossbar & Differential Bar */}
          <line x1="85" y1="155" x2="255" y2="155" stroke="#2d333b" strokeWidth="3" strokeDasharray="4 2" />

          {/* 6 Drive Wheels */}
          {/* 1. Front-Left (FL) - Steered by Front Servo */}
          <g transform={`rotate(${visualWheelTilt}, 59, 65)`}>
            <rect
              x="45"
              y="42"
              width="28"
              height="46"
              rx="4"
              fill={getWheelFill("FL")}
              stroke={getWheelStroke("FL")}
              strokeWidth="2"
            />
            <text x="59" y="69" fill="#e6edf3" fontSize="8" fontWeight="bold" textAnchor="middle">FL</text>
          </g>
          {wheelRpms?.fl !== undefined && (
            <text x="36" y="69" fill="#58a6ff" fontSize="7" textAnchor="end">{wheelRpms.fl} rpm</text>
          )}

          {/* 2. Middle-Left (ML) */}
          <rect
            x="45"
            y="137"
            width="28"
            height="46"
            rx="4"
            fill={getWheelFill("ML")}
            stroke={getWheelStroke("ML")}
            strokeWidth="2"
          />
          <text x="59" y="164" fill="#e6edf3" fontSize="8" fontWeight="bold" textAnchor="middle">ML</text>
          {wheelRpms?.ml !== undefined && (
            <text x="36" y="164" fill="#58a6ff" fontSize="7" textAnchor="end">{wheelRpms.ml} rpm</text>
          )}

          {/* 3. Rear-Left (RL) */}
          <rect
            x="45"
            y="232"
            width="28"
            height="46"
            rx="4"
            fill={getWheelFill("RL")}
            stroke={getWheelStroke("RL")}
            strokeWidth="2"
          />
          <text x="59" y="259" fill="#e6edf3" fontSize="8" fontWeight="bold" textAnchor="middle">RL</text>
          {wheelRpms?.rl !== undefined && (
            <text x="36" y="259" fill="#58a6ff" fontSize="7" textAnchor="end">{wheelRpms.rl} rpm</text>
          )}

          {/* 4. Front-Right (FR) - Steered by Front Servo */}
          <g transform={`rotate(${visualWheelTilt}, 281, 65)`}>
            <rect
              x="267"
              y="42"
              width="28"
              height="46"
              rx="4"
              fill={getWheelFill("FR")}
              stroke={getWheelStroke("FR")}
              strokeWidth="2"
            />
            <text x="281" y="69" fill="#e6edf3" fontSize="8" fontWeight="bold" textAnchor="middle">FR</text>
          </g>
          {wheelRpms?.fr !== undefined && (
            <text x="303" y="69" fill="#58a6ff" fontSize="7" textAnchor="start">{wheelRpms.fr} rpm</text>
          )}

          {/* 5. Middle-Right (MR) */}
          <rect
            x="267"
            y="137"
            width="28"
            height="46"
            rx="4"
            fill={getWheelFill("MR")}
            stroke={getWheelStroke("MR")}
            strokeWidth="2"
          />
          <text x="281" y="164" fill="#e6edf3" fontSize="8" fontWeight="bold" textAnchor="middle">MR</text>
          {wheelRpms?.mr !== undefined && (
            <text x="303" y="164" fill="#58a6ff" fontSize="7" textAnchor="start">{wheelRpms.mr} rpm</text>
          )}

          {/* 6. Rear-Right (RR) */}
          <rect
            x="267"
            y="232"
            width="28"
            height="46"
            rx="4"
            fill={getWheelFill("RR")}
            stroke={getWheelStroke("RR")}
            strokeWidth="2"
          />
          <text x="281" y="259" fill="#e6edf3" fontSize="8" fontWeight="bold" textAnchor="middle">RR</text>
          {wheelRpms?.rr !== undefined && (
            <text x="303" y="259" fill="#58a6ff" fontSize="7" textAnchor="start">{wheelRpms.rr} rpm</text>
          )}

          {/* Main Chassis Body */}
          <rect
            x="105"
            y="70"
            width="130"
            height="180"
            rx="8"
            fill="#161a1e"
            stroke="#5c6775"
            strokeWidth="2"
          />

          {/* Electronics bay outline */}
          <rect
            x="118"
            y="105"
            width="104"
            height="110"
            rx="4"
            fill="#1c2127"
            stroke="#3a424c"
            strokeWidth="1"
            strokeDasharray="4 2"
          />
          <text x="170" y="140" fill="#6f7a87" fontSize="9" fontWeight="bold" textAnchor="middle" letterSpacing="0.8">
            ELECTRONICS BAY
          </text>
          <text x="170" y="155" fill="#4d5560" fontSize="8" textAnchor="middle">
            (PI 5 + ESP32-6M)
          </text>
          <text
            x="170"
            y="185"
            fill={isConnected ? "#3fb950" : "#8b949e"}
            fontSize="8.5"
            fontWeight="bold"
            textAnchor="middle"
          >
            {isConnected ? "6 MOTORS: READY" : "MOTORS: NOT CONNECTED"}
          </text>

          {/* Front Differential Steering Linkage + Single Front Servo (rendered above chassis front edge) */}
          <line
            x1="73"
            y1="65"
            x2="267"
            y2="65"
            stroke={steerAngleDeg !== 0 ? "#58a6ff" : "#3d454f"}
            strokeWidth="2.5"
            strokeDasharray="4 2"
          />
          <circle
            cx="170"
            cy="65"
            r="8"
            fill="#161b22"
            stroke={steerAngleDeg !== 0 ? "#3fb950" : "#58a6ff"}
            strokeWidth="2"
          />
          <line
            x1="170"
            y1="65"
            x2={170 + Math.sin((visualWheelTilt * Math.PI) / 180) * 11}
            y2={65 - Math.cos((visualWheelTilt * Math.PI) / 180) * 11}
            stroke={steerAngleDeg !== 0 ? "#3fb950" : "#58a6ff"}
            strokeWidth="2"
            strokeLinecap="round"
          />
          <text
            x="170"
            y="91"
            fill={steerAngleDeg !== 0 ? "#3fb950" : "#8b949e"}
            fontSize="7.5"
            fontWeight="bold"
            textAnchor="middle"
          >
            {`SERVO: ${steerAngleDeg > 0 ? `+${steerAngleDeg}` : steerAngleDeg}° (MAX ±${steerLimitDeg}°)`}
          </text>
        </svg>
      </div>
    </div>
  );
};
