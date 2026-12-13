import { useEffect, useRef, useState } from 'react'
import type { GroundStationState } from '../services/rovertelemetry'

export interface GsTelemetryHistory {
  leftPct: number[]
  rightPct: number[]
  steerAbs: number[]
  armPct: number[]
  cpuTemp: number[]
  cpuUsage: number[]
  ramPct: number[]
  telemetryAge: number[]
}

const MAX_POINTS = 36

const INITIAL_HISTORY: GsTelemetryHistory = {
  leftPct: Array(16).fill(0),
  rightPct: Array(16).fill(0),
  steerAbs: Array(16).fill(0),
  armPct: Array(16).fill(0),
  cpuTemp: Array(16).fill(0),
  cpuUsage: Array(16).fill(0),
  ramPct: Array(16).fill(0),
  telemetryAge: Array(16).fill(0),
}

export function useTelemetryHistory(state: GroundStationState): GsTelemetryHistory {
  const [history, setHistory] = useState<GsTelemetryHistory>(INITIAL_HISTORY)
  const latestRef = useRef(state)

  useEffect(() => {
    latestRef.current = state
  }, [state])

  useEffect(() => {
    const id = window.setInterval(() => {
      const s = latestRef.current
      const activeArm = [s.commandedArm.a1.active, s.commandedArm.a2.active, s.commandedArm.a3.active].filter(Boolean).length

      const lPct = Math.abs(s.commandedDrive.leftPercent)
      const rPct = Math.abs(s.commandedDrive.rightPercent)
      const steer = Math.abs(s.commandedDrive.steeringAngleDeg)
      const armVal = Math.round((activeArm / 3) * 100)
      const cTemp = typeof s.pi5Metrics?.cpu_temp_c === 'number' ? s.pi5Metrics.cpu_temp_c : 0
      const cCpu = typeof s.pi5Metrics?.cpu_usage_percent === 'number' ? s.pi5Metrics.cpu_usage_percent : 0
      const cRam = typeof s.pi5Metrics?.ram_percent === 'number' ? s.pi5Metrics.ram_percent : 0
      const cAge = typeof s.telemetryAgeSeconds === 'number' ? s.telemetryAgeSeconds : 0

      setHistory((prev) => ({
        leftPct: [...prev.leftPct.slice(-(MAX_POINTS - 1)), lPct],
        rightPct: [...prev.rightPct.slice(-(MAX_POINTS - 1)), rPct],
        steerAbs: [...prev.steerAbs.slice(-(MAX_POINTS - 1)), steer],
        armPct: [...prev.armPct.slice(-(MAX_POINTS - 1)), armVal],
        cpuTemp: [...prev.cpuTemp.slice(-(MAX_POINTS - 1)), cTemp],
        cpuUsage: [...prev.cpuUsage.slice(-(MAX_POINTS - 1)), cCpu],
        ramPct: [...prev.ramPct.slice(-(MAX_POINTS - 1)), cRam],
        telemetryAge: [...prev.telemetryAge.slice(-(MAX_POINTS - 1)), cAge],
      }))
    }, 750)

    return () => window.clearInterval(id)
  }, [])

  return history
}
