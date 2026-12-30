import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import { StatusPage } from './components/StatusPage.jsx';
import './index.css';

// Register lightweight service worker for installable PWA & offline public scorecard access
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

const currentPath =
  typeof window !== 'undefined' ? window.location.pathname.replace(/\/+$/, '') : '';
const isStatusPage = currentPath === '/status' || currentPath === '/api/health';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {isStatusPage ? <StatusPage /> : <App />}
  </React.StrictMode>
);
