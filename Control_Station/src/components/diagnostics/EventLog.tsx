import React from "react";
import type { LogEvent } from "../../types/events";

interface EventLogProps {
  events: LogEvent[];
  onClear: () => void;
}

export const EventLog: React.FC<EventLogProps> = ({ events, onClear }) => {
  const formatTime = (isoString: string) => {
    try {
      const d = new Date(isoString);
      return d.toLocaleTimeString(undefined, {
        hour12: false,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        fractionalSecondDigits: 3,
      });
    } catch {
      return isoString;
    }
  };

  return (
    <div className="event-log-container">
      <div className="event-log-header">
        <div>
          <span className="section-index">AUDIT TRAIL</span>
          <h4>TIMESTAMPED APPLICATION EVENT LOG</h4>
        </div>
        <div className="log-actions">
          <span className="event-count">{events.length} EVENTS</span>
          <button
            type="button"
            onClick={onClear}
            className="clear-log-btn"
            disabled={events.length === 0}
          >
            CLEAR LOG
          </button>
        </div>
      </div>

      <div className="event-log-list" role="log" aria-live="polite">
        {events.length === 0 ? (
          <div className="empty-log-msg">
            No events recorded yet. System activity and telemetry events will appear here.
          </div>
        ) : (
          events.map((evt) => (
            <div key={evt.id} className={`event-row severity-${evt.severity.toLowerCase()}`}>
              <span className="event-time font-mono">{formatTime(evt.timestamp)}</span>
              <span className={`event-severity severity-${evt.severity.toLowerCase()}`}>
                {evt.severity}
              </span>
              <span className="event-source">[{evt.source}]</span>
              <span className="event-desc">{evt.description}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
