import React, { useState } from "react";
import type { MissionCommand, MissionStatus } from "../../services/rovertelemetry";

// Round lengths (competition rules): 10-minute preliminary, 15-minute finale.
const ROUNDS = [
  { round: "prelim", round_s: 600, label: "PRELIM 10:00" },
  { round: "finale", round_s: 900, label: "FINALE 15:00" },
];

interface MissionStripProps {
  mission: MissionStatus | null;
  confirmedMode: "CONTROLLED" | "AUTONOMY" | null;
  onMissionCommand: (command: MissionCommand, round?: { round_s: number; round: string }) => void;
}

const fmtTime = (s: number | null) => {
  if (s === null || !Number.isFinite(s)) return "--:--";
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

/**
 * Rover mission status and the only two inputs autonomy allows: Start (once,
 * mission ARMED) and INHIBIT (always). Telemetry is one-way from the rover.
 */
export const MissionStrip: React.FC<MissionStripProps> = ({ mission, confirmedMode, onMissionCommand }) => {
  const [roundIdx, setRoundIdx] = useState(0);
  const state = mission?.state ?? "UNKNOWN";
  const faulted = state === "FAULT" || mission?.nav_link_fault === true;
  const canStart = state === "ARMED";
  // Backup (2026-12-26): one automatic dig or dump where the rover stands, from
  // MANUAL only; the rover returns to MANUAL so you can drive by remote again.
  const canArmJob = state === "MANUAL";
  const fault =
    state === "FAULT" ? mission?.reason || "FAULT"
      : mission?.nav_link_fault ? "Mega link lost"
      : state === "DONE" ? mission?.reason || "done"
      : null;

  return (
    <div
      className={`cs-safety-banner ${faulted ? "cs-banner-focus" : "cs-banner-autonomy"}`}
      role="status"
      aria-label="Rover mission"
      style={{ display: "flex", gap: "1rem", alignItems: "center", flexWrap: "wrap" }}
    >
      <span>MISSION: {state}</span>
      <span>CYCLE: {mission ? mission.cycle : "-"}</span>
      <span>TIME LEFT: {fmtTime(mission?.time_left_s ?? null)}</span>
      <span title="Mode the rover itself reports">
        ROVER MODE: {confirmedMode ?? "UNKNOWN (locked)"}
      </span>
      {fault && <span title={mission?.reply ?? undefined}>FAULT/INFO: {fault}</span>}
      {mission?.reply && !fault && <span>LAST: {mission.reply}</span>}
      <span style={{ marginLeft: "auto", display: "flex", gap: "0.5rem" }}>
        <select
          aria-label="Round"
          value={roundIdx}
          disabled={!canStart}
          onChange={(e) => setRoundIdx(Number(e.target.value))}
        >
          {ROUNDS.map((r, i) => (
            <option key={r.round} value={i}>{r.label}</option>
          ))}
        </select>
        <button
          type="button"
          className="header-action-btn arm"
          disabled={!canStart}
          title={canStart ? "Start the autonomous run (once)" : "Switch to AUTO first (mission ARMED)"}
          onClick={() => {
            const r = ROUNDS[roundIdx];
            onMissionCommand("START", { round_s: r.round_s, round: r.round });
          }}
        >
          START
        </button>
        <button
          type="button"
          className="header-action-btn arm"
          disabled={!canArmJob}
          title={canArmJob ? "One automatic dig here, then back to manual" : "Only in MANUAL"}
          onClick={() => onMissionCommand("AUTO_DIG")}
        >
          AUTO DIG
        </button>
        <button
          type="button"
          className="header-action-btn arm"
          disabled={!canArmJob}
          title={canArmJob ? "One automatic dump here, then back to manual" : "Only in MANUAL"}
          onClick={() => onMissionCommand("AUTO_DUMP")}
        >
          AUTO DUMP
        </button>
        <button
          type="button"
          className="header-action-btn disarm"
          title="Stop the run now (always accepted)"
          onClick={() => onMissionCommand("INHIBIT")}
        >
          INHIBIT
        </button>
      </span>
    </div>
  );
};
