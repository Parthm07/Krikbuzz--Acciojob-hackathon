import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { signIn, signOut, type User } from './auth';

export function Sheet({ title, lead, close, children }: { title: string; lead: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} aria-labelledby="sheetTitle" onClose={close}>
      <div className="dtop"><div><h1 id="sheetTitle">{title}</h1><p className="lead">{lead}</p></div><button className="x" aria-label="Close" onClick={() => ref.current?.close()}>×</button></div>
      {children}
    </dialog>
  );
}

/** Sign in or create an account, in one sheet over whatever the fan was looking at. */
export function SignIn({ why, done, close }: { why: string; done: () => void; close: () => void }) {
  const [creating, setCreating] = useState(false), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false);
  const title = creating ? 'Create account' : 'Sign in';
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget), get = (key: string) => String(form.get(key) ?? '');
    const email = get('email').trim(), password = get('password'), name = get('name').trim();
    const wrong = creating && !name ? 'Enter your name.' : !/^\S+@\S+\.\S+$/.test(email) ? 'Enter a valid email.' : !password ? 'Enter your password.'
      : creating && password.length < 8 ? 'Use at least 8 characters for the password.' : '';
    setProblem(wrong);
    if (wrong) return;
    setBusy(true);
    try { await signIn({ email, password, ...(creating && { name }) }); done(); } catch (err) { setProblem((err as Error).message); setBusy(false); }
  };
  return (
    <Sheet title={title} lead={creating ? 'Predict, chat and ask about the match.' : why} close={close}>
      <form className="auth" noValidate onSubmit={submit}>
        {creating && <div className="field"><label htmlFor="fName">Name</label><input id="fName" name="name" autoComplete="name" maxLength={40} /></div>}
        <div className="field"><label htmlFor="fEmail">Email</label><input id="fEmail" name="email" type="email" autoComplete="username" autoCapitalize="none" /></div>
        <div className="field"><label htmlFor="fPass">Password</label><input id="fPass" name="password" type="password" maxLength={128} autoComplete={creating ? 'new-password' : 'current-password'} />{creating && <small className="muted">At least 8 characters</small>}</div>
        <p className="err" role="alert">{problem}</p>
        <button className="btn main" disabled={busy}>{busy ? 'Please wait…' : title}</button>
      </form>
      <p className="swap">{creating ? 'Have an account?' : 'New here?'} <button type="button" onClick={() => { setCreating(!creating); setProblem(''); }}>{creating ? 'Sign in' : 'Create account'}</button></p>
    </Sheet>
  );
}

export const Account = ({ user, close }: { user: User; close: () => void }) => (
  <Sheet title={user.name} lead={user.role === 'admin' ? `${user.email}, admin` : user.email} close={close}>
    <button className="btn line" style={{ marginTop: 20 }} onClick={signOut}>Sign out</button>
  </Sheet>
);
