import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  resolveDriveCommand,
  type DriveIntent,
  type DriveMix,
  STEERING_LIMIT_DEG,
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
  steeringLimit = STEERING_LIMIT_DEG,
  onSendDriveIntent,
  onHoldMixChange,
}) => {
  const [heldKey, setHeldKey] = useState<string | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const isArmedRef = useRef(isArmed);
  const speedLimitRef = useRef(speedLimit);
  const steeringLimitRef = useRef(steeringLimit);
  const onSendDriveIntentRef = useRef(onSendDriveIntent);
  const onHoldMixChangeRef = useRef(onHoldMixChange);

  useEffect(() => {
    isArmedRef.current = isArmed;
    speedLimitRef.current = speedLimit;
    steeringLimitRef.current = steeringLimit;
    onSendDriveIntentRef.current = onSendDriveIntent;
    onHoldMixChangeRef.current = onHoldMixChange;
  }, [isArmed, speedLimit, steeringLimit, onSendDriveIntent, onHoldMixChange]);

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
      if (holdTimerRef.current) {
        clearInterval(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      const stopTimer = window.setTimeout(() => {
        stopDriving();
      }, 0);
      return () => window.clearTimeout(stopTimer);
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
          <span className="panel-sub-label">WASD CONTROL</span>
          {isArmed ? (
            <span
              className="pill active"
              style={{
                backgroundColor: "rgba(34, 197, 94, 0.14)",
                color: "#22c55e",
                border: "1px solid rgba(34, 197, 94, 0.45)",
              }}
            >
              READY
            </span>
          ) : (
            <span className="pill locked">DISARMED</span>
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
          <span className="label">COMMAND:</span>
          {isArmed ? (
            currentLabel ? (
              <strong style={{ color: "#ffffff" }}>
                {currentLabel}
              </strong>
            ) : (
              <strong style={{ color: "#22c55e" }}>READY</strong>
            )
          ) : (
            <strong className="text-disabled">DISARMED</strong>
          )}
        </div>
        <div className="status-item">
          <span className="label">KEYS:</span>
          <strong className="font-mono" style={{ color: currentLabel ? "#ffffff" : "inherit" }}>
            {heldKey
              ? heldKey.toUpperCase()
              : activeKeys.length > 0
              ? activeKeys.map((k) => k.toUpperCase()).join(" + ")
              : "IDLE"}
          </strong>
        </div>
      </div>
    </div>
  );
};
