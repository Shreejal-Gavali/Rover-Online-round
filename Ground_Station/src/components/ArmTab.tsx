import React from 'react'
import type { GroundStationState } from '../services/rovertelemetry'
import type { GsTelemetryHistory } from '../hooks/useTelemetryHistory'
import { ArmKinematic2D } from './ArmKinematic2D'
import { TelemetryChart } from './TelemetryChart'

interface ArmTabProps {
  state: GroundStationState
  history: GsTelemetryHistory
}

const ACTUATOR_META = [
  {
    id: 'a1' as const,
    code: 'A1',
    name: 'Base Actuator',
    joint: 'Base / Shoulder',
    driver: 'Driver 1 • Ch 1',
    pwmPin: 25,
    dirPin: 26,
  },
  {
    id: 'a2' as const,
    code: 'A2',
    name: 'Elbow Actuator',
    joint: 'Elbow',
    driver: 'Driver 1 • Ch 2',
    pwmPin: 27,
    dirPin: 14,
  },
  {
    id: 'a3' as const,
    code: 'A3',
    name: 'Bucket Actuator',
    joint: 'Bucket',
    driver: 'Driver 2 • Ch 1',
    pwmPin: 33,
    dirPin: 32,
  },
]

export const ArmTab: React.FC<ArmTabProps> = ({ state, history }) => {
  const { armStatus, armHeartbeatSeq, armingState, commandedArm, armJoints } = state
  const isConnected = armStatus === 'CONNECTED'

  return (
    <>
      <section className="gs-panel">
        <div className="gs-section-head">
          <h2>Robotic Arm</h2>
          <span className={`gs-status-badge ${isConnected ? 'active' : 'muted'}`}>
            <span className={`gs-dot ${isConnected ? 'inverted' : 'off'}`} />
            {armStatus}
          </span>
        </div>

        <div className="gs-grid-2" style={{ marginBottom: 14 }}>
          <ArmKinematic2D
            a1Action={commandedArm.a1.action}
            a2Action={commandedArm.a2.action}
            a3Action={commandedArm.a3.action}
            isConnected={isConnected}
          />
          <TelemetryChart
            title="ACTUATOR DUTY & ACTIVITY"
            subtitle="Live % of actuators driven"
            unit="%"
            minY={0}
            maxY={100}
            height={210}
            series={[
              { label: 'ARM DUTY', data: history.armPct, color: '#ffffff' },
            ]}
          />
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
                  <span className="gs-kv-label">GPIOs</span>
                  <span className="gs-kv-val">PWM {act.pwmPin} / DIR {act.dirPin}</span>
                </div>
                <div className="gs-kv-row">
                  <span className="gs-kv-label">State</span>
                  <span className="gs-kv-val">{cmd.cmdState}</span>
                </div>
                <div className="gs-kv-row">
                  <span className="gs-kv-label">Feedback</span>
                  <span className="gs-kv-val">—</span>
                </div>
              </article>
            )
          })}
        </div>
      </section>

      <section className="gs-panel">
        <div className="gs-grid-4">
          <div className="gs-panel-inset">
            <p className="gs-eyebrow">ENDPOINT</p>
            <div className="gs-kv-val" style={{ marginTop: 6 }}>USB Serial : 115200</div>
          </div>
          <div className="gs-panel-inset">
            <p className="gs-eyebrow">HEARTBEAT SEQ</p>
            <div className="gs-kv-val" style={{ marginTop: 6 }}>{armHeartbeatSeq ?? '—'}</div>
          </div>
          <div className="gs-panel-inset">
            <p className="gs-eyebrow">ARMING</p>
            <div className="gs-kv-val" style={{ marginTop: 6 }}>{armingState}</div>
          </div>
          <div className="gs-panel-inset">
            <p className="gs-eyebrow">WATCHDOG</p>
            <div className="gs-kv-val" style={{ marginTop: 6 }}>800 ms</div>
          </div>
        </div>

        {Object.keys(armJoints).length > 0 && (
          <div className="gs-panel-inset" style={{ marginTop: 14 }}>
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
