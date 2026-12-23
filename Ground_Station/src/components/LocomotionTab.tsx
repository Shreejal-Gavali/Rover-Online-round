import React from 'react'
import type { GroundStationState, WheelKey } from '../services/rovertelemetry'
import type { GsTelemetryHistory } from '../hooks/useTelemetryHistory'
import { RockerBogie3D } from './RockerBogie3D'
import { formatSteerDeg } from '../services/steerCommanded'
import { TelemetryChart } from './TelemetryChart'

interface LocomotionTabProps {
  state: GroundStationState
  history: GsTelemetryHistory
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

export const LocomotionTab: React.FC<LocomotionTabProps> = ({ state, history }) => {
  const {
    locomotionStatus,
    locomotionHeartbeatSeq,
    commandedDrive,
    steerCommandedDeg,
    wheelRpms,
    wheelEncoders,
    wheelStates,
    roverSpeed,
    batteryVoltage,
  } = state

  const isConnected = locomotionStatus === 'CONNECTED'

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
          <RockerBogie3D
            locomotionStatus={locomotionStatus}
            leftPower={commandedDrive.leftPwm / 255}
            rightPower={commandedDrive.rightPwm / 255}
            steerCommandedDeg={steerCommandedDeg}
            wheelStates={wheelStates}
            activeDirection={commandedDrive.label}
          />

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
                <p className="gs-eyebrow">STEERING (COMMANDED)</p>
                <div className="gs-metric-big" style={{ fontSize: 18, marginTop: 6 }}>
                  FL {formatSteerDeg(steerCommandedDeg, 0)} • FR {formatSteerDeg(steerCommandedDeg, 1)}
                </div>
                <div className="gs-metric-sub">
                  RL {formatSteerDeg(steerCommandedDeg, 2)} • RR {formatSteerDeg(steerCommandedDeg, 3)} • 90° = straight
                </div>
              </div>
            </div>

            <TelemetryChart
              title="DRIVE POWER & STEERING TREND"
              unit=""
              minY={0}
              maxY={100}
              height={95}
              series={[
                { label: 'L%', data: history.leftPct, color: '#ffffff' },
                { label: 'R%', data: history.rightPct, color: '#a1a1aa', dashed: true },
              ]}
            />

            <div className="gs-panel-inset">
              <div className="gs-grid-2">
                <div>
                  <div className="gs-kv-row">
                    <span className="gs-kv-label">Endpoint</span>
                    <span className="gs-kv-val">USB Serial : 115200</span>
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
