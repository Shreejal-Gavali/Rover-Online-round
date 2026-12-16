import React, { useEffect, useState } from 'react'

// Change this single constant to alter default mission timer duration in future rounds.
export const DEFAULT_MISSION_MINUTES = 10

interface MissionTimerProps {
  defaultMinutes?: number
}

export const MissionTimer: React.FC<MissionTimerProps> = ({
  defaultMinutes = DEFAULT_MISSION_MINUTES,
}) => {
  const [durationMinutes, setDurationMinutes] = useState<number>(defaultMinutes)
  const [remainingSeconds, setRemainingSeconds] = useState<number>(defaultMinutes * 60)
  const [isRunning, setIsRunning] = useState<boolean>(false)

  useEffect(() => {
    if (!isRunning) return

    const id = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.setTimeout(() => setIsRunning(false), 0)
          return 0
        }
        return prev - 1
      })
    }, 1000)

    return () => window.clearInterval(id)
  }, [isRunning])

  const mins = Math.floor(remainingSeconds / 60)
  const secs = remainingSeconds % 60
  const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`

  const isExpired = remainingSeconds === 0
  const isWarning = !isExpired && remainingSeconds <= 120

  const handleToggleRun = () => {
    if (remainingSeconds === 0) {
      setRemainingSeconds(durationMinutes * 60)
    }
    setIsRunning((prev) => !prev)
  }

  const handleReset = () => {
    setIsRunning(false)
    setRemainingSeconds(durationMinutes * 60)
  }

  const handleAdjustMinutes = (delta: number) => {
    if (isRunning) return
    const nextMins = Math.max(1, Math.min(60, durationMinutes + delta))
    setDurationMinutes(nextMins)
    setRemainingSeconds(nextMins * 60)
  }

  return (
    <div
      className={`gs-mission-timer ${isRunning ? 'is-running' : ''} ${
        isWarning ? 'is-warning' : ''
      } ${isExpired ? 'is-expired' : ''}`}
      aria-label="Mission Timer"
    >
      <span className="gs-timer-label">TIMER</span>

      <div className="gs-timer-adjust" title="Adjust duration while paused">
        <button
          type="button"
          className="gs-timer-adj-btn"
          onClick={() => handleAdjustMinutes(-1)}
          disabled={isRunning || durationMinutes <= 1}
          aria-label="Decrease mission duration by 1 minute"
        >
          -
        </button>
        <span className="gs-timer-clock">{formatted}</span>
        <button
          type="button"
          className="gs-timer-adj-btn"
          onClick={() => handleAdjustMinutes(1)}
          disabled={isRunning || durationMinutes >= 60}
          aria-label="Increase mission duration by 1 minute"
        >
          +
        </button>
      </div>

      <div className="gs-timer-actions">
        <button type="button" className="gs-timer-btn" onClick={handleToggleRun}>
          {isRunning ? 'PAUSE' : remainingSeconds === 0 ? 'RESTART' : 'START'}
        </button>
        <button type="button" className="gs-timer-btn gs-timer-btn-ghost" onClick={handleReset}>
          RESET
        </button>
      </div>
    </div>
  )
}
