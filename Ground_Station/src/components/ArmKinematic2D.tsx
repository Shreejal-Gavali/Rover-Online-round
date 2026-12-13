import React, { useEffect, useRef, useState } from 'react'
import type { ArmAction } from '../services/rovertelemetry'

interface ArmKinematic2DProps {
  a1Action: ArmAction
  a2Action: ArmAction
  a3Action: ArmAction
  isConnected?: boolean
}

const STROKE_SPEED_PER_SEC = 1 / 9.0

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

export const ArmKinematic2D: React.FC<ArmKinematic2DProps> = ({
  a1Action,
  a2Action,
  a3Action,
  isConnected = false,
}) => {
  const [ext, setExt] = useState({ a1: 0.48, a2: 0.52, a3: 0.36 })

  const actionsRef = useRef({ a1: a1Action, a2: a2Action, a3: a3Action })
  useEffect(() => {
    actionsRef.current = { a1: a1Action, a2: a2Action, a3: a3Action }
  }, [a1Action, a2Action, a3Action])

  useEffect(() => {
    let rafId = 0
    let lastTime = performance.now()

    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000))
      lastTime = now

      const acts = actionsRef.current
      if (acts.a1 !== 'STOP' || acts.a2 !== 'STOP' || acts.a3 !== 'STOP') {
        setExt((prev) => {
          const nextA1 =
            acts.a1 === 'EXTEND'
              ? clamp01(prev.a1 + dt * STROKE_SPEED_PER_SEC)
              : acts.a1 === 'RETRACT'
              ? clamp01(prev.a1 - dt * STROKE_SPEED_PER_SEC)
              : prev.a1

          const nextA2 =
            acts.a2 === 'EXTEND'
              ? clamp01(prev.a2 + dt * STROKE_SPEED_PER_SEC)
              : acts.a2 === 'RETRACT'
              ? clamp01(prev.a2 - dt * STROKE_SPEED_PER_SEC)
              : prev.a2

          const nextA3 =
            acts.a3 === 'EXTEND'
              ? clamp01(prev.a3 + dt * STROKE_SPEED_PER_SEC)
              : acts.a3 === 'RETRACT'
              ? clamp01(prev.a3 - dt * STROKE_SPEED_PER_SEC)
              : prev.a3

          if (nextA1 === prev.a1 && nextA2 === prev.a2 && nextA3 === prev.a3) {
            return prev
          }
          return { a1: nextA1, a2: nextA2, a3: nextA3 }
        })
      }

      rafId = window.requestAnimationFrame(step)
    }

    rafId = window.requestAnimationFrame(step)
    return () => window.cancelAnimationFrame(rafId)
  }, [])

  const baseX = 78
  const baseY = 152
  const L1 = 104
  const L2 = 88

  const theta1Deg = -14 - ext.a1 * 52
  const theta1 = (theta1Deg * Math.PI) / 180

  const elbowX = baseX + Math.cos(theta1) * L1
  const elbowY = baseY + Math.sin(theta1) * L1

  const theta2RelDeg = 128 - ext.a2 * 96
  const theta2 = theta1 + (theta2RelDeg * Math.PI) / 180

  const wristX = elbowX + Math.cos(theta2) * L2
  const wristY = elbowY + Math.sin(theta2) * L2

  const theta3RelDeg = 95 - ext.a3 * 110
  const theta3 = theta2 + (theta3RelDeg * Math.PI) / 180

  const a1Mount = { x: 52, y: 186 }
  const a1Lug = {
    x: baseX + Math.cos(theta1 + 0.14) * 56,
    y: baseY + Math.sin(theta1 + 0.14) * 56,
  }

  const a2Mount = {
    x: baseX + Math.cos(theta1 - 0.18) * 38,
    y: baseY + Math.sin(theta1 - 0.18) * 38,
  }
  const a2Lug = {
    x: elbowX - Math.cos(theta2) * 20,
    y: elbowY - Math.sin(theta2) * 20,
  }

  const a3Mount = {
    x: elbowX + Math.cos(theta2 - 0.2) * 32,
    y: elbowY + Math.sin(theta2 - 0.2) * 32,
  }
  const a3Lug = {
    x: wristX + Math.cos(theta3 - 1.1) * 18,
    y: wristY + Math.sin(theta3 - 1.1) * 18,
  }

  const renderActuatorPiston = (
    p1: { x: number; y: number },
    p2: { x: number; y: number },
    action: ArmAction,
  ) => {
    const mx = p1.x + (p2.x - p1.x) * 0.56
    const my = p1.y + (p2.y - p1.y) * 0.56
    const active = action !== 'STOP'

    return (
      <g>
        <line
          x1={p1.x}
          y1={p1.y}
          x2={mx}
          y2={my}
          stroke={active ? '#ffffff' : '#3f3f46'}
          strokeWidth="6.5"
          strokeLinecap="round"
        />
        <line
          x1={mx}
          y1={my}
          x2={p2.x}
          y2={p2.y}
          stroke={active ? '#ffffff' : '#a1a1aa'}
          strokeWidth="3"
          strokeLinecap="round"
        />
        <circle cx={p1.x} cy={p1.y} r="3" fill="#e4e4e7" />
        <circle cx={p2.x} cy={p2.y} r="3" fill="#e4e4e7" />
      </g>
    )
  }

  const rotBucket = (lx: number, ly: number) => ({
    x: wristX + (lx * Math.cos(theta3) - ly * Math.sin(theta3)),
    y: wristY + (lx * Math.sin(theta3) + ly * Math.cos(theta3)),
  })
  const b0 = rotBucket(0, -6)
  const b1 = rotBucket(26, -10)
  const b2 = rotBucket(34, 10)
  const b3 = rotBucket(16, 20)
  const b4 = rotBucket(-4, 12)

  return (
    <div className="gs-panel-inset" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="gs-eyebrow">2D ARM KINEMATIC STATE</span>
        <span className="gs-eyebrow">{isConnected ? 'LIVE TELEMETRY' : 'OFFLINE'}</span>
      </div>

      <div style={{ background: '#070708', borderRadius: 6, border: '1px solid #27272c', overflow: 'hidden' }}>
        <svg viewBox="0 0 330 215" style={{ width: '100%', height: 225, display: 'block' }} role="img" aria-label="2D Robotic Arm">
          <defs>
            <pattern id="gs-arm-grid" width="20" height="20" patternUnits="userSpaceOnUse">
              <path d="M 20 0 L 0 0 0 20" fill="none" stroke="rgba(255,255,255,0.045)" strokeWidth="0.8" />
            </pattern>
          </defs>

          <rect width="330" height="215" fill="url(#gs-arm-grid)" />
          <line x1="10" y1="194" x2="320" y2="194" stroke="#27272c" strokeWidth="1.5" strokeDasharray="5 3" />

          <path d="M 22 194 L 22 148 L 90 148 L 102 194 Z" fill="#141418" stroke="#52525b" strokeWidth="1.5" />
          <rect x="30" y="156" width="38" height="26" rx="3" fill="#1c1c22" stroke="#3f3f46" strokeWidth="1" />

          {renderActuatorPiston(a1Mount, a1Lug, a1Action)}
          {renderActuatorPiston(a2Mount, a2Lug, a2Action)}
          {renderActuatorPiston(a3Mount, a3Lug, a3Action)}

          <line
            x1={baseX}
            y1={baseY}
            x2={elbowX}
            y2={elbowY}
            stroke={a1Action !== 'STOP' ? '#ffffff' : '#d4d4d8'}
            strokeWidth="11"
            strokeLinecap="round"
          />
          <line x1={baseX} y1={baseY} x2={elbowX} y2={elbowY} stroke="#18181c" strokeWidth="5" strokeLinecap="round" />

          <line
            x1={elbowX}
            y1={elbowY}
            x2={wristX}
            y2={wristY}
            stroke={a2Action !== 'STOP' ? '#ffffff' : '#a1a1aa'}
            strokeWidth="8.5"
            strokeLinecap="round"
          />
          <line x1={elbowX} y1={elbowY} x2={wristX} y2={wristY} stroke="#141418" strokeWidth="3.8" strokeLinecap="round" />

          <polygon
            points={`${b0.x},${b0.y} ${b1.x},${b1.y} ${b2.x},${b2.y} ${b3.x},${b3.y} ${b4.x},${b4.y}`}
            fill="#1f1f26"
            stroke="#ffffff"
            strokeWidth="2"
            strokeLinejoin="round"
          />

          <circle cx={baseX} cy={baseY} r="6.5" fill="#09090b" stroke="#ffffff" strokeWidth="2.2" />
          <circle cx={elbowX} cy={elbowY} r="5.5" fill="#09090b" stroke="#ffffff" strokeWidth="2" />
          <circle cx={wristX} cy={wristY} r="4.8" fill="#09090b" stroke="#ffffff" strokeWidth="2" />
        </svg>
      </div>

      <div className="gs-grid-3">
        <div className="gs-kv-row" style={{ paddingBottom: 0 }}>
          <span className="gs-kv-label">A1 Base</span>
          <span className="gs-kv-val">{Math.round(ext.a1 * 100)}% ({a1Action})</span>
        </div>
        <div className="gs-kv-row" style={{ paddingBottom: 0 }}>
          <span className="gs-kv-label">A2 Elbow</span>
          <span className="gs-kv-val">{Math.round(ext.a2 * 100)}% ({a2Action})</span>
        </div>
        <div className="gs-kv-row" style={{ paddingBottom: 0 }}>
          <span className="gs-kv-label">A3 Bucket</span>
          <span className="gs-kv-val">{Math.round(ext.a3 * 100)}% ({a3Action})</span>
        </div>
      </div>
    </div>
  )
}
