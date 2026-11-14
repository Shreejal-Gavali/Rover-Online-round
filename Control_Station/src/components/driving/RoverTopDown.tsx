import React from "react";

export const RoverTopDown: React.FC = () => {
  return (
    <div className="rover-top-down-container">
      <div className="schematic-header">
        <span className="schematic-title">CHASSIS ORIENTATION REFERENCE</span>
        <span className="schematic-tag">TOP-DOWN</span>
      </div>

      <div className="rover-canvas-wrapper">
        <svg
          className="rover-svg"
          viewBox="0 0 320 320"
          role="img"
          aria-label="Top-down structural diagram of the rover chassis"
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
          <rect width="320" height="320" fill="url(#rover-grid)" />

          {/* Reference coordinate axes */}
          <line x1="160" y1="20" x2="160" y2="300" stroke="#252b31" strokeDasharray="3 3" />
          <line x1="20" y1="160" x2="300" y2="160" stroke="#252b31" strokeDasharray="3 3" />

          {/* Front Direction Indicator */}
          <g transform="translate(160, 42)">
            <polygon points="0,-12 -8,4 8,4" fill="#6c7784" />
            <text x="0" y="16" fill="#88939e" fontSize="9" textAnchor="middle" letterSpacing="1">
              FORWARD
            </text>
          </g>

          {/* Suspension / Axle struts */}
          {/* Front axle */}
          <line x1="75" y1="95" x2="245" y2="95" stroke="#3d454f" strokeWidth="4" />
          {/* Rear axle */}
          <line x1="75" y1="225" x2="245" y2="225" stroke="#3d454f" strokeWidth="4" />

          {/* 4 Wheels (Drive Units) */}
          {/* Front-Left Wheel */}
          <rect x="50" y="70" width="28" height="50" rx="4" fill="#262c33" stroke="#505a66" strokeWidth="2" />
          <text x="64" y="99" fill="#88939e" fontSize="8" textAnchor="middle">FL</text>

          {/* Front-Right Wheel */}
          <rect x="242" y="70" width="28" height="50" rx="4" fill="#262c33" stroke="#505a66" strokeWidth="2" />
          <text x="256" y="99" fill="#88939e" fontSize="8" textAnchor="middle">FR</text>

          {/* Rear-Left Wheel */}
          <rect x="50" y="200" width="28" height="50" rx="4" fill="#262c33" stroke="#505a66" strokeWidth="2" />
          <text x="64" y="229" fill="#88939e" fontSize="8" textAnchor="middle">RL</text>

          {/* Rear-Right Wheel */}
          <rect x="242" y="200" width="28" height="50" rx="4" fill="#262c33" stroke="#505a66" strokeWidth="2" />
          <text x="256" y="229" fill="#88939e" fontSize="8" textAnchor="middle">RR</text>

          {/* Main Chassis Body */}
          <rect
            x="95"
            y="75"
            width="130"
            height="170"
            rx="8"
            fill="#161a1e"
            stroke="#5c6775"
            strokeWidth="2"
          />

          {/* Electronics bay outline */}
          <rect
            x="110"
            y="110"
            width="100"
            height="100"
            rx="4"
            fill="#1c2127"
            stroke="#3a424c"
            strokeWidth="1"
            strokeDasharray="4 2"
          />
          <text x="160" y="145" fill="#6f7a87" fontSize="9" textAnchor="middle" letterSpacing="0.8">
            ELECTRONICS BAY
          </text>
          <text x="160" y="160" fill="#4d5560" fontSize="8" textAnchor="middle">
            (RPI 5 / ESP32 SERIAL)
          </text>
        </svg>
      </div>
    </div>
  );
};
