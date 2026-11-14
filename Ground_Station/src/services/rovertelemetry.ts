
import { useEffect, useState } from 'react'

export type ConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'error'

export type MessageStatus = 'waiting' | 'valid' | 'invalid'

export interface TelemetryValue {
  name: string
  value: number | string | boolean | null
  unit: string | null
  validity: 'valid' | 'invalid' | 'unavailable'
  timestamp: string
  source: string
  sequence: number
}

export interface TelemetrySnapshot {
  schema_version: '1.0'
  message_type: 'telemetry_snapshot'
  data_source: string
  mode_context: {
    selected_mode: string | null
    confirmed_mode: string | null
    autonomy_active: boolean | null
  } | null
  telemetry: TelemetryValue[]
  last_message_time: string | null
}

interface RoverTelemetryState {
  connectionStatus: ConnectionStatus
  messageStatus: MessageStatus
  snapshot: TelemetrySnapshot | null
  lastMessageReceived: string | null
  error: string | null
}

const WS_URL =
  import.meta.env.VITE_ROVER_WS_URL || 'ws://127.0.0.1:8000/ws'

const initialState: RoverTelemetryState = {
  connectionStatus: 'connecting',
  messageStatus: 'waiting',
  snapshot: null,
  lastMessageReceived: null,
  error: null,
}

function isTelemetrySnapshot(
  data: unknown,
): data is TelemetrySnapshot {
  if (typeof data !== 'object' || data === null) {
    return false
  }

  const message = data as Record<string, unknown>

  if (
    message.schema_version !== '1.0' ||
    message.message_type !== 'telemetry_snapshot' ||
    typeof message.data_source !== 'string' ||
    !Array.isArray(message.telemetry)
  ) {
    return false
  }

  return message.telemetry.every((item: unknown) => {
    if (typeof item !== 'object' || item === null) {
      return false
    }

    const sample = item as Record<string, unknown>

    return (
      typeof sample.name === 'string' &&
      typeof sample.source === 'string' &&
      typeof sample.sequence === 'number' &&
      typeof sample.timestamp === 'string' &&
      ['valid', 'invalid', 'unavailable'].includes(
        String(sample.validity),
      ) &&
      (
        sample.value === null ||
        typeof sample.value === 'number' ||
        typeof sample.value === 'string' ||
        typeof sample.value === 'boolean'
      )
    )
  })
}

export function useRoverTelemetry(): RoverTelemetryState {
  const [state, setState] =
    useState<RoverTelemetryState>(initialState)

  useEffect(() => {
    let socket: WebSocket | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let stopped = false

    const connect = () => {
      if (stopped) return

      setState((previous) => ({
        ...previous,
        connectionStatus: 'connecting',
        error: null,
      }))

      try {
        socket = new WebSocket(WS_URL)

        socket.onopen = () => {
          if (stopped) return

          setState((previous) => ({
            ...previous,
            connectionStatus: 'connected',
            error: null,
          }))
        }

        socket.onmessage = (event) => {
          if (stopped) return

          try {
            const parsed: unknown = JSON.parse(event.data)

            if (!isTelemetrySnapshot(parsed)) {
              setState((previous) => ({
                ...previous,
                messageStatus: 'invalid',
                error: 'Received an invalid telemetry message',
              }))
              return
            }

            setState((previous) => ({
              ...previous,
              connectionStatus: 'connected',
              messageStatus: 'valid',
              snapshot: parsed,
              lastMessageReceived: new Date().toISOString(),
              error: null,
            }))
          } catch {
            setState((previous) => ({
              ...previous,
              messageStatus: 'invalid',
              error: 'Unable to parse telemetry message',
            }))
          }
        }

        socket.onerror = () => {
          if (stopped) return

          setState((previous) => ({
            ...previous,
            connectionStatus: 'error',
            error: 'WebSocket connection error',
          }))
        }

        socket.onclose = () => {
          if (stopped) return

          setState((previous) => ({
            ...previous,
            connectionStatus: 'disconnected',
            error: 'Connection closed. Reconnecting...',
          }))

          reconnectTimer = setTimeout(connect, 2000)
        }
      } catch {
        setState((previous) => ({
          ...previous,
          connectionStatus: 'error',
          error: 'Unable to create WebSocket connection',
        }))

        reconnectTimer = setTimeout(connect, 2000)
      }
    }

    connect()

    return () => {
      stopped = true

      if (reconnectTimer) {
        clearTimeout(reconnectTimer)
      }

      if (socket) {
        socket.close()
      }
    }
  }, [])

  return state
}
