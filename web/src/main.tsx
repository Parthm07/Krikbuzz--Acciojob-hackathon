import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

// Opens the app without internet, and shows wicket alerts (public/sw.js). Not while developing, where it would serve old files.
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

createRoot(document.getElementById('app')!).render(<StrictMode><App /></StrictMode>);
