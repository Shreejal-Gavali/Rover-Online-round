import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  resolveDriveCommand,
  type DriveIntent,
  type DriveMix,
} from "../../hooks/useKeyboardDrive";

interface WasdIndicatorProps {
  activeKeys: string[];
  activeMix?: DriveMix;
  isArmed?: boolean;
  speedLimit?: number;
  steeringLimit?: number;
  onSendDriveIntent?: (
    intent: DriveIntent,
    throttle?: number,
    mix?: {
      linearThrottle?: number;
      angularThrottle?: number;
      steeringAngleDeg?: number;
      steeringLimitDeg?: number;
    }
  ) => void;
  onHoldMixChange?: (mix: DriveMix | null) => void;
}

export const WasdIndicator: React.FC<WasdIndicatorProps> = ({
  activeKeys,
  activeMix,
  isArmed = false,
  speedLimit = 0.8,
  steeringLimit = 45,
  onSendDriveIntent,
  onHoldMixChange,
}) => {
  const [heldKey, setHeldKey] = useState<string | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const isArmedRef = useRef(isArmed);
  isArmedRef.current = isArmed;

  const speedLimitRef = useRef(speedLimit);
  speedLimitRef.current = speedLimit;

  const steeringLimitRef = useRef(steeringLimit);
  steeringLimitRef.current = steeringLimit;

  const onSendDriveIntentRef = useRef(onSendDriveIntent);
  onSendDriveIntentRef.current = onSendDriveIntent;

  const onHoldMixChangeRef = useRef(onHoldMixChange);
  onHoldMixChangeRef.current = onHoldMixChange;

  const stopDriving = useCallback(() => {
    if (holdTimerRef.current) {
      clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (isArmedRef.current && onSendDriveIntentRef.current) {
      onSendDriveIntentRef.current("STOP", speedLimitRef.current, {
        linearThrottle: 0,
        angularThrottle: 0,
        steeringAngleDeg: 0,
        steeringLimitDeg: steeringLimitRef.current,
      });
    }
    setHeldKey(null);
    onHoldMixChangeRef.current?.(null);
  }, []);

  const startDriving = useCallback((key: "w" | "a" | "s" | "d") => {
    if (!isArmedRef.current || !onSendDriveIntentRef.current) return;
    setHeldKey(key);

    const dispatchNow = () => {
      const spd = speedLimitRef.current;
      const steerLim = steeringLimitRef.current;
      const { intent, mix } = resolveDriveCommand([key], spd, steerLim);
      onHoldMixChangeRef.current?.(mix);
      onSendDriveIntentRef.current?.(intent, spd, {
        ...mix,
        steeringLimitDeg: steerLim,
      });
    };

    dispatchNow();

    if (holdTimerRef.current) clearInterval(holdTimerRef.current);
    holdTimerRef.current = setInterval(() => {
      if (isArmedRef.current && onSendDriveIntentRef.current) {
        dispatchNow();
      }
    }, 150);
  }, []);

  const handlePointerDown = (key: "w" | "a" | "s" | "d", e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isArmedRef.current) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Fallback
    }
    startDriving(key);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Fallback
    }
    stopDriving();
  };

  useEffect(() => {
    if (!isArmed && heldKey) {
      stopDriving();
    }
  }, [isArmed, heldKey, stopDriving]);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current) clearInterval(holdTimerRef.current);
    };
  }, []);

  const isKeyActive = (key: string) => activeKeys.includes(key) || heldKey === key;

  const currentLabel = heldKey
    ? resolveDriveCommand([heldKey as "w" | "a" | "s" | "d"], speedLimit, steeringLimit).mix.label
    : activeKeys.length > 0
    ? activeMix?.label || activeKeys.map((k) => k.toUpperCase()).join("+")
    : null;

  return (
    <div className="wasd-indicator-panel">
      <div className="wasd-header">
        <span className="panel-sub-label">KEYBOARD TELEOPERATION (WASD)</span>
        {isArmed ? (
          <span
            className="pill active"
            style={{
              backgroundColor: "#163a23",
              color: "#3fb950",
              border: "1px solid #238636",
            }}
          >
            TRANSMISSION ACTIVE
          </span>
        ) : (
          <span className="pill locked">TRANSMISSION INHIBITED (DISARMED)</span>
        )}
      </div>

      <div className="wasd-layout">
        {/* Top Row: W */}
        <div className="wasd-row top-row">
          <div
            role="button"
            tabIndex={0}
            onPointerDown={(e) => handlePointerDown("w", e)}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onContextMenu={(e) => e.preventDefault()}
            style={{ userSelect: "none", touchAction: "none" }}
            className={`wasd-key ${isKeyActive("w") ? "active" : ""} ${!isArmed ? "disabled" : ""}`}
            title={isArmed ? "Hold W (or W+A / W+D for gentle turns)" : "Arm rover to enable"}
          >
            <span className="key-char">W</span>
            <span className="key-direction">FWD</span>
          </div>
        </div>

        {/* Bottom Row: A, S, D */}
        <div className="wasd-row bottom-row">
          <div
            role="button"
            tabIndex={0}
            onPointerDown={(e) => handlePointerDown("a", e)}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onContextMenu={(e) => e.preventDefault()}
            style={{ userSelect: "none", touchAction: "none" }}
            className={`wasd-key ${isKeyActive("a") ? "active" : ""} ${!isArmed ? "disabled" : ""}`}
            title={isArmed ? "Hold A to Pivot Left (Left=STOP, Right=FWD)" : "Arm rover to enable"}
          >
            <span className="key-char">A</span>
            <span className="key-direction">LEFT</span>
          </div>

          <div
            role="button"
            tabIndex={0}
            onPointerDown={(e) => handlePointerDown("s", e)}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onContextMenu={(e) => e.preventDefault()}
            style={{ userSelect: "none", touchAction: "none" }}
            className={`wasd-key ${isKeyActive("s") ? "active" : ""} ${!isArmed ? "disabled" : ""}`}
            title={isArmed ? "Hold S to Drive Reverse" : "Arm rover to enable"}
          >
            <span className="key-char">S</span>
            <span className="key-direction">REV</span>
          </div>

          <div
            role="button"
            tabIndex={0}
            onPointerDown={(e) => handlePointerDown("d", e)}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onContextMenu={(e) => e.preventDefault()}
            style={{ userSelect: "none", touchAction: "none" }}
            className={`wasd-key ${isKeyActive("d") ? "active" : ""} ${!isArmed ? "disabled" : ""}`}
            title={isArmed ? "Hold D to Pivot Right (Left=FWD, Right=STOP)" : "Arm rover to enable"}
          >
            <span className="key-char">D</span>
            <span className="key-direction">RIGHT</span>
          </div>
        </div>
      </div>

      <div className="wasd-status-bar">
        <div className="status-item">
          <span className="label">COMMAND STATE:</span>
          {isArmed ? (
            currentLabel ? (
              <strong style={{ color: "#3fb950" }}>
                ACTIVE • {currentLabel}
              </strong>
            ) : (
              <strong style={{ color: "#58a6ff" }}>ARMED (HOLD WASD OR W+A / W+D)</strong>
            )
          ) : (
            <strong className="text-disabled">INHIBITED (DISARMED)</strong>
          )}
        </div>
        <div className="status-item">
          <span className="label">ACTIVE KEYS:</span>
          <strong className="font-mono" style={{ color: currentLabel ? "#3fb950" : "inherit" }}>
            {heldKey
              ? `[MOUSE] ${heldKey.toUpperCase()}`
              : activeKeys.length > 0
              ? activeKeys.map((k) => k.toUpperCase()).join(" + ")
              : "NONE (IDLE)"}
          </strong>
        </div>
      </div>
    </div>
  );
};
