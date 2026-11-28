import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { resolveSource } from './api/source';
import './styles.css';

// Pick real Binance or the testnet fallback before anything fetches, so the whole app uses one source.
resolveSource().then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
