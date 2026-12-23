import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createThrottledRefresh } from './historyRefresh'
import { STEER_STALE_MS, steerFromMessage, type SteerAngles } from './steerCommanded'

export type LinkStatus = 'CONNECTING' | 'CONNECTED' | 'STALE' | 'RECONNECTING' | 'DISCONNECTED'
export type ArmingState = 'DISARMED' | 'ARMED' | 'FAULT_LATCHED'
export type ArmAction = 'EXTEND' | 'RETRACT' | 'STOP'
export type DriveIntent = 'FORWARD' | 'REVERSE' | 'LEFT' | 'RIGHT' | 'STOP'

export interface TelemetryValue {
  name: string
  value: number | string | boolean | null
  unit: string | null
  validity: 'valid' | 'invalid' | 'unavailable'
  timestamp: string
  source: string
  sequence: number
}

export interface Pi5SystemMetrics {
  cpu_temp_c?: number
  cpu_usage_percent?: number
  ram_total_mb?: number
  ram_used_mb?: number
  ram_available_mb?: number
  ram_percent?: number
  disk_total_gb?: number
  disk_used_gb?: number
  disk_free_gb?: number
  disk_percent?: number
  uptime_seconds?: number
  software_health?: string
  timestamp?: string
  telemetry_age_seconds?: number
}

export interface ModeContext {
  selected_mode: string | null
  confirmed_mode: string | null
  autonomy_active: boolean | null
}

export interface TelemetrySnapshot {
  schema_version: '1.0'
  message_type: 'telemetry_snapshot'
  data_source: string
  devices?: {
    pi5_gateway?: boolean
    esp32_locomotion?: boolean
    esp32_arm?: boolean
  }
  gateway_status?: {
    connected?: boolean
    link_state?: string
    telemetry_age_seconds?: number
    system_metrics?: Pi5SystemMetrics
  }
  system_metrics?: Pi5SystemMetrics | null
  mode_context: ModeContext | null
  telemetry: TelemetryValue[]
  last_message_time: string | null
}

export interface SystemStatusResponse {
  system_mode: string
  software_arming_state: ArmingState
  hardware_drive_authorized: boolean
  gateway_link_state: string
  drive_controller_link: string
  arm_controller_link: string
  active_fault: string | null
  server_time: string
}

export interface CommandHistoryItem {
  cmd_id: string
  created_at: string
  target_subsystem: 'drive' | 'arm' | string
  command_type: string
  payload_text: string
  final_lifecycle_state: string
  ack_received_at: string | null
  round_trip_latency_ms: number | null
  error_details: string | null
}

export interface MonitorEvent {
  id: string
  timestamp: string
  severity: 'INFO' | 'WARN' | 'ERROR'
  source: 'BACKEND_WS' | 'PI5_GATEWAY' | 'LOCOMOTION' | 'ARM' | 'SAFETY'
  message: string
}

export interface CommandedDriveState {
  intent: DriveIntent
  label: string
  linearThrottle: number
  angularThrottle: number
  steeringAngleDeg: number
  steeringLimitDeg: number
  leftPwm: number
  rightPwm: number
  leftPercent: number
  rightPercent: number
  active: boolean
  timestampMs: number
  cmdState: string
}

export interface CommandedArmActuatorState {
  action: ArmAction
  active: boolean
  timestampMs: number
  cmdState: string
}

export type WheelKey = 'fl' | 'ml' | 'rl' | 'fr' | 'mr' | 'rr'

export interface GroundStationState {
  backendWsStatus: LinkStatus
  pi5Status: LinkStatus
  locomotionStatus: LinkStatus
  armStatus: LinkStatus
  armingState: ArmingState
  systemMode: string
  hardwareDriveAuthorized: boolean
  activeFault: string | null
  modeContext: ModeContext | null
  latencyMs: number | null
  dataSource: string
  pi5Metrics: Pi5SystemMetrics | null
  telemetryAgeSeconds: number | null
  lastMessageTime: string | null
  telemetry: TelemetryValue[]
  wheelRpms: Partial<Record<WheelKey, number>>
  wheelEncoders: Partial<Record<WheelKey, number>>
  wheelStates: Partial<Record<WheelKey, string>>
  roverSpeed: number | null
  batteryVoltage: number | null
  armJoints: Record<string, number>
  locomotionHeartbeatSeq: number | null
  armHeartbeatSeq: number | null
  commandedDrive: CommandedDriveState
  // Commanded steering servo angles FL, FR, RL, RR (90 = straight); null = unknown
  steerCommandedDeg: SteerAngles | null
  commandedArm: Record<'a1' | 'a2' | 'a3', CommandedArmActuatorState>
  commandHistory: CommandHistoryItem[]
  events: MonitorEvent[]
  httpBaseUrl: string
  wsUrl: string
  clearEvents: () => void
}

