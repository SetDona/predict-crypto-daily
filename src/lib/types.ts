/** One daily candle, already converted from Binance's string fields to numbers. */
export interface Candle {
  /** Candle open time, ms since epoch (00:00 UTC of that day). */
  openTime: number;
  /** Candle close time, ms since epoch (23:59:59.999 UTC). */
  closeTime: number;
  /** UTC calendar date parts of the candle. */
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  open: number;
  high: number;
  low: number;
  close: number;
  /** Base-asset volume (e.g. ETH for ETHUSDT). */
  volume: number;
  /** True while the candle is still forming (closeTime is in the future). */
  live: boolean;
}

/** Base asset symbol, e.g. "ETH", "1000SHIB", "XAU". Any Binance USDⓈ-M perpetual against USDT. */
export type CoinId = string;

/** Always offered in the coin picker. Custom coins the user finds are added to "Recent". */
export const PRESET_COINS: CoinId[] = [
  'BTC', 'ETH', 'BNB', 'SOL', 'XRP', 'DOGE', 'ADA', 'TRX', 'AVAX', 'LINK',
  'DOT', 'LTC', 'BCH', 'NEAR', 'UNI', 'APT', 'SUI', '1000SHIB', '1000PEPE', 'XAU', 'XAG',
];
export const QUOTE = 'USDT';

export type GraphMode = 'candle' | 'line' | 'area';
