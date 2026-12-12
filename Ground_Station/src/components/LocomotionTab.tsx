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

const WHEEL_CONFIGS: WheelMeta[] = [
  { key: 'fl', code: 'FL', name: 'Front Left', side: 'LEFT', driver: 'Driver 1', pwmPin: 27, dirPin: 14 },
  { key: 'ml', code: 'ML', name: 'Middle Left', side: 'LEFT', driver: 'Driver 2', pwmPin: 33, dirPin: 32 },
  { key: 'rl', code: 'RL', name: 'Rear Left', side: 'LEFT', driver: 'Driver 3', pwmPin: 23, dirPin: 22 },
  { key: 'fr', code: 'FR', name: 'Front Right', side: 'RIGHT', driver: 'Driver 1', pwmPin: 25, dirPin: 26 },
  { key: 'mr', code: 'MR', name: 'Middle Right', side: 'RIGHT', driver: 'Driver 2', pwmPin: 18, dirPin: 19 },
  { key: 'rr', code: 'RR', name: 'Rear Right', side: 'RIGHT', driver: 'Driver 3', pwmPin: 21, dirPin: 13 },
]

function wheelCmdLabel(pwm: number): string {
  if (pwm === 0) return 'IDLE'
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
  const steerVisualDeg = Math.max(-35, Math.min(35, commandedDrive.steeringAngleDeg))

  const renderWheelSvg = (
    x: number,
    y: number,
    label: string,
    pwm: number,
    measuredState?: string,
    tiltDeg = 0,
  ) => {
    const active = pwm !== 0
    const fault = measuredState === 'FAULT'
    const fill = fault ? '#27272a' : active ? '#ffffff' : '#18181b'
    const textCol = fault ? '#ffffff' : active ? '#070708' : '#a1a1aa'
    const stroke = fault ? '#ffffff' : active ? '#ffffff' : '#3f3f46'
    const cx = x + 19
    const cy = y + 26

    return (
      <g key={label} transform={tiltDeg !== 0 ? `rotate(${tiltDeg} ${cx} ${cy})` : undefined}>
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
          x={cx}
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
      <section className="gs-panel">
        <div className="gs-section-head">
          <h2>Locomotion</h2>
          <span className={`gs-status-badge ${isConnected ? 'active' : 'muted'}`}>
            <span className={`gs-dot ${isConnected ? 'inverted' : 'off'}`} />
            {locomotionStatus}
          </span>
        </div>

        <div className="gs-loco-split">
          <div className="gs-panel-inset" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <svg viewBox="0 0 260 280" width="240" height="260" aria-label="6-wheel chassis">
              <polygon points="130,8 122,22 138,22" fill={commandedDrive.active ? '#ffffff' : '#52525b'} />
              <text x="130" y="34" textAnchor="middle" fill="#a1a1aa" fontSize="9" fontFamily="IBM Plex Mono, monospace">
                FRONT
              </text>

              <rect x="68" y="44" width="124" height="202" rx="10" fill="#101012" stroke="#3f3f46" strokeWidth="1.5" />

              <line x1="48" y1="74" x2="212" y2="74" stroke="#3f3f46" strokeWidth="2" />
              <line x1="48" y1="145" x2="212" y2="145" stroke="#3f3f46" strokeWidth="2" />
              <line x1="48" y1="216" x2="212" y2="216" stroke="#3f3f46" strokeWidth="2" />

              {renderWheelSvg(20, 48, 'FL', commandedDrive.leftPwm, wheelStates.fl, steerVisualDeg)}
              {renderWheelSvg(20, 119, 'ML', commandedDrive.leftPwm, wheelStates.ml)}
              {renderWheelSvg(20, 190, 'RL', commandedDrive.leftPwm, wheelStates.rl)}

              {renderWheelSvg(202, 48, 'FR', commandedDrive.rightPwm, wheelStates.fr, steerVisualDeg)}
              {renderWheelSvg(202, 119, 'MR', commandedDrive.rightPwm, wheelStates.mr)}
              {renderWheelSvg(202, 190, 'RR', commandedDrive.rightPwm, wheelStates.rr)}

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

              <text x="130" y="268" textAnchor="middle" fill="#a1a1aa" fontSize="10" fontFamily="IBM Plex Mono, monospace">
                {commandedDrive.label} • {commandedDrive.steeringAngleDeg > 0 ? `+${commandedDrive.steeringAngleDeg}°` : `${commandedDrive.steeringAngleDeg}°`}
              </text>
            </svg>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="gs-grid-4">
              <div className="gs-panel-inset">
                <p className="gs-eyebrow">INTENT</p>
                <div className="gs-metric-big" style={{ fontSize: 16, marginTop: 6 }}>{commandedDrive.label}</div>
              </div>
              <div className="gs-panel-inset">
                <p className="gs-eyebrow">LEFT PWM</p>
                <div className="gs-metric-big" style={{ fontSize: 18, marginTop: 6 }}>{commandedDrive.leftPwm}</div>
                <div className="gs-metric-sub">{commandedDrive.leftPercent}%</div>
              </div>
              <div className="gs-panel-inset">
                <p className="gs-eyebrow">RIGHT PWM</p>
                <div className="gs-metric-big" style={{ fontSize: 18, marginTop: 6 }}>{commandedDrive.rightPwm}</div>
                <div className="gs-metric-sub">{commandedDrive.rightPercent}%</div>
              </div>
              <div className="gs-panel-inset">
                <p className="gs-eyebrow">STEERING SERVO</p>
                <div className="gs-metric-big" style={{ fontSize: 18, marginTop: 6 }}>
                  {commandedDrive.steeringAngleDeg > 0 ? `+${commandedDrive.steeringAngleDeg}°` : `${commandedDrive.steeringAngleDeg}°`}
                </div>
                <div className="gs-metric-sub">GPIO 4 • ±{commandedDrive.steeringLimitDeg}°</div>
              </div>
            </div>

            <div className="gs-panel-inset">
              <div className="gs-grid-2">
                <div>
                  <div className="gs-kv-row">
                    <span className="gs-kv-label">Endpoint</span>
                    <span className="gs-kv-val">10.42.0.122 : 4210</span>
                  </div>
                  <div className="gs-kv-row">
                    <span className="gs-kv-label">Heartbeat Seq</span>
                    <span className="gs-kv-val">{locomotionHeartbeatSeq ?? '—'}</span>
                  </div>
                  <div className="gs-kv-row">
                    <span className="gs-kv-label">Throttle (Lin / Ang)</span>
                    <span className="gs-kv-val">
                      {commandedDrive.linearThrottle.toFixed(2)} / {commandedDrive.angularThrottle.toFixed(2)}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="gs-kv-row">
                    <span className="gs-kv-label">Measured Speed</span>
                    <span className="gs-kv-val">
                      {roverSpeed !== null ? `${roverSpeed.toFixed(2)} m/s` : '—'}
                    </span>
                  </div>
                  <div className="gs-kv-row">
                    <span className="gs-kv-label">Battery</span>
                    <span className="gs-kv-val">
                      {batteryVoltage !== null ? `${batteryVoltage.toFixed(1)} V` : '—'}
                    </span>
                  </div>
                  <div className="gs-kv-row">
                    <span className="gs-kv-label">Watchdog</span>
                    <span className="gs-kv-val">800 ms</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="gs-panel">
        <div className="gs-section-head">
          <h3>Wheel Channels</h3>
        </div>

        <div className="gs-table-wrap">
          <table className="gs-table">
            <thead>
              <tr>
                <th>Wheel</th>
                <th>Side</th>
                <th>Driver</th>
                <th>GPIOs</th>
                <th>Commanded</th>
                <th>RPM</th>
                <th>Encoders</th>
                <th>State</th>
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
                    <td className="gs-mono"><strong>{w.code}</strong> · {w.name}</td>
                    <td className="gs-mono">{w.side}</td>
                    <td>{w.driver}</td>
                    <td className="gs-mono">PWM {w.pwmPin} / DIR {w.dirPin}</td>
                    <td className="gs-mono">{wheelCmdLabel(sidePwm)}</td>
                    <td className="gs-mono">{rpm !== undefined ? `${rpm}` : '—'}</td>
                    <td className="gs-mono">{enc !== undefined ? enc : '—'}</td>
                    <td className="gs-mono">{st ?? (isConnected ? 'READY' : 'OFFLINE')}</td>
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
