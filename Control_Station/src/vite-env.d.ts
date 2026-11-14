/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ROVER_BACKEND_HTTP_URL?: string;
  readonly VITE_ROVER_BACKEND_WS_URL?: string;
  readonly VITE_ROVER_WS_URL?: string;
  readonly VITE_FRESHNESS_THRESHOLD_MS?: string;
  readonly VITE_FUTURE_SKEW_TOLERANCE_MS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

