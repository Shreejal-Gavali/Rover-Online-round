import React, { useCallback, useEffect, useRef, useState } from "react";
import roverBgImg from "../../assets/rover-bg.jpg";
import roverSpriteImg from "../../assets/rover-sprite.png";

interface LoadingScreenProps {
  onComplete?: () => void;
}

const LOAD_DURATION_MS = 2800;
const FADE_DURATION_MS = 380;

interface WheelSpec {
  id: string;
  cx: number;
  cy: number;
  scaleX: number;
  r: number;
  clipId?: string;
}

const ROVER_WHEELS: WheelSpec[] = [
  // 3 foreground wheels
  { id: "fl-rear", cx: 31.0, cy: 117.0, scaleX: 0.78, r: 12.2 },
  { id: "fl-mid", cx: 92.0, cy: 117.0, scaleX: 0.78, r: 12.2 },
  { id: "fl-front", cx: 146.5, cy: 115.5, scaleX: 0.78, r: 12.2 },
  // 3 far-side wheels (clipped so struts stay in front)
  { id: "fr-rear", cx: 54.5, cy: 113.5, scaleX: 0.76, r: 10.0, clipId: "clip-far-1" },
  { id: "fr-mid", cx: 107.0, cy: 113.0, scaleX: 0.76, r: 10.0, clipId: "clip-far-2" },
  { id: "fr-front", cx: 174.5, cy: 111.5, scaleX: 0.76, r: 10.5, clipId: "clip-far-3" },
];

const SPOKE_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

