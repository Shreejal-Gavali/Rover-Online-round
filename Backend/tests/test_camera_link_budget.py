"""camera_server.py's shared link budget (CAC rule: average <= 4,000 Kbps)."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))   # the repo root
from RaspberryPi.link_budget import LinkBudget  # noqa: E402


class Clock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t


def test_two_cameras_and_viewers_stay_under_the_cap():
    clock = Clock()
    budget = LinkBudget(3400, clock=clock)
    frame = 40_000                       # bytes: a large 640x480 JPEG
    sent = 0
    for step in range(60 * 30):          # 60 s, each of 4 streams offers 30 fps
        clock.t = step / 30
        for _ in range(4):               # 2 cameras x 2 viewers
            if budget.take(frame):
                sent += frame
    kbps = sent * 8 / 1000 / 60
    assert kbps <= 3400 * (1 + 1 / 60) + 1e-6    # at most one burst over 60 s
    assert kbps > 3000                            # but it does not starve


def test_frames_that_must_go_still_count():
    clock = Clock()
    budget = LinkBudget(800, clock=clock)    # 100 kB/s
    budget.spend(150_000)                    # e.g. snapshots
    assert not budget.take(10_000)
    clock.t = 1.0
    assert not budget.take(60_000)           # still paying back
    clock.t = 2.0
    assert budget.take(40_000)
