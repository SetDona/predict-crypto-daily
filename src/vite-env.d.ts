/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_BINANCE_BASE?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
interface ImportMetaEnv {
  readonly VITE_BINANCE_WS?: string;
  readonly VITE_BINANCE_FALLBACK_BASE?: string;
  readonly VITE_BINANCE_FALLBACK_WS?: string;
}
