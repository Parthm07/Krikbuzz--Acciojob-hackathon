import { useEffect, useState } from 'react';
import { api } from './auth';

/** Wicket alerts, which reach the phone even when the app is closed. */
const KEY = 'alerts', PATH = '/api/matches/demo/alerts';
const ready = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIPhone = () => /iPhone|iPad/.test(navigator.userAgent);
const wanted = () => { try { return localStorage.getItem(KEY) === 'on'; } catch { return false; } };
const want = (on: boolean) => { try { if (on) localStorage.setItem(KEY, 'on'); else localStorage.removeItem(KEY); } catch { /* private mode */ } };

const INVITED = 'alerts-invited';
/** Only where it can work, and only a fan who was never asked. */
export function canInvite() {
  try { return ready() && Notification.permission === 'default' && !localStorage.getItem(INVITED); } catch { return false; }   // private mode would ask on every visit
}
export const inviteShown = () => { try { localStorage.setItem(INVITED, 'yes'); } catch { /* not asked at all in private mode */ } };

/** The browser's own record of the alerts, if they are on. */
async function current() {
  const worker = await navigator.serviceWorker.getRegistration();
  return worker?.pushManager.getSubscription() ?? null;
}

async function turnOn() {
  if (!ready()) throw new Error(isIPhone() ? 'On iPhone, first add this page to your Home Screen: tap Share, then Add to Home Screen. Then open it from there.' : 'This browser cannot get alerts. Please try Chrome.');
  const allowed = await Notification.requestPermission();
  if (allowed === 'denied') throw new Error('Notifications are blocked for this site. Allow them in your browser\'s site settings, then try again.');
  if (allowed !== 'granted') throw new Error('Tap Allow when the browser asks, to get alerts.');
  const { key } = await api<{ key: string }>('/api/alerts/key'), worker = await navigator.serviceWorker.ready;
  await (await worker.pushManager.getSubscription())?.unsubscribe();   // it may belong to an old key
  let phone: PushSubscription;
  try { phone = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); } catch { throw new Error('The browser could not turn on alerts. Please try again.'); }
  await api(PATH, phone.toJSON());
  want(true);
}

async function turnOff() {
  const phone = await current();
  want(false);
  if (phone) await Promise.all([phone.unsubscribe(), api('/api/alerts/off', { endpoint: phone.endpoint }).catch(() => {})]);   // without internet, turning it off on the phone is enough
}

export function useAlerts() {
  const [on, setOn] = useState(() => wanted() && ready() && Notification.permission === 'granted'), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  // Opening the app, or coming back to it, starts the hour again.
  useEffect(() => {
    if (!on) return;
    const renew = async () => {
      if (document.visibilityState === 'hidden') return;
      const phone = await current();
      if (phone) await api(PATH, phone.toJSON()); else { want(false); setOn(false); }
    };
    const quietly = () => { renew().catch(() => {}); };   // offline: the next visit does it
    quietly();
    document.addEventListener('visibilitychange', quietly);
    return () => document.removeEventListener('visibilitychange', quietly);
  }, [on]);
  const change = async () => {
    setBusy(true); setProblem('');
    try { await (on ? turnOff() : turnOn()); setOn(!on); } catch (err) { setProblem((err as Error).message); }
    setBusy(false);
  };
  return { on, busy, problem, change };
}
