/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  /** Absolute API origin for production Static Site builds (no trailing slash). */
  readonly VITE_CHATAO_API_URL?: string;
  /** Absolute WS origin for production (optional; derived from API URL if unset). */
  readonly VITE_CHATAO_WS_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
