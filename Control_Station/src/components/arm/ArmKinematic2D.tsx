import React, { useEffect, useRef, useState } from "react";
import type { ArmAction } from "./ArmControl";

interface ArmKinematic2DProps {
  a1Action: ArmAction;
  a2Action: ArmAction;
  a3Action: ArmAction;
  isConnected?: boolean;
  hasFault?: boolean;
  compact?: boolean;
}

const STROKE_SPEED_PER_SEC = 1 / 9.0; // smooth responsive stroke visualization

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export const ArmKinematic2D: React.FC<ArmKinematic2DProps> = ({
  a1Action,
  a2Action,
  a3Action,
  isConnected = false,
  hasFault = false,
  compact = false,
}) => {
  const [ext, setExt] = useState({ a1: 0.48, a2: 0.52, a3: 0.36 });

  const actionsRef = useRef({ a1: a1Action, a2: a2Action, a3: a3Action });
  useEffect(() => {
    actionsRef.current = { a1: a1Action, a2: a2Action, a3: a3Action };
  }, [a1Action, a2Action, a3Action]);

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const acts = actionsRef.current;
      if (acts.a1 !== "STOP" || acts.a2 !== "STOP" || acts.a3 !== "STOP") {
        setExt((prev) => {
          const nextA1 =
            acts.a1 === "EXTEND"
              ? clamp01(prev.a1 + dt * STROKE_SPEED_PER_SEC)
              : acts.a1 === "RETRACT"
              ? clamp01(prev.a1 - dt * STROKE_SPEED_PER_SEC)
              : prev.a1;

          const nextA2 =
            acts.a2 === "EXTEND"
              ? clamp01(prev.a2 + dt * STROKE_SPEED_PER_SEC)
              : acts.a2 === "RETRACT"
              ? clamp01(prev.a2 - dt * STROKE_SPEED_PER_SEC)
              : prev.a2;

          const nextA3 =
            acts.a3 === "EXTEND"
              ? clamp01(prev.a3 + dt * STROKE_SPEED_PER_SEC)
              : acts.a3 === "RETRACT"
              ? clamp01(prev.a3 - dt * STROKE_SPEED_PER_SEC)
              : prev.a3;

          if (nextA1 === prev.a1 && nextA2 === prev.a2 && nextA3 === prev.a3) {
            return prev;
          }
          return { a1: nextA1, a2: nextA2, a3: nextA3 };
        });
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  // 2D Forward Kinematics in SVG (Y points down)
  const baseX = 72;
  const baseY = 152;
  const L1 = 104; // Main boom
  const L2 = 88;  // Forearm

  // Boom angle (-14° lowered -> -66° raised)
  const theta1Deg = -14 - ext.a1 * 52;
  const theta1 = (theta1Deg * Math.PI) / 180;

  const elbowX = baseX + Math.cos(theta1) * L1;
  const elbowY = baseY + Math.sin(theta1) * L1;

  // Forearm absolute angle (+128° tucked -> +32° extended relative to boom)
  const theta2RelDeg = 128 - ext.a2 * 96;
  const theta2 = theta1 + (theta2RelDeg * Math.PI) / 180;

  const wristX = elbowX + Math.cos(theta2) * L2;
  const wristY = elbowY + Math.sin(theta2) * L2;

  // Bucket curl relative to forearm
  const theta3RelDeg = 95 - ext.a3 * 110;
  const theta3 = theta2 + (theta3RelDeg * Math.PI) / 180;

  // Linear actuator attachment geometry
  const a1Mount = { x: 46, y: 186 };
  const a1Lug = {
    x: baseX + Math.cos(theta1 + 0.14) * 56,
    y: baseY + Math.sin(theta1 + 0.14) * 56,
  };

  const a2Mount = {
    x: baseX + Math.cos(theta1 - 0.18) * 38,
    y: baseY + Math.sin(theta1 - 0.18) * 38,
  };
  const a2Lug = {
    x: elbowX - Math.cos(theta2) * 20,
    y: elbowY - Math.sin(theta2) * 20,
  };

  const a3Mount = {
    x: elbowX + Math.cos(theta2 - 0.2) * 32,
    y: elbowY + Math.sin(theta2 - 0.2) * 32,
  };
  const a3Lug = {
    x: wristX + Math.cos(theta3 - 1.1) * 18,
    y: wristY + Math.sin(theta3 - 1.1) * 18,
  };

  const renderActuatorPiston = (
    p1: { x: number; y: number },
    p2: { x: number; y: number },
    action: ArmAction
  ) => {
    const mx = p1.x + (p2.x - p1.x) * 0.56;
    const my = p1.y + (p2.y - p1.y) * 0.56;
    const activeColor =
      action === "EXTEND" ? "#22c55e" : action === "RETRACT" ? "#ffffff" : "#71717a";

    return (
      <g>
        {/* Outer Cylinder Barrel */}
        <line
          x1={p1.x}
          y1={p1.y}
          x2={mx}
          y2={my}
          stroke={action !== "STOP" ? activeColor : "#3f3f46"}
          strokeWidth="6.5"
          strokeLinecap="round"
        />
        {/* Extending Chrome Rod */}
        <line
          x1={mx}
          y1={my}
          x2={p2.x}
          y2={p2.y}
          stroke={action !== "STOP" ? "#ffffff" : "#a1a1aa"}
          strokeWidth="3"
          strokeLinecap="round"
        />
        <circle cx={p1.x} cy={p1.y} r="3" fill="#e4e4e7" />
        <circle cx={p2.x} cy={p2.y} r="3" fill="#e4e4e7" />
      </g>
    );
  };

  // Bucket vertices relative to wrist (0,0)
  const bScale = 1;
  const rotBucket = (lx: number, ly: number) => ({
    x: wristX + (lx * Math.cos(theta3) - ly * Math.sin(theta3)) * bScale,
    y: wristY + (lx * Math.sin(theta3) + ly * Math.cos(theta3)) * bScale,
  });
  const b0 = rotBucket(0, -6);
  const b1 = rotBucket(26, -10);
  const b2 = rotBucket(34, 10);
  const b3 = rotBucket(16, 20);
  const b4 = rotBucket(-4, 12);

  const badgeTone = (action: ArmAction) => {
    if (hasFault) return "#ef4444";
    if (action === "EXTEND") return "#22c55e";
    if (action === "RETRACT") return "#ffffff";
    return isConnected ? "#a1a1aa" : "#ef4444";
  };

  return (
    <div className={`arm-2d-card ${compact ? "is-compact" : ""}`}>
      <div className="arm-2d-viewport">
        <svg viewBox="0 0 320 215" className="arm-2d-svg" role="img" aria-label="2D Robotic Arm State">
          <defs>
            <pattern id="arm-grid" width="20" height="20" patternUnits="userSpaceOnUse">
              <path d="M 20 0 L 0 0 0 20" fill="none" stroke="rgba(255,255,255,0.045)" strokeWidth="0.8" />
            </pattern>
          </defs>

          <rect width="320" height="215" fill="url(#arm-grid)" />

          {/* Ground Datum */}
          <line x1="10" y1="194" x2="310" y2="194" stroke="#27272c" strokeWidth="1.5" strokeDasharray="5 3" />

          {/* Rover Chassis Mount Base */}
          <path d="M 18 194 L 18 148 L 84 148 L 96 194 Z" fill="#141418" stroke="#52525b" strokeWidth="1.5" />
          <rect x="26" y="156" width="38" height="26" rx="3" fill="#1c1c22" stroke="#3f3f46" strokeWidth="1" />

          {/* Actuator Cylinders */}
          {renderActuatorPiston(a1Mount, a1Lug, a1Action)}
          {renderActuatorPiston(a2Mount, a2Lug, a2Action)}
          {renderActuatorPiston(a3Mount, a3Lug, a3Action)}

          {/* Main Boom Channel (A1) */}
          <line
            x1={baseX}
            y1={baseY}
            x2={elbowX}
            y2={elbowY}
            stroke={a1Action !== "STOP" ? "#ffffff" : "#d4d4d8"}
            strokeWidth="11"
            strokeLinecap="round"
          />
          <line x1={baseX} y1={baseY} x2={elbowX} y2={elbowY} stroke="#18181c" strokeWidth="5" strokeLinecap="round" />

          {/* Forearm Channel (A2) */}
          <line
            x1={elbowX}
            y1={elbowY}
            x2={wristX}
            y2={wristY}
            stroke={a2Action !== "STOP" ? "#ffffff" : "#a1a1aa"}
            strokeWidth="8.5"
            strokeLinecap="round"
          />
          <line x1={elbowX} y1={elbowY} x2={wristX} y2={wristY} stroke="#141418" strokeWidth="3.8" strokeLinecap="round" />

          {/* Toothed Excavation Bucket (A3) */}
          <polygon
            points={`${b0.x},${b0.y} ${b1.x},${b1.y} ${b2.x},${b2.y} ${b3.x},${b3.y} ${b4.x},${b4.y}`}
            fill="#1f1f26"
            stroke={a3Action !== "STOP" ? "#22c55e" : "#ffffff"}
            strokeWidth="2"
            strokeLinejoin="round"
          />

          {/* Articulated Joint Pins */}
          <circle cx={baseX} cy={baseY} r="6.5" fill="#09090b" stroke={a1Action !== "STOP" ? "#22c55e" : "#ffffff"} strokeWidth="2.2" />
          <circle cx={elbowX} cy={elbowY} r="5.5" fill="#09090b" stroke={a2Action !== "STOP" ? "#22c55e" : "#ffffff"} strokeWidth="2" />
          <circle cx={wristX} cy={wristY} r="4.8" fill="#09090b" stroke={a3Action !== "STOP" ? "#22c55e" : "#ffffff"} strokeWidth="2" />
        </svg>
      </div>

      {/* Live Actuator Readouts */}
      <div className="arm-2d-telemetry font-mono">
        <span>
          A1 <strong style={{ color: badgeTone(a1Action) }}>{Math.round(ext.a1 * 100)}%</strong>
        </span>
        <span>
          A2 <strong style={{ color: badgeTone(a2Action) }}>{Math.round(ext.a2 * 100)}%</strong>
        </span>
        <span>
          A3 <strong style={{ color: badgeTone(a3Action) }}>{Math.round(ext.a3 * 100)}%</strong>
        </span>
      </div>
    </div>
  );
};
