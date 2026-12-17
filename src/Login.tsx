import { useState } from 'react';
import logo from './assets/logo-gc.png';
import { auth, type AuthState } from './api';

/** login do Moviemate na VPS (conta do Supabase da GC) */
export function Login({ onDone, overlay }: { onDone: (s: AuthState) => void; overlay?: boolean }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      onDone(await auth.login(email, password));
    } catch (x: any) {
      setErr(x.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`login ${overlay ? 'login-overlay' : ''}`}>
      <form className="login-card" onSubmit={submit}>
        <div className="brand brand-lg"><img src={logo} alt="GC" /><h1>IA Moviemate</h1></div>
        <p className="muted">{overlay ? 'Sua sessão terminou. Entre de novo para continuar: nada do que você editou se perdeu.' : 'Entre com a sua conta da GC.'}</p>
        <label>E-mail<input type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>Senha<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {err && <p className="error">{err}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
      </form>
    </div>
  );
}
