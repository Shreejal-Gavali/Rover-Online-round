import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { LinkStatus } from '../services/rovertelemetry'

interface CameraDescriptor {
  id: number
  name: string
  device?: string
  active?: boolean
  width?: number
  height?: number
  fps?: number
  stream_url?: string
}

interface CameraFeedPanelProps {
  pi5Status: LinkStatus
}

const DEFAULT_CAMERA_BASE =
  (import.meta.env.VITE_CAMERA_BASE_URL as string | undefined) || 'http://10.42.0.1:8081'
const STORAGE_KEY = 'gs_camera_base_url'

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '') || DEFAULT_CAMERA_BASE
}

export const CameraFeedPanel: React.FC<CameraFeedPanelProps> = ({ pi5Status }) => {
  const [baseUrl, setBaseUrl] = useState<string>(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY) || DEFAULT_CAMERA_BASE
    } catch {
      return DEFAULT_CAMERA_BASE
    }
  })
  const [draftUrl, setDraftUrl] = useState(baseUrl)
  const [showConfig, setShowConfig] = useState(false)

  const [cameras, setCameras] = useState<CameraDescriptor[]>([
    { id: 0, name: 'Main Cam', width: 640, height: 480, fps: 20 },
  ])
  const [selectedCam, setSelectedCam] = useState<number>(0)
  const [streamNonce, setStreamNonce] = useState<number>(1)
  const [streamState, setStreamState] = useState<'CONNECTING' | 'LIVE' | 'OFFLINE'>('CONNECTING')

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)

  const cleanBase = normalizeBaseUrl(baseUrl)
  const currentCamObj = cameras.find((c) => c.id === selectedCam) || cameras[0]
  const streamPath = currentCamObj?.stream_url || `/stream?cam=${selectedCam}`
  const streamUrl = `${cleanBase}${streamPath}${streamPath.includes('?') ? '&' : '?'}t=${streamNonce}`

  const probeCameras = useCallback(async (urlToProbe: string) => {
    try {
      const ctrl = new AbortController()
      const timer = window.setTimeout(() => ctrl.abort(), 2200)
      const res = await fetch(`${normalizeBaseUrl(urlToProbe)}/cameras`, { signal: ctrl.signal })
      window.clearTimeout(timer)
      if (!res.ok) return
      const data = (await res.json()) as { cameras?: CameraDescriptor[] }
      if (Array.isArray(data.cameras) && data.cameras.length > 0) {
        setCameras(data.cameras)
      }
    } catch {
      // Stream server offline or unreachable; keep fallback camera slot 0
    }
  }, [])

  useEffect(() => {
    const t = window.setTimeout(() => {
      void probeCameras(cleanBase)
    }, 150)
    return () => window.clearTimeout(t)
  }, [cleanBase, streamNonce, probeCameras])

  const handleReconnect = () => {
    setStreamState('CONNECTING')
    setStreamNonce((n) => n + 1)
  }

  const handleSelectCamera = (camId: number) => {
    setSelectedCam(camId)
    setStreamState('CONNECTING')
    setStreamNonce((n) => n + 1)
  }

  const handleApplyUrl = (e: React.FormEvent) => {
    e.preventDefault()
    const next = normalizeBaseUrl(draftUrl)
    setBaseUrl(next)
    setDraftUrl(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // ignore storage errors
    }
    setStreamState('CONNECTING')
    setStreamNonce((n) => n + 1)
    setShowConfig(false)
  }

  const handleSnapshot = () => {
    const snapUrl = `${cleanBase}/snapshot?cam=${selectedCam}&t=${Date.now()}`
    const a = document.createElement('a')
    a.href = snapUrl
    a.download = `rover-cam${selectedCam}-${Date.now()}.jpg`
    a.target = '_blank'
    a.rel = 'noopener'
    a.click()
  }

  const handleFullscreen = () => {
    const el = viewportRef.current
    if (!el) return
    if (document.fullscreenElement) {
      void document.exitFullscreen()
    } else if (el.requestFullscreen) {
      void el.requestFullscreen()
    }
  }

  return (
    <div className="gs-panel gs-camera-panel">
      <div className="gs-section-head" style={{ marginBottom: 10 }}>
        <div>
          <p className="gs-eyebrow">OPTICAL FEED • USB UVC</p>
          <h2>Live Camera Feed</h2>
        </div>

        <div className="gs-camera-actions">
          {/* Future-ready multi-camera selector pills */}
          {cameras.map((cam) => (
            <button
              key={cam.id}
              type="button"
              className={`gs-filter-btn ${selectedCam === cam.id ? 'active' : ''}`}
              onClick={() => handleSelectCamera(cam.id)}
              title={cam.device || `Camera ${cam.id}`}
            >
              CAM {cam.id}
            </button>
          ))}

          <button type="button" className="gs-filter-btn" onClick={handleReconnect}>
            RECONNECT
          </button>
          <button
            type="button"
            className="gs-filter-btn"
            onClick={handleSnapshot}
            disabled={streamState !== 'LIVE'}
          >
            SNAPSHOT
          </button>
          <button type="button" className="gs-filter-btn" onClick={handleFullscreen}>
            FULLSCREEN
          </button>
          <button
            type="button"
            className={`gs-filter-btn ${showConfig ? 'active' : ''}`}
            onClick={() => setShowConfig((v) => !v)}
          >
            SOURCE
          </button>

          <span className={`gs-status-badge ${streamState === 'LIVE' ? 'active' : 'muted'}`}>
            <span className={`gs-dot ${streamState === 'LIVE' ? 'inverted' : streamState === 'CONNECTING' ? 'stale' : 'off'}`} />
            {streamState}
          </span>
        </div>
      </div>

      {showConfig && (
        <form className="gs-camera-config" onSubmit={handleApplyUrl}>
          <input
            type="text"
            value={draftUrl}
            onChange={(e) => setDraftUrl(e.target.value)}
            placeholder="http://10.42.0.1:8081"
            aria-label="Camera stream server base URL"
            className="gs-camera-input gs-mono"
          />
          <button type="submit" className="gs-filter-btn active">
            APPLY
          </button>
          <button
            type="button"
            className="gs-filter-btn"
            onClick={() => {
              setDraftUrl(DEFAULT_CAMERA_BASE)
              setBaseUrl(DEFAULT_CAMERA_BASE)
              try {
                window.localStorage.removeItem(STORAGE_KEY)
              } catch {
                // ignore
              }
              setStreamState('CONNECTING')
              setStreamNonce((n) => n + 1)
            }}
          >
            RESET
          </button>
        </form>
      )}

      <div ref={viewportRef} className="gs-camera-viewport">
        {streamState !== 'OFFLINE' && (
          <img
            ref={imgRef}
            key={streamUrl}
            src={streamUrl}
            alt={`Rover camera ${selectedCam} live stream`}
            className="gs-camera-img"
            onLoad={() => setStreamState('LIVE')}
            onError={() => setStreamState('OFFLINE')}
          />
        )}

        {streamState !== 'LIVE' && (
          <div className="gs-camera-overlay">
            <span className="gs-eyebrow">
              {streamState === 'CONNECTING' ? 'CONNECTING TO STREAM...' : 'CAMERA STREAM OFFLINE'}
            </span>
            <p className="gs-mono gs-camera-hint">
              {cleanBase}/stream?cam={selectedCam} &bull; PI 5: {pi5Status}
            </p>
            <button type="button" className="gs-filter-btn active" onClick={handleReconnect}>
              RETRY STREAM
            </button>
          </div>
        )}

        <div className="gs-camera-hud gs-mono">
          <span>
            CAM {selectedCam}
            {currentCamObj?.width && currentCamObj?.height
              ? ` • ${currentCamObj.width}×${currentCamObj.height}`
              : ''}
            {currentCamObj?.fps ? ` @ ${currentCamObj.fps}FPS` : ''}
          </span>
          <span>{cleanBase}</span>
        </div>
      </div>
    </div>
  )
}
