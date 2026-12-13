import React, { useEffect, useRef, useState } from "react";
import type { RoverWheelMetrics } from "./RoverTopDown";
import type { DeviceConnectionStatus } from "../../types/status";

interface Rover3DProps {
  wheelRpms?: RoverWheelMetrics;
  wheelEncoders?: RoverWheelMetrics;
  wheelStates?: Record<string, string>;
  speed?: number;
  activeDirection?: string | null;
  esp32LocomotionStatus?: DeviceConnectionStatus;
  leftPower?: number;
  rightPower?: number;
  steerAngleDeg?: number;
  steerLimitDeg?: number;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Projected {
  x: number;
  y: number;
  depth: number;
}

function rotatePoint(p: Vec3, yaw: number, pitch: number): Vec3 {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const x1 = p.x * cy - p.z * sy;
  const z1 = p.x * sy + p.z * cy;

  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const y2 = p.y * cp - z1 * sp;
  const z2 = p.y * sp + z1 * cp;

  return { x: x1, y: y2, z: z2 };
}

function projectPoint(p: Vec3, yaw: number, pitch: number, cx: number, cy: number, scale: number): Projected {
  const r = rotatePoint(p, yaw, pitch);
  const camDist = 4.6;
  const denom = Math.max(0.6, camDist - r.z);
  const f = (camDist / denom) * scale;
  return {
    x: cx + r.x * f,
    y: cy - r.y * f,
    depth: r.z,
  };
}

function drawPolygon(
  ctx: CanvasRenderingContext2D,
  pts: Projected[],
  fill: string,
  stroke: string,
  lineWidth = 1.2
) {
  if (pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

export const Rover3D: React.FC<Rover3DProps> = ({
  wheelRpms,
  wheelStates,
  activeDirection,
  esp32LocomotionStatus = "DISCONNECTED",
  leftPower = 0,
  rightPower = 0,
  steerAngleDeg = 0,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isConnected = esp32LocomotionStatus === "CONNECTED";

  const telemetryRef = useRef({
    leftPower,
    rightPower,
    steerAngleDeg,
    isConnected,
    wheelStates,
    wheelRpms,
    activeDirection,
  });

  useEffect(() => {
    telemetryRef.current = {
      leftPower,
      rightPower,
      steerAngleDeg,
      isConnected,
      wheelStates,
      wheelRpms,
      activeDirection,
    };
  }, [leftPower, rightPower, steerAngleDeg, isConnected, wheelStates, wheelRpms, activeDirection]);

  const cameraRef = useRef({
    yaw: -0.62,
    pitch: 0.42,
    dragging: false,
    lastX: 0,
    lastY: 0,
  });

  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();
    let wheelAngleL = 0;
    let wheelAngleR = 0;
    let groundOffsetZ = 0;
    let smoothSteer = 0;
    let phaseTime = 0;

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      phaseTime += dt;

      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(260, Math.round(rect.width * dpr));
      const targetH = Math.max(200, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const W = canvas.width;
      const H = canvas.height;
      const cx = W * 0.5;
      const cy = H * 0.56;
      const scale = Math.min(W, H) * 0.34;

      const t = telemetryRef.current;
      const avgPwr = (t.leftPower + t.rightPower) * 0.5;

      // Real-time wheel kinematics & terrain velocity
      wheelAngleL += t.leftPower * dt * 6.5;
      wheelAngleR += t.rightPower * dt * 6.5;
      groundOffsetZ = (groundOffsetZ + avgPwr * dt * 1.45) % 0.5;
      smoothSteer += ((t.steerAngleDeg * Math.PI) / 180 - smoothSteer) * Math.min(1, dt * 12);

      const cam = cameraRef.current;
      const yaw = cam.yaw;
      const pitch = cam.pitch;

      ctx.clearRect(0, 0, W, H);

      // Subtle dark radial vignette backdrop
      const bgGrad = ctx.createRadialGradient(cx, cy, scale * 0.2, cx, cy, Math.max(W, H) * 0.72);
      bgGrad.addColorStop(0, "rgba(255,255,255,0.04)");
      bgGrad.addColorStop(1, "rgba(6,6,7,0)");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      const proj = (p: Vec3) => projectPoint(p, yaw, pitch, cx, cy, scale);

      // 1. Scrolling 3D Ground Plane Grid (y = 0)
      ctx.lineWidth = Math.max(1, dpr * 0.85);
      const gridHalf = 2.0;
      const step = 0.5;
      for (let gx = -gridHalf; gx <= gridHalf + 0.001; gx += step) {
        const p1 = proj({ x: gx, y: 0, z: -gridHalf });
        const p2 = proj({ x: gx, y: 0, z: gridHalf });
        ctx.strokeStyle = Math.abs(gx) < 0.01 ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.065)";
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
      for (let gz = -gridHalf; gz <= gridHalf + 0.001; gz += step) {
        const zShifted = gz - groundOffsetZ;
        if (zShifted < -gridHalf || zShifted > gridHalf) continue;
        const p1 = proj({ x: -gridHalf, y: 0, z: zShifted });
        const p2 = proj({ x: gridHalf, y: 0, z: zShifted });
        ctx.strokeStyle = "rgba(255,255,255,0.065)";
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }

      // Forward heading chevron on ground
      const chevA = proj({ x: 0, y: 0.01, z: 1.48 });
      const chevB = proj({ x: -0.15, y: 0.01, z: 1.24 });
      const chevC = proj({ x: 0.15, y: 0.01, z: 1.24 });
      drawPolygon(
        ctx,
        [chevA, chevB, chevC],
        Math.abs(avgPwr) > 0.05 ? "#22c55e" : "#ffffff",
        "#ffffff",
        1
      );

      // Subtle rocker-bogie suspension pitch oscillation when moving
      const movingMag = Math.min(1, Math.abs(t.leftPower) + Math.abs(t.rightPower));
      const suspBounceL = movingMag * Math.sin(phaseTime * 7.5) * 0.028;
      const suspBounceR = movingMag * Math.sin(phaseTime * 7.5 + 1.4) * 0.028;
      const chassisHeave = movingMag * Math.sin(phaseTime * 5.0) * 0.014;

      // Build painter-sorted drawables
      const drawables: Array<{ depth: number; draw: () => void }> = [];

      // Helper to queue 3D prism faces
      const addBox = (
        x0: number,
        x1: number,
        y0: number,
        y1: number,
        z0: number,
        z1: number,
        colors: { top: string; front: string; back: string; side: string; stroke: string }
      ) => {
        const faces: Array<{ pts: Vec3[]; fill: string }> = [
          {
            // Top
            pts: [
              { x: x0, y: y1, z: z0 },
              { x: x1, y: y1, z: z0 },
              { x: x1, y: y1, z: z1 },
              { x: x0, y: y1, z: z1 },
            ],
            fill: colors.top,
          },
          {
            // Front (+z)
            pts: [
              { x: x0, y: y0, z: z1 },
              { x: x1, y: y0, z: z1 },
              { x: x1, y: y1, z: z1 },
              { x: x0, y: y1, z: z1 },
            ],
            fill: colors.front,
          },
          {
            // Back (-z)
            pts: [
              { x: x0, y: y0, z: z0 },
              { x: x1, y: y0, z: z0 },
              { x: x1, y: y1, z: z0 },
              { x: x0, y: y1, z: z0 },
            ],
            fill: colors.back,
          },
          {
            // Left (-x)
            pts: [
              { x: x0, y: y0, z: z0 },
              { x: x0, y: y0, z: z1 },
              { x: x0, y: y1, z: z1 },
              { x: x0, y: y1, z: z0 },
            ],
            fill: colors.side,
          },
          {
            // Right (+x)
            pts: [
              { x: x1, y: y0, z: z0 },
              { x: x1, y: y0, z: z1 },
              { x: x1, y: y1, z: z1 },
              { x: x1, y: y1, z: z0 },
            ],
            fill: colors.side,
          },
        ];

        for (const f of faces) {
          const pPts = f.pts.map(proj);
          const avgDepth = pPts.reduce((s, p) => s + p.depth, 0) / pPts.length;
          drawables.push({
            depth: avgDepth,
            draw: () => drawPolygon(ctx, pPts, f.fill, colors.stroke, Math.max(1, dpr * 0.9)),
          });
        }
      };

      // Main chassis + upper electronics bay + dual solar decks
      addBox(-0.48, 0.48, 0.44 + chassisHeave, 0.72 + chassisHeave, -0.82, 0.78, {
        top: "#222228",
        front: "#2a2a32",
        back: "#121216",
        side: "#18181d",
        stroke: "#71717a",
      });

      // Solar Deck Panels
      addBox(-0.42, -0.04, 0.76 + chassisHeave, 0.81 + chassisHeave, -0.74, 0.14, {
        top: "#32323a",
        front: "#24242b",
        back: "#18181c",
        side: "#202026",
        stroke: "#d4d4d8",
      });
      addBox(0.04, 0.42, 0.76 + chassisHeave, 0.81 + chassisHeave, -0.74, 0.14, {
        top: "#32323a",
        front: "#24242b",
        back: "#18181c",
        side: "#202026",
        stroke: "#d4d4d8",
      });

      // Mast & Stereo Camera Head
      const mastBase = proj({ x: 0.24, y: 0.72 + chassisHeave, z: 0.56 });
      const mastTop = proj({ x: 0.24, y: 1.12 + chassisHeave, z: 0.56 });
      drawables.push({
        depth: (mastBase.depth + mastTop.depth) / 2,
        draw: () => {
          ctx.strokeStyle = "#e4e4e7";
          ctx.lineWidth = Math.max(2, dpr * 2.2);
          ctx.beginPath();
          ctx.moveTo(mastBase.x, mastBase.y);
          ctx.lineTo(mastTop.x, mastTop.y);
          ctx.stroke();
        },
      });
      addBox(0.10, 0.38, 1.09 + chassisHeave, 1.20 + chassisHeave, 0.48, 0.65, {
        top: "#ffffff",
        front: "#e4e4e7",
        back: "#71717a",
        side: "#a1a1aa",
        stroke: "#ffffff",
      });

      // Differential crossbar across chassis
      const diffL = proj({ x: -0.58, y: 0.56 + chassisHeave, z: 0.04 });
      const diffR = proj({ x: 0.58, y: 0.56 + chassisHeave, z: 0.04 });
      drawables.push({
        depth: (diffL.depth + diffR.depth) / 2,
        draw: () => {
          ctx.strokeStyle = "#a1a1aa";
          ctx.lineWidth = Math.max(2, dpr * 2.4);
          ctx.beginPath();
          ctx.moveTo(diffL.x, diffL.y);
          ctx.lineTo(diffR.x, diffR.y);
          ctx.stroke();
        },
      });

      // Front Servo Steering Tie-Rod connecting FL <-> FR
      const steerL = proj({ x: -0.80, y: 0.38 + suspBounceL, z: 0.86 });
      const steerR = proj({ x: 0.80, y: 0.38 - suspBounceL, z: 0.86 });
      const steerPod = proj({
        x: Math.sin(smoothSteer) * 0.08,
        y: 0.42 + chassisHeave,
        z: 0.88,
      });
      drawables.push({
        depth: (steerL.depth + steerR.depth) / 2,
        draw: () => {
          ctx.strokeStyle = Math.abs(t.steerAngleDeg) > 0 ? "#22c55e" : "#a1a1aa";
          ctx.lineWidth = Math.max(1.8, dpr * 2.0);
          ctx.beginPath();
          ctx.moveTo(steerL.x, steerL.y);
          ctx.lineTo(steerPod.x, steerPod.y);
          ctx.lineTo(steerR.x, steerR.y);
          ctx.stroke();

          ctx.fillStyle = Math.abs(t.steerAngleDeg) > 0 ? "#22c55e" : "#ffffff";
          ctx.beginPath();
          ctx.arc(steerPod.x, steerPod.y, Math.max(3, dpr * 3.5), 0, Math.PI * 2);
          ctx.fill();
        },
      });

      // Helper for 3D Rocker-Bogie Linkages
      const addStrut = (a: Vec3, b: Vec3, color: string, width = 3) => {
        const pa = proj(a);
        const pb = proj(b);
        drawables.push({
          depth: (pa.depth + pb.depth) / 2,
          draw: () => {
            ctx.strokeStyle = color;
            ctx.lineWidth = Math.max(2, dpr * width);
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(pa.x, pa.y);
            ctx.lineTo(pb.x, pb.y);
            ctx.stroke();
          },
        });
      };

      const addJointPin = (pt: Vec3, color = "#ffffff") => {
        const p = proj(pt);
        drawables.push({
          depth: p.depth + 0.01,
          draw: () => {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, Math.max(2.6, dpr * 3), 0, Math.PI * 2);
            ctx.fill();
          },
        });
      };

      // Left & Right Rocker-Bogie Geometry
      const sides: Array<{ side: -1 | 1; bounce: number }> = [
        { side: -1, bounce: suspBounceL },
        { side: 1, bounce: suspBounceR },
      ];

      for (const { side, bounce } of sides) {
        const chPivot: Vec3 = { x: side * 0.54, y: 0.56 + chassisHeave, z: 0.04 };
        const frontKnuckle: Vec3 = { x: side * 0.80, y: 0.24 + bounce, z: 0.86 };
        const bogiePivot: Vec3 = { x: side * 0.66, y: 0.42 - bounce * 0.5, z: -0.34 };
        const midHub: Vec3 = { x: side * 0.80, y: 0.24 - bounce * 0.7, z: -0.02 };
        const rearHub: Vec3 = { x: side * 0.80, y: 0.24 + bounce * 0.6, z: -0.86 };

        // Main Rocker Arm: Front Knuckle -> Chassis Pivot -> Bogie Pivot
        addStrut(frontKnuckle, chPivot, "#d4d4d8", 3.2);
        addStrut(chPivot, bogiePivot, "#a1a1aa", 3.0);
        // Bogie Sub-Linkage: Mid Hub -> Bogie Pivot -> Rear Hub
        addStrut(midHub, bogiePivot, "#e4e4e7", 2.8);
        addStrut(bogiePivot, rearHub, "#e4e4e7", 2.8);

        addJointPin(chPivot, "#ffffff");
        addJointPin(bogiePivot, "#d4d4d8");
      }

      // Helper for true 3D Cylindrical Spinning Wheels
      const addWheel3D = (
        id: "fl" | "ml" | "rl" | "fr" | "mr" | "rr",
        center: Vec3,
        wheelAngle: number,
        steerRad: number,
        power: number
      ) => {
        const st = t.wheelStates?.[id];
        const isFault = st === "FAULT";
        const isFwd = power > 0.02 || st === "RUNNING" || Boolean(t.activeDirection && power >= 0);
        const isRev = power < -0.02;

        const rimColor = isFault
          ? "#ef4444"
          : !t.isConnected
          ? "#52525b"
          : isFwd
          ? "#22c55e"
          : isRev
          ? "#ffffff"
          : "#71717a";

        const R = 0.23;
        const halfW = 0.085;
        const segs = 12;
        const cs = Math.cos(steerRad);
        const ss = Math.sin(steerRad);

        const toWorld = (lx: number, ly: number, lz: number): Vec3 => {
          // Rotate wheel around Y axle for steering
          const rx = lx * cs + lz * ss;
          const rz = -lx * ss + lz * cs;
          return { x: center.x + rx, y: center.y + ly, z: center.z + rz };
        };

        const innerRing: Projected[] = [];
        const outerRing: Projected[] = [];
        for (let i = 0; i < segs; i++) {
          const a = wheelAngle + (i / segs) * Math.PI * 2;
          const ly = Math.sin(a) * R;
          const lz = Math.cos(a) * R;
          innerRing.push(proj(toWorld(-halfW, ly, lz)));
          outerRing.push(proj(toWorld(halfW, ly, lz)));
        }

        const cCenter = proj(center);
        drawables.push({
          depth: cCenter.depth,
          draw: () => {
            // Tread barrel quads
            for (let i = 0; i < segs; i++) {
              const j = (i + 1) % segs;
              const quad = [innerRing[i], innerRing[j], outerRing[j], outerRing[i]];
              const treadFill = i % 2 === 0 ? "#18181c" : "#27272f";
              drawPolygon(ctx, quad, treadFill, rimColor, Math.max(1, dpr * 0.8));
            }
            // Facing side cap (pick whichever side faces camera closer)
            const faceCap = outerRing[0].depth >= innerRing[0].depth ? outerRing : innerRing;
            drawPolygon(ctx, faceCap, "#111114", rimColor, Math.max(1.4, dpr * 1.3));

            // Rotating wheel spokes
            ctx.strokeStyle = rimColor;
            ctx.lineWidth = Math.max(1.2, dpr * 1.2);
            for (let s = 0; s < 4; s++) {
              const idxA = s * (segs / 4);
              const idxB = (idxA + segs / 2) % segs;
              ctx.beginPath();
              ctx.moveTo(faceCap[idxA].x, faceCap[idxA].y);
              ctx.lineTo(faceCap[idxB].x, faceCap[idxB].y);
              ctx.stroke();
            }

            // Hub center dot
            ctx.fillStyle = "#ffffff";
            ctx.beginPath();
            ctx.arc(cCenter.x, cCenter.y, Math.max(2.2, dpr * 2.4), 0, Math.PI * 2);
            ctx.fill();
          },
        });
      };

      // Add all 6 wheels
      addWheel3D("fl", { x: -0.82, y: 0.24 + suspBounceL, z: 0.86 }, wheelAngleL, smoothSteer, t.leftPower);
      addWheel3D("ml", { x: -0.82, y: 0.24 - suspBounceL * 0.7, z: -0.02 }, wheelAngleL, 0, t.leftPower);
      addWheel3D("rl", { x: -0.82, y: 0.24 + suspBounceL * 0.6, z: -0.86 }, wheelAngleL, 0, t.leftPower);

      addWheel3D("fr", { x: 0.82, y: 0.24 + suspBounceR, z: 0.86 }, wheelAngleR, smoothSteer, t.rightPower);
      addWheel3D("mr", { x: 0.82, y: 0.24 - suspBounceR * 0.7, z: -0.02 }, wheelAngleR, 0, t.rightPower);
      addWheel3D("rr", { x: 0.82, y: 0.24 + suspBounceR * 0.6, z: -0.86 }, wheelAngleR, 0, t.rightPower);

      // Painter's algorithm sort (far -> near)
      drawables.sort((a, b) => a.depth - b.depth);
      for (const item of drawables) {
        item.draw();
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    cameraRef.current.dragging = true;
    cameraRef.current.lastX = e.clientX;
    cameraRef.current.lastY = e.clientY;
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!cameraRef.current.dragging) return;
    const dx = e.clientX - cameraRef.current.lastX;
    const dy = e.clientY - cameraRef.current.lastY;
    cameraRef.current.lastX = e.clientX;
    cameraRef.current.lastY = e.clientY;
    cameraRef.current.yaw += dx * 0.01;
    cameraRef.current.pitch = Math.max(0.12, Math.min(1.25, cameraRef.current.pitch + dy * 0.008));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    cameraRef.current.dragging = false;
    setIsDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="rover-3d-card"
      aria-label="Interactive 3D 6-wheel rocker-bogie rover"
    >
      <div className="rover-3d-viewport">
        <canvas
          ref={canvasRef}
          className="rover-3d-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{ cursor: isDragging ? "grabbing" : "grab", touchAction: "none" }}
          title="Drag to orbit 3D Rocker-Bogie model"
        />
        <span className="rover-3d-hint font-mono">DRAG TO ORBIT</span>
      </div>

      <div className="rover-3d-footer font-mono">
        <span style={{ color: isConnected ? "#22c55e" : "#ef4444", fontWeight: 700 }}>
          {isConnected ? "6 MOTORS READY" : "NOT CONNECTED"}
        </span>
        <span style={{ color: steerAngleDeg !== 0 ? "#22c55e" : "#e4e4e7", fontWeight: 700 }}>
          SERVO: {steerAngleDeg > 0 ? `+${steerAngleDeg}°` : `${steerAngleDeg}°`}
        </span>
      </div>
    </div>
  );
};