const DEADMAN_TIMEOUT_MS = 800
const RECONNECT_DELAY_MS = 2500
const STATUS_POLL_MS = 2000
// Each drive/arm command's lifecycle message triggers a history refresh, at most
// this often: a held key (repeated every 150 ms) stays fresher than the 800 ms
// deadman, and a release shows IDLE within ~0.3 s, at <= 4 requests/s.
const HISTORY_REFRESH_MIN_MS = 250
// The Backend stores a drive row just after it sends the lifecycle message.
const HISTORY_REFRESH_SETTLE_MS = 100
const MAX_EVENTS = 150

function resolveUrls() {
  let queryBackend = ''
  if (typeof window !== 'undefined' && window.location?.search) {
    const param = new URLSearchParams(window.location.search).get('backend')?.trim() || ''
    if (param) {
      queryBackend = /^https?:\/\//i.test(param) ? param : `http://${param}:8000`
      try {
        window.localStorage.setItem('gs_backend_http_url', queryBackend)
      } catch {
        // Ignore storage restrictions
      }
    }
  }

  let storedBackend = ''
  if (!queryBackend && typeof window !== 'undefined') {
    try {
      storedBackend = window.localStorage.getItem('gs_backend_http_url') || ''
    } catch {
      storedBackend = ''
    }
  }

  const hostFallback =
    typeof window !== 'undefined' && window.location?.hostname
      ? `http://${window.location.hostname}:8000`
      : 'http://127.0.0.1:8000'

  const httpBaseUrl =
    (
      (import.meta.env.VITE_ROVER_BACKEND_HTTP_URL as string | undefined) ||
      (import.meta.env.VITE_ROVER_HTTP_URL as string | undefined) ||
      queryBackend ||
      storedBackend ||
      hostFallback
    ).replace(/\/+$/, '')

  let wsUrl = (import.meta.env.VITE_ROVER_BACKEND_WS_URL as string | undefined) || ''
  if (!wsUrl) {
    try {
      const parsed = new URL(httpBaseUrl)
      const proto = parsed.protocol === 'https:' ? 'wss:' : 'ws:'
      wsUrl = `${proto}//${parsed.host}/ws/operator`
    } catch {
      wsUrl = 'ws://127.0.0.1:8000/ws/operator'
    }
  }

  const operatorToken =
    (import.meta.env.VITE_OPERATOR_TOKEN as string | undefined) ||
    'dev-operator-secret-2026'

  return { httpBaseUrl, wsUrl, operatorToken }
}

/**
 * Mirrors RaspberryPi/gateway_client.py + firmware/esp32_locomotion/esp32_locomotion.ino
 * differential steering mix so GS displays the exact PWM driven on Left & Right channels.
 */
