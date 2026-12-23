import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

// Placeholder that proves web -> API works. The approved mockup replaces it in step 10.
function App() {
  const [status, setStatus] = useState('checking');
  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d: { status: string }) => setStatus(d.status))
      .catch(() => setStatus('unreachable'));
  }, []);
  return <main><h1>Krikbuzz Live</h1><p>Server: {status}</p></main>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
