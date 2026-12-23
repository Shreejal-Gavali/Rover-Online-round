// Coalesces command-history refresh requests so the display can follow held keys
// without loading the Backend: at most one fetch every minIntervalMs, never two at
// once, and requests that arrive meanwhile are served by one trailing fetch.
// settleMs: wait at least this long after a request, because the Backend sends a
// drive command's lifecycle message before it has written the command's row.
export function createThrottledRefresh(
  run: () => Promise<void>,
  minIntervalMs: number,
  settleMs = 0,
  now: () => number = () => Date.now(),
) {
  let last = -Infinity
  let timer: ReturnType<typeof setTimeout> | null = null
  let inFlight = false
  let pending = false

  const fire = async () => {
    timer = null
    inFlight = true
    last = now()
    try {
      await run()
    } finally {
      inFlight = false
      if (pending) {
        pending = false
        request()
      }
    }
  }

  function request() {
    if (timer) return
    if (inFlight) {
      pending = true
      return
    }
    timer = setTimeout(() => void fire(), Math.max(settleMs, last + minIntervalMs - now()))
  }

  const cancel = () => {
    if (timer) clearTimeout(timer)
    timer = null
    pending = false
  }

  return { request, cancel }
}
