import React from 'react'
import type { GroundStationState } from '../services/rovertelemetry'

interface ArmTabProps {
  state: GroundStationState
}

const ACTUATOR_META = [
  {
    id: 'a1' as const,
    code: 'A1',
    name: 'Base Actuator',
    joint: 'Base / Shoulder Joint',
    keys: 'U (Extend) / J (Retract)',
    driver: 'Driver 1 • Channel 1',
    pwmPin: 25,
    dirPin: 26,
  },
  {
    id: 'a2' as const,
    code: 'A2',
    name: 'Elbow Actuator',
    joint: 'Elbow / Middle Joint',
    keys: 'I (Extend) / K (Retract)',
    driver: 'Driver 1 • Channel 2',
    pwmPin: 27,
    dirPin: 14,
  },
  {
    id: 'a3' as const,
    code: 'A3',
    name: 'Bucket Actuator',
    joint: 'Bucket / End-Effector Joint',
    keys: 'O (Extend) / L (Retract)',
    driver: 'Driver 2 • Channel 1',
    pwmPin: 33,
    dirPin: 32,
  },
]

export const ArmTab: React.FC<ArmTabProps> = ({ state }) => {
  const { armStatus, armHeartbeatSeq, armingState, commandedArm, armJoints } = state
  const isConnected = armStatus === 'CONNECTED'

  return (
    <>
      <section className="gs-panel">
        <div className="gs-section-head">
          <div>
            <p className="gs-eyebrow">01 / ROBOTIC ARM SUBSYSTEM (3× 12V LINEAR ACTUATORS)</p>
            <h2>Arm Actuator Monitor (Hold-to-Run • Read-Only)</h2>
          </div>
          <span className={`gs-status-badge ${isConnected ? 'active' : 'muted'}`}>
            <span className={`gs-dot ${isConnected ? 'inverted' : 'off'}`} />
            ESP32 ARM: {armStatus}
          </span>
        </div>

        <div className="gs-grid-3">
          {ACTUATOR_META.map((act) => {
            const cmd = commandedArm[act.id]
            return (
              <article
                key={act.id}
                className={`gs-actuator-card ${cmd.active ? 'active' : ''}`}
              >
                <div className="gs-card-head">
                  <div>
                    <p className="gs-eyebrow">{act.code} • {act.driver}</p>
                    <h3 style={{ margin: '4px 0 0', fontSize: 15 }}>{act.name}</h3>
                  </div>
                  <span className={`gs-status-badge ${cmd.active ? 'active' : 'muted'}`}>
                    {cmd.action}
                  </span>
                </div>

                <div className="gs-kv-row">
                  <span className="gs-kv-label">Joint</span>
                  <span className="gs-kv-val">{act.joint}</span>
                </div>
                <div className="gs-kv-row">
                  <span className="gs-kv-label">CS Keybinds</span>
                  <span className="gs-kv-val">{act.keys}</span>
                </div>
                <div className="gs-kv-row">
                  <span className="gs-kv-label">ESP32 GPIOs</span>
                  <span className="gs-kv-val">PWM {act.pwmPin} / DIR {act.dirPin}</span>
                </div>
                <div className="gs-kv-row">
                  <span className="gs-kv-label">Command State</span>
                  <span className="gs-kv-val">{cmd.cmdState}</span>
                </div>
                <div className="gs-kv-row">
                  <span className="gs-kv-label">Measured Feedback</span>
                  <span className="gs-kv-val">UNCALIBRATED (NO SENSORS)</span>
                </div>
              </article>
            )
          })}
        </div>
      </section>

      <section className="gs-panel">
        <div className="gs-section-head">
          <div>
            <p className="gs-eyebrow">02 / ARM CONTROLLER PROTOCOL &amp; SAFETY</p>
            <h3>ESP32 Arm Link Diagnostics</h3>
          </div>
          <span className="gs-meta-tag">ARMING: {armingState}</span>
        </div>

        <div className="gs-grid-2">
          <div className="gs-panel-inset">
            <div className="gs-kv-row">
              <span className="gs-kv-label">Controller Identity</span>
              <span className="gs-kv-val">esp32_arm</span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Network Addressing</span>
              <span className="gs-kv-val">DHCP (10.42.0.x) • UDP 4211</span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Heartbeat Sequence</span>
              <span className="gs-kv-val">{armHeartbeatSeq ?? '—'}</span>
            </div>
          </div>

          <div className="gs-panel-inset">
            <div className="gs-kv-row">
              <span className="gs-kv-label">Stroke &amp; Speed Spec</span>
              <span className="gs-kv-val">100 mm @ 7 mm/s (~14.3 s full)</span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Limit Switches</span>
              <span className="gs-kv-val">NONE (Hold-to-Run Only)</span>
            </div>
            <div className="gs-kv-row">
              <span className="gs-kv-label">Deadman Watchdog</span>
              <span className="gs-kv-val">800 ms ESP32 / 150 ms CS Keepalive</span>
            </div>
          </div>
        </div>

        {Object.keys(armJoints).length > 0 && (
          <div className="gs-panel-inset" style={{ marginTop: 14 }}>
            <p className="gs-eyebrow" style={{ marginBottom: 8 }}>OPTIONAL JOINT TELEMETRY SAMPLES</p>
            {Object.entries(armJoints).map(([k, v]) => (
              <div className="gs-kv-row" key={k}>
                <span className="gs-kv-label">{k}</span>
                <span className="gs-kv-val">{v}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  )
}