export function computeCommandedDriveFromPayload(
  payloadText: string,
  timestampMs: number,
  cmdState: string,
  nowMs: number,
  isArmed: boolean,
): CommandedDriveState {
  const idle: CommandedDriveState = {
    intent: 'STOP',
    label: 'IDLE',
    linearThrottle: 0,
    angularThrottle: 0,
    steeringAngleDeg: 0,
    steeringLimitDeg: 45,
    leftPwm: 0,
    rightPwm: 0,
    leftPercent: 0,
    rightPercent: 0,
    active: false,
    timestampMs,
    cmdState,
  }

  if (!isArmed || nowMs - timestampMs > DEADMAN_TIMEOUT_MS) {
    return idle
  }
  if (cmdState === 'REJECTED' || cmdState === 'TIMED_OUT' || cmdState === 'FAILED') {
    return idle
  }

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(payloadText) as Record<string, unknown>
  } catch {
    return idle
  }

  const intentRaw = String(parsed.intent ?? 'STOP').toUpperCase()
  const intent: DriveIntent =
    intentRaw === 'FORWARD' ||
    intentRaw === 'REVERSE' ||
    intentRaw === 'LEFT' ||
    intentRaw === 'RIGHT'
      ? intentRaw
      : 'STOP'

  const lin = Number(parsed.linear_throttle ?? 0) || 0
  const ang = Number(parsed.angular_throttle ?? 0) || 0
  const steerLimit =
    parsed.steering_limit_deg !== undefined && parsed.steering_limit_deg !== null
      ? Math.max(0, Math.min(180, Number(parsed.steering_limit_deg) || 45))
      : 45
  const explicitSteer = parsed.steering_angle_deg

  let steerDeg = 0
  if (explicitSteer !== undefined && explicitSteer !== null) {
    steerDeg = Math.round(Math.max(-180, Math.min(180, Number(explicitSteer) || 0)))
  } else if (Math.abs(ang) >= 0.05) {
    steerDeg = Math.round((ang > 0 ? 1 : -1) * steerLimit)
  }

  if (intent === 'STOP' || (Math.abs(lin) < 0.01 && Math.abs(ang) < 0.01)) {
    return { ...idle, steeringLimitDeg: steerLimit }
  }

  let leftPwm = 0
  let rightPwm = 0
  let label: string = intent

  if (Math.abs(lin) >= 0.05 && Math.abs(ang) >= 0.05) {
    const outerPwm = Math.round(Math.min(1, Math.abs(lin)) * 255)
    const innerRatio = Math.max(0.55, 1 - 0.45 * Math.min(1, Math.abs(ang)))
    const innerPwm = Math.round(outerPwm * innerRatio)
    const sign = lin >= 0 ? 1 : -1
    if (ang < 0) {
      leftPwm = sign * innerPwm
      rightPwm = sign * outerPwm
      label = sign > 0 ? 'GENTLE LEFT' : 'REV LEFT'
    } else {
      leftPwm = sign * outerPwm
      rightPwm = sign * innerPwm
      label = sign > 0 ? 'GENTLE RIGHT' : 'REV RIGHT'
    }
  } else if (Math.abs(lin) >= 0.05) {
    const pwm = Math.round(Math.max(-1, Math.min(1, lin)) * 255)
    leftPwm = pwm
    rightPwm = pwm
    label = pwm >= 0 ? 'FORWARD' : 'REVERSE'
  } else if (Math.abs(ang) >= 0.05) {
    const pwm = Math.round(Math.min(1, Math.abs(ang)) * 255)
    if (ang < 0) {
      leftPwm = 0
      rightPwm = pwm
      label = 'PIVOT LEFT'
    } else {
      leftPwm = pwm
      rightPwm = 0
      label = 'PIVOT RIGHT'
    }
  }

  return {
    intent,
    label,
    linearThrottle: lin,
    angularThrottle: ang,
    steeringAngleDeg: steerDeg,
    steeringLimitDeg: steerLimit,
    leftPwm,
    rightPwm,
    leftPercent: Math.round((leftPwm / 255) * 100),
    rightPercent: Math.round((rightPwm / 255) * 100),
    active: leftPwm !== 0 || rightPwm !== 0 || steerDeg !== 0,
    timestampMs,
    cmdState,
  }
}

const DEFAULT_ARM_STATE: Record<'a1' | 'a2' | 'a3', CommandedArmActuatorState> = {
  a1: { action: 'STOP', active: false, timestampMs: 0, cmdState: 'IDLE' },
  a2: { action: 'STOP', active: false, timestampMs: 0, cmdState: 'IDLE' },
  a3: { action: 'STOP', active: false, timestampMs: 0, cmdState: 'IDLE' },
}

const DEFAULT_DRIVE_STATE: CommandedDriveState = {
  intent: 'STOP',
  label: 'IDLE',
  linearThrottle: 0,
  angularThrottle: 0,
  steeringAngleDeg: 0,
  steeringLimitDeg: 45,
  leftPwm: 0,
  rightPwm: 0,
  leftPercent: 0,
  rightPercent: 0,
  active: false,
  timestampMs: 0,
  cmdState: 'IDLE',
}

