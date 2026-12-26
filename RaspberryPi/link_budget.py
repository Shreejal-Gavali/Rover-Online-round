"""
Average link budget for everything camera_server.py sends (CAC rule: average
link use <= 4,000 kbps). One token bucket shared by all cameras and all
viewers: a frame that does not fit is skipped (the viewer gets the next fresh
one), so two webcams or two viewers never add up past the cap.
"""

import threading
import time


class LinkBudget:
    def __init__(self, kbps: float, burst_s: float = 1.0, clock=time.monotonic) -> None:
        self.rate = kbps * 1000.0 / 8.0          # bytes per second
        self.burst = self.rate * burst_s
        self.tokens = self.burst
        self.clock = clock
        self.last = clock()
        self.lock = threading.Lock()

    def _refill(self) -> None:
        now = self.clock()
        self.tokens = min(self.burst, self.tokens + (now - self.last) * self.rate)
        self.last = now

    def take(self, n: int) -> bool:
        """True (and n bytes spent) if n bytes fit now; False: skip this frame."""
        with self.lock:
            self._refill()
            if self.tokens >= n:
                self.tokens -= n
                return True
            return False

    def spend(self, n: int) -> None:
        """Bytes that must go out anyway (first frame, snapshot): may go below 0."""
        with self.lock:
            self._refill()
            self.tokens -= n
