import './App.css'
import { useRoverTelemetry } from './services/rovertelemetry'

const wheels = [
  { id: 'FL', name: 'Front Left' },
  { id: 'FM', name: 'Front Middle' },
  { id: 'FR', name: 'Front Right' },
  { id: 'RL', name: 'Rear Left' },
  { id: 'RM', name: 'Rear Middle' },
  { id: 'RR', name: 'Rear Right' },
]

function App() {
  const {
    connectionStatus,
    messageStatus,
    snapshot,
    lastMessageReceived,
    error,
  } = useRoverTelemetry()

  const telemetry = snapshot?.telemetry ?? []

  const getSample = (name: string) =>
    telemetry.find((sample) => sample.name === name)

  const speed = getSample('rover_speed')
  const battery = getSample('battery_voltage')

  const connectionLabel = {
    connecting: 'Connecting',
    connected: 'Connected',
    disconnected: 'Disconnected',
    error: 'Connection error',
  }[connectionStatus]

  const validSamples = telemetry.filter(
    (sample) => sample.validity === 'valid',
  )

  const dataQuality =
    messageStatus === 'valid'
      ? `${validSamples.length} valid samples`
      : messageStatus === 'invalid'
        ? 'Invalid message'
        : 'Waiting for data'

  const formatSample = (
    sample: typeof speed,
  ) => {
    if (!sample || sample.validity !== 'valid' || sample.value === null) {
      return '—'
    }

    return `${sample.value}${sample.unit ? ` ${sample.unit}` : ''}`
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">R</div>
          <div>
            <h1>ROVER <span>GROUND STATION</span></h1>
            <p>GS / MONITORING INTERFACE</p>
          </div>
        </div>

        <div className="topbar-right">
          <div className="environment-tag">
            <span className={`status-dot ${connectionStatus === 'connected' ? 'amber' : 'gray'}`} />
            GS · SIMULATOR
          </div>
          <div className="clock-label">
            {lastMessageReceived
              ? `LAST DATA — ${new Date(lastMessageReceived).toLocaleTimeString()}`
              : 'WAITING FOR TELEMETRY'}
          </div>
        </div>
      </header>

      <main className="dashboard">
        <section className="overview-row">
          <div>
            <p className="eyebrow">ROVER / ONLINE QUALIFYING ROUND</p>
            <h2>Ground Station <span>GS</span></h2>
            <p className="subheading">
              Rover telemetry, system health and situational awareness
            </p>
          </div>

          <div className="mode-card">
            <div>
              <p className="eyebrow">SELECTED MODE</p>
              <strong>NOT REPORTED</strong>
            </div>
            <div className="mode-divider" />
            <div>
              <p className="eyebrow">CONFIRMED MODE</p>
              <strong className="muted">NOT CONFIRMED</strong>
            </div>
          </div>
        </section>

        <section className="connection-grid">
          <StatusCard
            label="BACKEND CONNECTION"
            value={connectionLabel}
            detail={
              error ?? 'WebSocket telemetry connection'
            }
            status={connectionStatus === 'connected' ? 'amber' : 'gray'}
          />

          <StatusCard
            label="ROVER SPEED"
            value={formatSample(speed)}
            detail={
              speed
                ? `Source: ${speed.source}`
                : 'No speed telemetry received'
            }
            status={speed?.validity === 'valid' ? 'amber' : 'gray'}
          />

          <StatusCard
            label="DATA QUALITY"
            value={dataQuality}
            detail={
              snapshot
                ? `Message source: ${snapshot.data_source}`
                : 'Waiting for validated data'
            }
            status={messageStatus === 'valid' ? 'amber' : 'gray'}
          />

          <StatusCard
            label="CAMERA"
            value="Unavailable"
            detail="Video stream not configured"
            status="gray"
          />
        </section>

        <section className="section-block">
          <div className="section-heading">
            <div>
              <p className="eyebrow">01 / LOCOMOTION</p>
              <h3>Wheel telemetry</h3>
            </div>
            <span className="section-meta">6 CHANNELS</span>
          </div>

          <div className="wheel-grid">
            {wheels.map((wheel) => (
              <article className="panel wheel-card" key={wheel.id}>
                <div className="wheel-heading">
                  <div className="wheel-id">{wheel.id}</div>
                  <span className="unavailable-label">NO DATA</span>
                </div>
                <p className="wheel-name">{wheel.name}</p>
                <div className="wheel-reading">
                  <span>—</span>
                  <small>RPM</small>
                </div>
                <div className="reading-divider" />
                <div className="reading-footer">
                  <span>Encoder count</span>
                  <strong>—</strong>
                </div>
              </article>
            ))}
          </div>
          <p className="panel-note">
            Wheel readings will appear when validated encoder telemetry is received.
          </p>
        </section>

        <section className="section-block">
          <div className="section-heading">
            <div>
              <p className="eyebrow">02 / SUBSYSTEMS</p>
              <h3>Rover systems</h3>
            </div>
            <span className="section-meta">GS MONITORING</span>
          </div>

          <div className="systems-grid">
            <article className="panel system-panel arm-panel">
              <div className="panel-title-row">
                <div>
                  <p className="eyebrow">SUBSYSTEM 01 / SHARED WITH CS</p>
                  <h4>Arm visualisation</h4>
                </div>
                <span className="status-pill neutral">FEEDBACK UNAVAILABLE</span>
              </div>

              <div className="arm-visualisation">
                <div className="arm-visual-placeholder">
                  <div className="arm-joint arm-joint-base" />
                  <div className="arm-link arm-link-one" />
                  <div className="arm-joint arm-joint-middle" />
                  <div className="arm-link arm-link-two" />
                  <div className="arm-joint arm-joint-end" />
                </div>
                <div className="arm-pose-status">
                  <strong>POSE UNKNOWN</strong>
                  <span>Waiting for validated arm position feedback</span>
                </div>
              </div>

              <div className="arm-data-grid">
                <div>
                  <span>Segment 1</span>
                  <strong>—</strong>
                  <small>Position unavailable</small>
                </div>
                <div>
                  <span>Segment 2</span>
                  <strong>—</strong>
                  <small>Position unavailable</small>
                </div>
              </div>

              <div className="system-footnote">
                Measured arm position will be visualised when feedback is available.
                Commanded and measured positions will remain distinct.
              </div>
            </article>

            <article className="panel system-panel">
              <div className="panel-title-row">
                <div>
                  <p className="eyebrow">SUBSYSTEM 02 / SHARED WITH CS</p>
                  <h4>Camera feed</h4>
                </div>
                <span className="status-pill neutral">UNAVAILABLE</span>
              </div>

              <div className="camera-placeholder">
                <div className="camera-crosshair">+</div>
                <p>VIDEO FEED UNAVAILABLE</p>
                <span>Camera stream not configured</span>
              </div>

              <div className="system-footnote">
                The same rover camera source is intended to serve both GS and CS.
              </div>
            </article>

            <article className="panel system-panel">
              <div className="panel-title-row">
                <div>
                  <p className="eyebrow">SUBSYSTEM 03</p>
                  <h4>Simulator telemetry</h4>
                </div>
                <span className="status-pill neutral">
                  {battery?.validity === 'valid' ? 'DATA RECEIVED' : 'AWAITING DATA'}
                </span>
              </div>
              <div className="temperature-reading">
                <span>{formatSample(battery).replace(' V', '')}</span>
                <small>V</small>
              </div>
              <p className="system-caption">Battery voltage · simulated</p>
              <div className="system-footnote">
                This is simulator output, not a measurement from the rover.
              </div>
            </article>
          </div>
        </section>

        <section className="bottom-grid">
          <article className="panel alerts-panel">
            <div className="section-heading compact-heading">
              <div>
                <p className="eyebrow">03 / EVENT MONITOR</p>
                <h3>Alerts & events</h3>
              </div>
              <span className="section-meta">0 EVENTS</span>
            </div>
            <div className="empty-state">
              <span className="empty-state-icon">i</span>
              <div>
                <strong>No incoming events</strong>
                <p>Event monitoring is awaiting an event source.</p>
              </div>
            </div>
          </article>

          <article className="panel logging-panel">
            <div className="section-heading compact-heading">
              <div>
                <p className="eyebrow">04 / DATA RECORDING</p>
                <h3>Telemetry logger</h3>
              </div>
            </div>
            <div className="logger-status">
              <span className="status-dot gray" />
              <strong>Not configured</strong>
            </div>
            <p className="system-caption">
              Laptop-side logging service has not been connected.
            </p>
          </article>
        </section>

        <section className="gs-role-note">
          <span className="status-dot gray" />
          <div>
            <strong>GROUND STATION / MONITORING ONLY</strong>
            <p>
              Driving and arm operation belong to the separate Control Station (CS).
              GS does not issue rover movement or actuator commands.
            </p>
          </div>
        </section>

        <footer className="dashboard-footer">
          <span>ROVER GROUND STATION · GS</span>
          <span>
            {snapshot
              ? 'SIMULATOR DATA · HARDWARE NOT CONNECTED'
              : 'WAITING FOR BACKEND TELEMETRY'}
          </span>
        </footer>
      </main>
    </div>
  )
}

type StatusCardProps = {
  label: string
  value: string
  detail: string
  status: 'amber' | 'gray'
}

function StatusCard({ label, value, detail, status }: StatusCardProps) {
  return (
    <article className="panel connection-card">
      <div className="connection-label">
        <span className={`status-dot ${status}`} />
        <p className="eyebrow">{label}</p>
      </div>
      <strong className="connection-value">{value}</strong>
      <p className="connection-detail">{detail}</p>
    </article>
  )
}

export default App