export const LoadingScreen: React.FC<LoadingScreenProps> = ({ onComplete }) => {
  const [progress, setProgress] = useState(0);
  const [distancePct, setDistancePct] = useState(0);
  const [phase, setPhase] = useState<"loading" | "fading" | "done">("loading");

  const finishedRef = useRef(false);
  const timersRef = useRef<{ raf: number; fade: number; done: number }>({ raf: 0, fade: 0, done: 0 });

  const skipLoader = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;

    window.cancelAnimationFrame(timersRef.current.raf);
    window.clearTimeout(timersRef.current.fade);
    window.clearTimeout(timersRef.current.done);

    setProgress(100);
    setDistancePct(100);
    setPhase("fading");

    timersRef.current.done = window.setTimeout(() => {
      setPhase("done");
      onComplete?.();
    }, 180);
  }, [onComplete]);

  useEffect(() => {
    const startTime = performance.now();
    const timers = timersRef.current;

    const tick = (now: number) => {
      if (finishedRef.current) return;
      const elapsed = now - startTime;
      const ratio = Math.min(1, elapsed / LOAD_DURATION_MS);
      // Natural vehicle launch -> cruise -> smooth arrival curve
      const eased =
        ratio < 0.5
          ? 2 * ratio * ratio
          : 1 - Math.pow(-2 * ratio + 2, 2) / 2;

      setDistancePct(eased * 100);
      setProgress(Math.min(100, Math.round(eased * 100)));

      if (ratio < 1) {
        timers.raf = window.requestAnimationFrame(tick);
      }
    };

    timers.raf = window.requestAnimationFrame(tick);

    timers.fade = window.setTimeout(() => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      setProgress(100);
      setDistancePct(100);
      setPhase("fading");
    }, LOAD_DURATION_MS + 120);

    timers.done = window.setTimeout(() => {
      setPhase("done");
      onComplete?.();
    }, LOAD_DURATION_MS + 120 + FADE_DURATION_MS);

    return () => {
      window.cancelAnimationFrame(timers.raf);
      window.clearTimeout(timers.fade);
      window.clearTimeout(timers.done);
    };
  }, [onComplete]);

  useEffect(() => {
    if (phase !== "loading") return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        skipLoader();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [phase, skipLoader]);

  if (phase === "done") return null;

  // Rover travels continuously across the Martian ground from left (-4%) to right (70%)
  const roverLeftPct = -4 + (distancePct / 100) * 74;
  // Rolling without slipping: rotation proportional to exact distance traveled (3.2 full turns)
  const wheelAngleDeg = (distancePct / 100) * 1152;
  // Subtle rocker-bogie suspension micro-bounce & terrain pitch
  const bounceY = Math.sin((distancePct / 100) * Math.PI * 16) * 2.0;
  const tiltDeg = Math.cos((distancePct / 100) * Math.PI * 12) * 0.65;
  // Slight counter-parallax on landscape
  const bgShiftPct = (2 - (distancePct / 100) * 4).toFixed(2);

  return (
    <div
      className={`cs-loader-overlay ${phase === "fading" ? "is-fading" : ""}`}
      role="status"
      aria-label="Loading"
    >
      {/* Fullscreen Martian Landscape */}
      <img
        src={roverBgImg}
        alt=""
        className="cs-loader-bg-img"
        style={{
          transform: `scale(1.06) translate3d(${bgShiftPct}%, 0, 0)`,
        }}
      />

      {/* Subtle top-right legibility vignette */}
      <div className="cs-loader-scrim" />

      {/* Minimalist Top-Right LOADING Readout Only */}
      <div className="cs-loader-topright font-mono">
        LOADING {String(progress).padStart(3, "0")}%
      </div>

      {/* Bottom-Left Enter / Click Skip */}
      <button
        type="button"
        className="cs-loader-skip font-mono"
        onClick={skipLoader}
        title="Press Enter to skip loading"
      >
        SKIP <span>[ENTER]</span>
      </button>

      {/* Rover Traversing on the Ground with Real-Time Spinning Wheels */}
      <div
        className="cs-loader-rover-actor"
        style={{
          left: `${roverLeftPct.toFixed(3)}%`,
          transform: `translate3d(0, ${bounceY.toFixed(2)}px, 0) rotate(${tiltDeg.toFixed(2)}deg)`,
        }}
      >
        <div className="cs-loader-rover-shadow" />

        {/* Subtle sand dust trail kicked up behind wheels */}
        <div
          className="cs-loader-dust"
          style={{ opacity: progress > 3 && progress < 97 ? 0.65 : 0 }}
        />

        <div className="cs-loader-rover-frame">
          <img
            src={roverSpriteImg}
            alt="Rover driving across Mars"
            className="cs-loader-rover-img"
          />

          {/* 1:1 SVG Perspective Wheel Overlay synced to exact travel distance */}
          <svg
            className="cs-loader-wheels-svg"
            viewBox="0 0 247 135"
            aria-hidden="true"
          >
            <defs>
              <clipPath id="clip-far-1">
                <rect x="49" y="100" width="20" height="28" />
              </clipPath>
              <clipPath id="clip-far-2">
                <rect x="103" y="100" width="20" height="28" />
              </clipPath>
              <clipPath id="clip-far-3">
                <rect x="171" y="98" width="20" height="28" />
              </clipPath>
            </defs>

            {ROVER_WHEELS.map((w) => (
              <g key={w.id} clipPath={w.clipId ? `url(#${w.clipId})` : undefined}>
                <g transform={`translate(${w.cx}, ${w.cy}) scale(${w.scaleX}, 1)`}>
                  <g transform={`rotate(${wheelAngleDeg.toFixed(1)})`}>
                    {/* Dark rubber inner backing so static spokes don't ghost */}
                    <circle cx="0" cy="0" r={w.r} fill="#1f2024" opacity="0.88" />
                    {/* Outer tire lug ring */}
                    <circle
                      cx="0"
                      cy="0"
                      r={w.r - 1.1}
                      fill="none"
                      stroke="#4b4e57"
                      strokeWidth="2.2"
                      strokeDasharray="3.2 2.4"
                    />
                    {/* Alloy wheel rim */}
                    <circle
                      cx="0"
                      cy="0"
                      r={w.r * 0.58}
                      fill="#2b2d33"
                      stroke="#a1a1aa"
                      strokeWidth="1.3"
                    />
                    {/* Rotating spokes */}
                    {SPOKE_ANGLES.map((ang) => (
                      <line
                        key={ang}
                        x1="0"
                        y1="0"
                        x2={Math.cos((ang * Math.PI) / 180) * (w.r * 0.56)}
                        y2={Math.sin((ang * Math.PI) / 180) * (w.r * 0.56)}
                        stroke="#d4d4d8"
                        strokeWidth="1.25"
                        strokeLinecap="round"
                      />
                    ))}
                    {/* Center hub cap & axle bolt */}
                    <circle cx="0" cy="0" r={w.r * 0.24} fill="#18181b" stroke="#e4e4e7" strokeWidth="1" />
                    <circle cx="0" cy="0" r="1.2" fill="#ffffff" />
                  </g>
                </g>
              </g>
            ))}
          </svg>
        </div>
      </div>
    </div>
  );
};