export function useGroundStationTelemetry(): GroundStationState {
  const { httpBaseUrl, wsUrl, operatorToken } = useMemo(() => resolveUrls(), [])

  const [backendWsStatus, setBackendWsStatus] = useState<LinkStatus>('CONNECTING')
  const [pi5Status, setPi5Status] = useState<LinkStatus>('DISCONNECTED')
  const [locomotionStatus, setLocomotionStatus] = useState<LinkStatus>('DISCONNECTED')
  const [armStatus, setArmStatus] = useState<LinkStatus>('DISCONNECTED')

  const [armingState, setArmingState] = useState<ArmingState>('DISARMED')
  const [systemMode, setSystemMode] = useState<string>('UNKNOWN')
  const [hardwareDriveAuthorized, setHardwareDriveAuthorized] = useState<boolean>(false)
  const [activeFault, setActiveFault] = useState<string | null>(null)

  const [modeContext, setModeContext] = useState<ModeContext | null>(null)
  const [steerCmd, setSteerCmd] = useState<{ deg: SteerAngles | null; atMs: number }>({ deg: null, atMs: 0 })
  const [latencyMs, setLatencyMs] = useState<number | null>(null)
  const [dataSource, setDataSource] = useState<string>('hardware')
  const [pi5Metrics, setPi5Metrics] = useState<Pi5SystemMetrics | null>(null)
  const [telemetryAgeSeconds, setTelemetryAgeSeconds] = useState<number | null>(null)
  const [lastMessageTime, setLastMessageTime] = useState<string | null>(null)
  const [telemetry, setTelemetry] = useState<TelemetryValue[]>([])

  const [wheelRpms, setWheelRpms] = useState<Partial<Record<WheelKey, number>>>({})
  const [wheelEncoders, setWheelEncoders] = useState<Partial<Record<WheelKey, number>>>({})
  const [wheelStates, setWheelStates] = useState<Partial<Record<WheelKey, string>>>({})
  const [roverSpeed, setRoverSpeed] = useState<number | null>(null)
  const [batteryVoltage, setBatteryVoltage] = useState<number | null>(null)
  const [armJoints, setArmJoints] = useState<Record<string, number>>({})
  const [locomotionHeartbeatSeq, setLocomotionHeartbeatSeq] = useState<number | null>(null)
  const [armHeartbeatSeq, setArmHeartbeatSeq] = useState<number | null>(null)

  const [commandHistory, setCommandHistory] = useState<CommandHistoryItem[]>([])
  const [events, setEvents] = useState<MonitorEvent[]>([])
  const [nowMs, setNowMs] = useState<number>(() => Date.now())

  const prevLinksRef = useRef({
    pi5: 'DISCONNECTED' as LinkStatus,
    loco: 'DISCONNECTED' as LinkStatus,
    arm: 'DISCONNECTED' as LinkStatus,
    arming: 'DISARMED' as ArmingState,
    fault: null as string | null,
  })

  const pushEvent = useCallback(
    (
      severity: MonitorEvent['severity'],
      source: MonitorEvent['source'],
      message: string,
    ) => {
      const entry: MonitorEvent = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toISOString(),
        severity,
        source,
        message,
      }
      setEvents((prev) => [entry, ...prev.slice(0, MAX_EVENTS - 1)])
    },
    [],
  )

  const clearEvents = useCallback(() => setEvents([]), [])

  // 200ms clock tick so 800ms deadman watchdog expiry updates UI accurately
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 200)
    return () => clearInterval(id)
  }, [])

  const fetchCommandHistory = useCallback(async () => {
    try {
      const res = await fetch(`${httpBaseUrl}/api/v1/commands/history?limit=40`, {
        headers: { Authorization: `Bearer ${operatorToken}` },
      })
      if (res.ok) {
        const rows = (await res.json()) as CommandHistoryItem[]
        if (Array.isArray(rows)) {
          setCommandHistory(rows)
        }
      }
    } catch {
      // Backend unreachable
    }
  }, [httpBaseUrl, operatorToken])

  const historyRefresher = useMemo(
    () => createThrottledRefresh(fetchCommandHistory, HISTORY_REFRESH_MIN_MS, HISTORY_REFRESH_SETTLE_MS),
    [fetchCommandHistory],
  )
  useEffect(() => () => historyRefresher.cancel(), [historyRefresher])

  const fetchSystemStatus = useCallback(async () => {
    try {
      const res = await fetch(`${httpBaseUrl}/api/v1/system/status`)
      if (!res.ok) return
      const data = (await res.json()) as SystemStatusResponse

      setSystemMode(data.system_mode)
      setHardwareDriveAuthorized(Boolean(data.hardware_drive_authorized))
      setArmingState(data.software_arming_state)
      setActiveFault(data.active_fault ?? null)

      if (data.software_arming_state !== prevLinksRef.current.arming) {
        pushEvent(
          data.software_arming_state === 'FAULT_LATCHED' ? 'ERROR' : 'INFO',
          'SAFETY',
          `Arming state changed: ${prevLinksRef.current.arming} -> ${data.software_arming_state}`,
        )
        prevLinksRef.current.arming = data.software_arming_state
      }
      if (data.active_fault && data.active_fault !== prevLinksRef.current.fault) {
        pushEvent('ERROR', 'SAFETY', `Fault latched: ${data.active_fault}`)
      }
      prevLinksRef.current.fault = data.active_fault ?? null
    } catch {
      // Backend offline
    }
  }, [httpBaseUrl, pushEvent])

  useEffect(() => {
    const initialTimer = setTimeout(() => {
      void fetchSystemStatus()
      void fetchCommandHistory()
    }, 0)
    const timer = setInterval(() => {
      void fetchSystemStatus()
      void fetchCommandHistory()
    }, STATUS_POLL_MS)
    return () => {
      clearTimeout(initialTimer)
      clearInterval(timer)
    }
  }, [fetchSystemStatus, fetchCommandHistory])

  // Passive read-only subscription on /ws/operator (no PINGs sent so CS watchdog stays authoritative)
  useEffect(() => {
    let socket: WebSocket | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let rttTimer: ReturnType<typeof setInterval> | null = null
    let stopped = false

    const connect = () => {
      if (stopped) return
      setBackendWsStatus((prev) =>
        prev === 'DISCONNECTED' ? 'RECONNECTING' : 'CONNECTING',
      )

      try {
        socket = new WebSocket(wsUrl)

        socket.onopen = () => {
          if (stopped) return
          socket?.send(JSON.stringify({ type: 'AUTH', token: operatorToken }))
          pushEvent('INFO', 'BACKEND_WS', `Connected to ${wsUrl} (read-only monitor)`)

          if (rttTimer) clearInterval(rttTimer)
          socket?.send(JSON.stringify({ type: 'RTT_PING', timestamp: new Date().toISOString() }))
          rttTimer = setInterval(() => {
            if (socket && socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ type: 'RTT_PING', timestamp: new Date().toISOString() }))
            }
          }, 1500)
        }

        socket.onmessage = (evt: MessageEvent) => {
          if (stopped) return
          try {
            const raw = JSON.parse(evt.data) as Record<string, unknown>

            if (raw.type === 'AUTH_SUCCESS') {
              setBackendWsStatus('CONNECTED')
              return
            }
            if (raw.type === 'AUTH_ERROR') {
              setBackendWsStatus('DISCONNECTED')
              pushEvent('ERROR', 'BACKEND_WS', `Auth rejected: ${String(raw.message ?? 'Unauthorized')}`)
              return
            }
            if (raw.type === 'PONG' || raw.type === 'RTT_PONG') {
              if (raw.timestamp) {
                const sentMs = Date.parse(String(raw.timestamp))
                if (!Number.isNaN(sentMs)) {
                  setLatencyMs(Math.max(0, Math.round(Date.now() - sentMs)))
                }
              }
              return
            }

            // Commanded steering angles, pushed by the Backend when they change.
            if (raw.message_type === 'steer_commanded') {
              setSteerCmd({ deg: steerFromMessage(raw), atMs: Date.now() })
              return
            }

            // The Backend sends {message_type: 'command_lifecycle', data: {...}} for
            // every drive and arm command: refresh the history (throttled).
            if (raw.message_type === 'command_lifecycle') {
              historyRefresher.request()
              return
            }

            // Live command lifecycle notifications
            if (raw.cmd_id && raw.current_state && raw.target_subsystem) {
              const state = String(raw.current_state)
              const target = String(raw.target_subsystem).toUpperCase()
              if (state === 'REJECTED' || state === 'TIMED_OUT' || state === 'FAILED') {
                pushEvent(
                  'WARN',
                  target === 'ARM' ? 'ARM' : 'LOCOMOTION',
                  `${target} command ${state}: ${String(raw.error_details ?? raw.cmd_id)}`,
                )
              }
              historyRefresher.request()
              return
            }

            if (raw.message_type !== 'telemetry_snapshot') return

            const snap = raw as unknown as TelemetrySnapshot
            setBackendWsStatus('CONNECTED')
            // Commanded steering angles also ride in every snapshot (~1 s).
            if ('steer_commanded' in raw) {
              setSteerCmd({ deg: steerFromMessage(raw.steer_commanded), atMs: Date.now() })
            }
            setLastMessageTime(snap.last_message_time ?? new Date().toISOString())
            if (snap.data_source) setDataSource(snap.data_source)
            if (snap.mode_context) setModeContext(snap.mode_context)

            // Pi 5 gateway & metrics
            let nextPi5: LinkStatus = 'DISCONNECTED'
            if (snap.gateway_status && typeof snap.gateway_status === 'object') {
              const gw = snap.gateway_status
              if (gw.connected) {
                nextPi5 =
                  gw.link_state === 'STALE' || snap.data_source === 'hardware_stale'
                    ? 'STALE'
                    : 'CONNECTED'
              }
              if (typeof gw.telemetry_age_seconds === 'number') {
                setTelemetryAgeSeconds(gw.telemetry_age_seconds)
              }
              const sm = gw.system_metrics ?? snap.system_metrics
              if (sm && typeof sm === 'object') {
                setPi5Metrics({
                  ...sm,
                  telemetry_age_seconds: gw.telemetry_age_seconds,
                })
              }
            } else if (snap.devices?.pi5_gateway !== undefined) {
              nextPi5 = snap.devices.pi5_gateway ? 'CONNECTED' : 'DISCONNECTED'
              if (snap.system_metrics) setPi5Metrics(snap.system_metrics)
            }

            setPi5Status(nextPi5)
            if (nextPi5 !== prevLinksRef.current.pi5) {
              pushEvent(
                nextPi5 === 'CONNECTED' ? 'INFO' : 'WARN',
                'PI5_GATEWAY',
                `Pi 5 Gateway link -> ${nextPi5}`,
              )
              prevLinksRef.current.pi5 = nextPi5
            }

            // ESP32 controllers
            const nextLoco: LinkStatus = snap.devices?.esp32_locomotion ? 'CONNECTED' : 'DISCONNECTED'
            const nextArm: LinkStatus = snap.devices?.esp32_arm ? 'CONNECTED' : 'DISCONNECTED'

            setLocomotionStatus(nextLoco)
            if (nextLoco !== prevLinksRef.current.loco) {
              pushEvent(
                nextLoco === 'CONNECTED' ? 'INFO' : 'WARN',
                'LOCOMOTION',
                `Mega Locomotion -> ${nextLoco}`,
              )
              prevLinksRef.current.loco = nextLoco
            }

            setArmStatus(nextArm)
            if (nextArm !== prevLinksRef.current.arm) {
              pushEvent(
                nextArm === 'CONNECTED' ? 'INFO' : 'WARN',
                'ARM',
                `Mega Arm -> ${nextArm}`,
              )
              prevLinksRef.current.arm = nextArm
            }

            // Parse telemetry samples cleanly
            if (Array.isArray(snap.telemetry)) {
              setTelemetry(snap.telemetry)
              const nextRpms: Partial<Record<WheelKey, number>> = {}
              const nextEnc: Partial<Record<WheelKey, number>> = {}
              const nextStates: Partial<Record<WheelKey, string>> = {}
              const nextArmJoints: Record<string, number> = {}
              const fallbackMetrics: Partial<Pi5SystemMetrics> = {}

              for (const s of snap.telemetry) {
                if (!s || s.validity !== 'valid') continue
                const n = s.name

                if (n === 'esp32_locomotion_heartbeat') {
                  setLocomotionHeartbeatSeq(s.sequence)
                } else if (n === 'esp32_arm_heartbeat') {
                  setArmHeartbeatSeq(s.sequence)
                } else if (n === 'pi5_cpu_temperature') {
                  fallbackMetrics.cpu_temp_c = Number(s.value)
                } else if (n === 'pi5_cpu_usage_percent') {
                  fallbackMetrics.cpu_usage_percent = Number(s.value)
                } else if (n === 'pi5_ram_used_mb') {
                  fallbackMetrics.ram_used_mb = Number(s.value)
                } else if (n === 'pi5_ram_total_mb') {
                  fallbackMetrics.ram_total_mb = Number(s.value)
                } else if (n === 'pi5_ram_percent') {
                  fallbackMetrics.ram_percent = Number(s.value)
                } else if (n === 'pi5_disk_used_gb') {
                  fallbackMetrics.disk_used_gb = Number(s.value)
                } else if (n === 'pi5_disk_free_gb') {
                  fallbackMetrics.disk_free_gb = Number(s.value)
                } else if (n === 'pi5_disk_total_gb') {
                  fallbackMetrics.disk_total_gb = Number(s.value)
                } else if (n === 'pi5_uptime_seconds') {
                  fallbackMetrics.uptime_seconds = Number(s.value)
                }

                if (typeof s.value === 'string') {
                  if (n.startsWith('wheel_state_')) {
                    const key = n.replace('wheel_state_', '') as WheelKey
                    nextStates[key] = s.value
                  }
                  continue
                }

                const val = typeof s.value === 'number' ? s.value : Number(s.value)
                if (Number.isNaN(val)) continue

                if (n.startsWith('wheel_rpm_')) {
                  nextRpms[n.replace('wheel_rpm_', '') as WheelKey] = val
                } else if (n.startsWith('wheel_encoder_')) {
                  nextEnc[n.replace('wheel_encoder_', '') as WheelKey] = val
                } else if (n === 'rover_speed') {
                  setRoverSpeed(val)
                } else if (n === 'battery_voltage') {
                  setBatteryVoltage(val)
                } else if (n.startsWith('arm_') || n === 'gripper_position') {
                  nextArmJoints[n] = val
                }
              }

              if (Object.keys(fallbackMetrics).length > 0) {
                setPi5Metrics((prev) => ({ ...(prev ?? {}), ...fallbackMetrics }))
              }
              if (Object.keys(nextRpms).length > 0) {
                setWheelRpms((prev) => ({ ...prev, ...nextRpms }))
              }
              if (Object.keys(nextEnc).length > 0) {
                setWheelEncoders((prev) => ({ ...prev, ...nextEnc }))
              }
              if (Object.keys(nextStates).length > 0) {
                setWheelStates((prev) => ({ ...prev, ...nextStates }))
              }
              if (Object.keys(nextArmJoints).length > 0) {
                setArmJoints((prev) => ({ ...prev, ...nextArmJoints }))
              }
            }
          } catch {
            // Ignore malformed frame
          }
        }

        socket.onclose = () => {
          if (stopped) return
          setSteerCmd({ deg: null, atMs: 0 })
          if (rttTimer) {
            clearInterval(rttTimer)
            rttTimer = null
          }
          setBackendWsStatus('DISCONNECTED')
          setPi5Status('DISCONNECTED')
          setLocomotionStatus('DISCONNECTED')
          setArmStatus('DISCONNECTED')
          setPi5Metrics(null)
          setLatencyMs(null)
          pushEvent('WARN', 'BACKEND_WS', 'Backend WebSocket disconnected. Reconnecting...')
          reconnectTimer = setTimeout(connect, RECONNECT_DELAY_MS)
        }

        socket.onerror = () => {
          if (stopped) return
          pushEvent('ERROR', 'BACKEND_WS', 'Backend WebSocket transport error')
        }
      } catch {
        setBackendWsStatus('DISCONNECTED')
        reconnectTimer = setTimeout(connect, RECONNECT_DELAY_MS)
      }
    }

    connect()

    return () => {
      stopped = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      if (rttTimer) clearInterval(rttTimer)
      if (socket) {
        socket.onopen = null
        socket.onmessage = null
        socket.onerror = null
        socket.onclose = null
        socket.close()
      }
    }
  }, [wsUrl, operatorToken, pushEvent, historyRefresher])

  // No steering update for STEER_STALE_MS: unknown ('--'), never the old angles.
  useEffect(() => {
    const id = setInterval(() => {
      setSteerCmd((prev) =>
        prev.deg && Date.now() - prev.atMs > STEER_STALE_MS ? { deg: null, atMs: prev.atMs } : prev,
      )
    }, 500)
    return () => clearInterval(id)
  }, [])

  // Derive latest live commanded Drive & Arm states from recent command history + 800ms watchdog
  const isArmed = armingState === 'ARMED'

  const commandedDrive = useMemo<CommandedDriveState>(() => {
    const latestDrive = commandHistory.find((c) => c.target_subsystem === 'drive')
    if (!latestDrive) return DEFAULT_DRIVE_STATE
    const tsMs = Date.parse(latestDrive.created_at)
    if (Number.isNaN(tsMs)) return DEFAULT_DRIVE_STATE
    return computeCommandedDriveFromPayload(
      latestDrive.payload_text,
      tsMs,
      latestDrive.final_lifecycle_state,
      nowMs,
      isArmed,
    )
  }, [commandHistory, nowMs, isArmed])

  const commandedArm = useMemo<Record<'a1' | 'a2' | 'a3', CommandedArmActuatorState>>(() => {
    const result: Record<'a1' | 'a2' | 'a3', CommandedArmActuatorState> = {
      a1: { ...DEFAULT_ARM_STATE.a1 },
      a2: { ...DEFAULT_ARM_STATE.a2 },
      a3: { ...DEFAULT_ARM_STATE.a3 },
    }
    if (!isArmed) return result

    const found: Record<'a1' | 'a2' | 'a3', boolean> = { a1: false, a2: false, a3: false }
    for (const cmd of commandHistory) {
      if (cmd.target_subsystem !== 'arm') continue
      if (found.a1 && found.a2 && found.a3) break

      const tsMs = Date.parse(cmd.created_at)
      if (Number.isNaN(tsMs)) continue
      const stale = nowMs - tsMs > DEADMAN_TIMEOUT_MS
      const failed =
        cmd.final_lifecycle_state === 'REJECTED' ||
        cmd.final_lifecycle_state === 'TIMED_OUT' ||
        cmd.final_lifecycle_state === 'FAILED'

      try {
        const targets = JSON.parse(cmd.payload_text) as Array<{
          actuator_id?: string
          target_value?: number
        }>
        if (!Array.isArray(targets)) continue
        for (const t of targets) {
          const id = String(t.actuator_id ?? '').toLowerCase() as 'a1' | 'a2' | 'a3'
          if (id !== 'a1' && id !== 'a2' && id !== 'a3') continue
          if (found[id]) continue
          found[id] = true

          const val = Number(t.target_value ?? 0)
          const action: ArmAction =
            stale || failed
              ? 'STOP'
              : val > 0
              ? 'EXTEND'
              : val < 0
              ? 'RETRACT'
              : 'STOP'

          result[id] = {
            action,
            active: action !== 'STOP',
            timestampMs: tsMs,
            cmdState: cmd.final_lifecycle_state,
          }
        }
      } catch {
        // Ignore unparseable row
      }
    }

    return result
  }, [commandHistory, nowMs, isArmed])

  return {
    backendWsStatus,
    pi5Status,
    locomotionStatus,
    armStatus,
    armingState,
    systemMode,
    hardwareDriveAuthorized,
    activeFault,
    modeContext,
    latencyMs,
    dataSource,
    pi5Metrics,
    telemetryAgeSeconds,
    lastMessageTime,
    telemetry,
    wheelRpms,
    wheelEncoders,
    wheelStates,
    roverSpeed,
    batteryVoltage,
    armJoints,
    locomotionHeartbeatSeq,
    armHeartbeatSeq,
    commandedDrive,
    steerCommandedDeg: steerCmd.deg,
    commandedArm,
    commandHistory,
    events,
    httpBaseUrl,
    wsUrl,
    clearEvents,
  }
}
