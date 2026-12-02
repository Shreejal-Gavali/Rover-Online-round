import React from 'react'
import type { GroundStationState, WheelKey } from '../services/rovertelemetry'

interface LocomotionTabProps {
  state: GroundStationState
}

interface WheelMeta {
  key: WheelKey
  code: string
  name: string
  side: 'LEFT' | 'RIGHT'
  driver: string
  pwmPin: number
  dirPin: number
}

// Authoritative GPIO & Driver mapping from firmware/esp32_locomotion/esp32_locomotion.ino
const WHEEL_CONFIGS: WheelMeta[] = [
  { key: 'fl', code: 'FL', name: 'Front Left', side: 'LEFT', driver: 'Driver 1 (Front)', pwmPin: 27, dirPin: 14 },
  { key: 'ml', code: 'ML', name: 'Middle Left', side: 'LEFT', driver: 'Driver 2 (Middle)', pwmPin: 33, dirPin: 32 },
  { key: 'rl', code: 'RL', name: 'Rear Left', side: 'LEFT', driver: 'Driver 3 (Rear)', pwmPin: 23, dirPin: 22 },
  { key: 'fr', code: 'FR', name: 'Front Right', side: 'RIGHT', driver: 'Driver 1 (Front)', pwmPin: 25, dirPin: 26 },
  { key: 'mr', code: 'MR', name: 'Middle Right', side: 'RIGHT', driver: 'Driver 2 (Middle)', pwmPin: 18, dirPin: 19 },
  { key: 'rr', code: 'RR', name: 'Rear Right', side: 'RIGHT', driver: 'Driver 3 (Rear)', pwmPin: 21, dirPin: 13 },
]

function wheelCmdLabel(pwm: number): string {
  if (pwm === 0) return 'IDLE (0)'
  const pct = Math.round((Math.abs(pwm) / 255) * 100)
  return pwm > 0 ? `FWD ${pct}% (${pwm})` : `REV ${pct}% (${pwm})`
}

