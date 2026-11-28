import React, { useState, useRef, useEffect, useCallback } from "react";

interface WasdIndicatorProps {
  activeKeys: string[];
  isArmed?: boolean;
  onSendDriveIntent?: (intent: "FORWARD" | "REVERSE" | "LEFT" | "RIGHT" | "STOP") => void;
}

export const WasdIndicator: React.FC<WasdIndicatorProps> = ({
  activeKeys,
  isArmed = false,
  onSendDriveIntent,
}) => {
  const [heldKey, setHeldKey] = useState<string | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isArmedRef = useRef(isArmed);
  isArmedRef.current = isArmed;
  const onSendDriveIntentRef = useRef(onSendDriveIntent);
  onSendDriveIntentRef.current = onSendDriveIntent;

  const keyToIntent: Record<string, "FORWARD" | "REVERSE" | "LEFT" | "RIGHT"> = {
    w: "FORWARD",
    s: "REVERSE",
    a: "LEFT",
    d: "RIGHT",
  };

  const stopDriving = useCallback(() => {
    if (holdTimerRef.current) {
      clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (isArmedRef.current && onSendDriveIntentRef.current) {
      onSendDriveIntentRef.current("STOP");
    }
    setHeldKey(null);
  }, []);

  const startDriving = useCallback(
    (key: "w" | "a" | "s" | "d") => {
      if (!isArmedRef.current || !onSendDriveIntentRef.current) return;
      setHeldKey(key);

      const intent = keyToIntent[key];
      onSendDriveIntentRef.current(intent);

      // Continuous keep-alive heartbeat while held (every 150ms)
      if (holdTimerRef.current) clearInterval(holdTimerRef.current);
      holdTimerRef.current = setInterval(() => {
        if (isArmedRef.current && onSendDriveIntentRef.current) {
          onSendDriveIntentRef.current(intent);
        }
      }, 150);
    },
    []
  );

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
    return () => {
      if (holdTimerRef.current) clearInterval(holdTimerRef.current);
    };
  }, []);

  const isKeyActive = (key: string) => activeKeys.includes(key) || heldKey === key;

  const currentActive = heldKey || (activeKeys.length > 0 ? activeKeys[0] : null);
  const activeIntent = currentActive ? keyToIntent[currentActive] : null;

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
            title={isArmed ? "Click & hold to drive FORWARD (or press 'W' key)" : "Arm rover to enable"}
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
            title={isArmed ? "Click & hold to steer LEFT (or press 'A' key)" : "Arm rover to enable"}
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
            title={isArmed ? "Click & hold to drive REVERSE (or press 'S' key)" : "Arm rover to enable"}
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
            title={isArmed ? "Click & hold to steer RIGHT (or press 'D' key)" : "Arm rover to enable"}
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
            activeIntent ? (
              <strong style={{ color: "#3fb950" }}>
                ACTIVE • TRANSMITTING ({activeIntent})
              </strong>
            ) : (
              <strong style={{ color: "#58a6ff" }}>ARMED (HOLD WASD TO DRIVE)</strong>
            )
          ) : (
            <strong className="text-disabled">INHIBITED (DISARMED)</strong>
          )}
        </div>
        <div className="status-item">
          <span className="label">ACTIVE KEYS:</span>
          <strong className="font-mono" style={{ color: currentActive ? "#3fb950" : "inherit" }}>
            {currentActive
              ? (heldKey ? `[MOUSE] ${heldKey.toUpperCase()}` : activeKeys.map((k) => k.toUpperCase()).join(" + "))
              : "NONE (IDLE)"}
          </strong>
        </div>
      </div>
    </div>
  );
};