export const LocomotionTab: React.FC<LocomotionTabProps> = ({ state }) => {
  const {
    locomotionStatus,
    locomotionHeartbeatSeq,
    commandedDrive,
    wheelRpms,
    wheelEncoders,
    wheelStates,
    roverSpeed,
    batteryVoltage,
  } = state

  const isConnected = locomotionStatus === 'CONNECTED'
  const hasAnySensor = Object.keys(wheelRpms).length > 0 || Object.keys(wheelEncoders).length > 0

  const renderWheelSvg = (x: number, y: number, label: string, pwm: number, measuredState?: string) => {
    const active = pwm !== 0
    const fault = measuredState === 'FAULT'
    const fill = fault ? '#27272a' : active ? '#ffffff' : '#18181b'
    const textCol = fault ? '#ffffff' : active ? '#070708' : '#a1a1aa'
    const stroke = fault ? '#ffffff' : active ? '#ffffff' : '#3f3f46'

    return (
      <g key={label}>
        <rect
          x={x}
          y={y}
          width={38}
          height={52}
          rx={6}
          fill={fill}
          stroke={stroke}
          strokeWidth={fault ? 2 : 1.5}
          strokeDasharray={fault ? '4 2' : undefined}
        />
        <text
          x={x + 19}
          y={y + 30}
          textAnchor="middle"
          fill={textCol}
          fontSize="11"
          fontWeight="700"
          fontFamily="IBM Plex Mono, monospace"
        >
          {label}
        </text>
      </g>
    )
  }

  return (
    <>
      {/* 1. Top Status & Chassis Diagram */}
      <section className="gs-panel">
        <div className="gs-section-head">
          <div>
            <p className="gs-eyebrow">01 / LOCOMOTION SUBSYSTEM (6-MOTOR DIFFERENTIAL DRIVE)</p>
            <h2>Locomotion Telemetry &amp; Driver Monitor</h2>
          </div>
          <span className={`gs-status-badge ${isConnected ? 'active' : 'muted'}`}>
            <span className={`gs-dot ${isConnected ? 'inverted' : 'off'}`} />
            ESP32 LOCOMOTION: {locomotionStatus}
          </span>
        </div>

        <div className="gs-loco-split">
          {/* Monochrome Top-Down 6-Wheel Chassis Diagram */}
          <div className="gs-panel-inset" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <p className="gs-eyebrow" style={{ marginBottom: 10 }}>TOP-DOWN 6-WHEEL CHASSIS</p>
            <svg viewBox="0 0 260 280" width="240" height="260" aria-label="6-wheel chassis diagram">
              {/* Forward arrow */}
              <polygon points="130,8 122,22 138,22" fill={commandedDrive.active ? '#ffffff' : '#52525b'} />
              <text x="130" y="34" textAnchor="middle" fill="#a1a1aa" fontSize="9" fontFamily="IBM Plex Mono, monospace">
                FRONT
              </text>

              {/* Chassis body */}
              <rect x="68" y="44" width="124" height="202" rx="10" fill="#101012" stroke="#3f3f46" strokeWidth="1.5" />

              {/* Axles */}
              <line x1="48" y1="74" x2="212" y2="74" stroke="#3f3f46" strokeWidth="2" />
              <line x1="48" y1="145" x2="212" y2="145" stroke="#3f3f46" strokeWidth="2" />
              <line x1="48" y1="216" x2="212" y2="216" stroke="#3f3f46" strokeWidth="2" />

              {/* Left 3 wheels */}
              {renderWheelSvg(20, 48, 'FL', commandedDrive.leftPwm, wheelStates.fl)}
              {renderWheelSvg(20, 119, 'ML', commandedDrive.leftPwm, wheelStates.ml)}
              {renderWheelSvg(20, 190, 'RL', commandedDrive.leftPwm, wheelStates.rl)}

              {/* Right 3 wheels */}
              {renderWheelSvg(202, 48, 'FR', commandedDrive.rightPwm, wheelStates.fr)}
              {renderWheelSvg(202, 119, 'MR', commandedDrive.rightPwm, wheelStates.mr)}
              {renderWheelSvg(202, 190, 'RR', commandedDrive.rightPwm, wheelStates.rr)}

              {/* Side PWM readout inside chassis */}
              <text x="100" y="138" textAnchor="middle" fill="#71717a" fontSize="9" fontFamily="IBM Plex Mono, monospace">
                LEFT
              </text>
              <text x="100" y="155" textAnchor="middle" fill="#ffffff" fontSize="13" fontWeight="700" fontFamily="IBM Plex Mono, monospace">
                {commandedDrive.leftPercent}%
              </text>

              <text x="160" y="138" textAnchor="middle" fill="#71717a" fontSize="9" fontFamily="IBM Plex Mono, monospace">
                RIGHT
              </text>
              <text x="160" y="155" textAnchor="middle" fill="#ffffff" fontSize="13" fontWeight="700" fontFamily="IBM Plex Mono, monospace">
                {commandedDrive.rightPercent}%
              </text>

              <text x="130" y="268" textAnchor="middle" fill="#71717a" fontSize="9" fontFamily="IBM Plex Mono, monospace">
                {commandedDrive.label}
              </text>
            </svg>
          </div>

          {/* Commanded Mix & Measured Summary */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="gs-grid-4">
              <div className="gs-panel-inset">
                <p className="gs-eyebrow">COMMANDED INTENT</p>
                <div className="gs-metric-big" style={{ fontSize: 16, marginTop: 6 }}>{commandedDrive.label}</div>
                <div className="gs-metric-sub">Watchdog: 800 ms</div>
              </div>
              <div className="gs-panel-inset">
                <p className="gs-eyebrow">LEFT PWM (FL/ML/RL)</p>
                <div className="gs-metric-big" style={{ fontSize: 18, marginTop: 6 }}>{commandedDrive.leftPwm}</div>
                <div className="gs-metric-sub">{commandedDrive.leftPercent}% duty (-255..255)</div>
              </div>
              <div className="gs-panel-inset">
                <p className="gs-eyebrow">RIGHT PWM (FR/MR/RR)</p>
                <div className="gs-metric-big" style={{ fontSize: 18, marginTop: 6 }}>{commandedDrive.rightPwm}</div>
                <div className="gs-metric-sub">{commandedDrive.rightPercent}% duty (-255..255)</div>
              </div>
              <div className="gs-panel-inset">
                <p className="gs-eyebrow">MEASURED SPEED</p>
                <div className="gs-metric-big" style={{ fontSize: 18, marginTop: 6 }}>
                  {roverSpeed !== null ? `${roverSpeed.toFixed(2)} m/s` : '—'}
                </div>
                <div className="gs-metric-sub">
                  Batt: {batteryVoltage !== null ? `${batteryVoltage.toFixed(1)} V` : 'Not reported'}
                </div>
              </div>
            </div>

            <div className="gs-panel-inset">
              <div className="gs-card-head">
                <span className="gs-card-title">Controller Link &amp; Steering Logic (esp32_locomotion.ino)</span>
                <span className="gs-meta-tag">10.42.0.122 • UDP 4210</span>
              </div>
              <div className="gs-grid-2">
                <div>
                  <div className="gs-kv-row">
                    <span className="gs-kv-label">Heartbeat Sequence</span>
                    <span className="gs-kv-val">{locomotionHeartbeatSeq ?? '—'}</span>
                  </div>
                  <div className="gs-kv-row">
                    <span className="gs-kv-label">UDP Command Format</span>
                    <span className="gs-kv-val">DRIVE:&lt;L_PWM&gt;:&lt;R_PWM&gt;</span>
                  </div>
                  <div className="gs-kv-row">
                    <span className="gs-kv-label">Linear / Angular Input</span>
                    <span className="gs-kv-val">
                      {commandedDrive.linearThrottle.toFixed(2)} / {commandedDrive.angularThrottle.toFixed(2)}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="gs-kv-row">
                    <span className="gs-kv-label">Pivot Turn (A / D)</span>
                    <span className="gs-kv-val">Inner=0, Outer=FWD</span>
                  </div>
                  <div className="gs-kv-row">
                    <span className="gs-kv-label">Gentle Turn (W+A / W+D)</span>
                    <span className="gs-kv-val">Inner≤35%, Outer=100%</span>
                  </div>
                  <div className="gs-kv-row">
                    <span className="gs-kv-label">Sensor Feedback</span>
                    <span className="gs-kv-val">{hasAnySensor ? 'ATTACHED' : 'NO ENCODERS ATTACHED'}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. All 6 Wheel & Driver Channels */}
      <section className="gs-panel">
        <div className="gs-section-head">
          <div>
            <p className="gs-eyebrow">02 / 6 MOTOR CHANNELS • 3 DUAL-CHANNEL DRIVERS</p>
            <h3>Per-Wheel Pin Mapping, Commanded Output &amp; Sensor Feedback</h3>
          </div>
          <span className="gs-meta-tag">COMMANDED ≠ MEASURED</span>
        </div>

        <div className="gs-table-wrap">
          <table className="gs-table">
            <thead>
              <tr>
                <th>Wheel</th>
                <th>Side</th>
                <th>Driver Board</th>
                <th>ESP32 GPIOs (PWM / DIR)</th>
                <th>Commanded Output</th>
                <th>Measured RPM</th>
                <th>Encoder Ticks</th>
                <th>Measured State</th>
              </tr>
            </thead>
            <tbody>
              {WHEEL_CONFIGS.map((w) => {
                const sidePwm = w.side === 'LEFT' ? commandedDrive.leftPwm : commandedDrive.rightPwm
                const rpm = wheelRpms[w.key]
                const enc = wheelEncoders[w.key]
                const st = wheelStates[w.key]

                return (
                  <tr key={w.key}>
                    <td className="gs-mono"><strong>{w.code}</strong> ({w.name})</td>
                    <td className="gs-mono">{w.side}</td>
                    <td>{w.driver}</td>
                    <td className="gs-mono">PWM {w.pwmPin} / DIR {w.dirPin}</td>
                    <td className="gs-mono">{wheelCmdLabel(sidePwm)}</td>
                    <td className="gs-mono">{rpm !== undefined ? `${rpm} RPM` : 'NO SENSOR'}</td>
                    <td className="gs-mono">{enc !== undefined ? enc : 'NO SENSOR'}</td>
                    <td className="gs-mono">{st ?? (isConnected ? 'NO FEEDBACK' : 'OFFLINE')}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}
