import { useEffect, useState } from 'react';
import logo from './assets/logo-gc.png';
import { backend, type ProjectSummary } from './backend';
import { Editor } from './Editor';
import { auth, type AuthState } from './api';
import { Login } from './Login';

const slugFromHash = () => decodeURIComponent(location.hash.replace(/^#(\/p\/)?/, ''));

export function App() {
  const [slug, setSlug] = useState(slugFromHash());
  // login só existe no servidor da VPS; na página do Claude e no `npm run dev` não há
  const [session, setSession] = useState<AuthState | null | 'checking'>(backend.mode === 'local' ? 'checking' : { auth: false, email: null });
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const h = () => setSlug(slugFromHash());
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);
  useEffect(() => {
    if (backend.mode !== 'local') return;
    auth.me().then(setSession).catch(() => setSession({ auth: false, email: null }));
    const ask = () => setExpired(true);
    window.addEventListener('moviemate:login', ask);
    return () => window.removeEventListener('moviemate:login', ask);
  }, []);
  if (session === 'checking') return null;
  if (session === null) return <Login onDone={(s) => { setSession(s); setExpired(false); }} />;
  const logout = async () => {
    await auth.logout();
    setSession(null);
  };
  return (
    <>
      {slug ? <Editor key={slug} slug={slug} onExit={() => (location.hash = '')} /> : <Home email={session.email} onLogout={session.auth ? logout : undefined} />}
      {/* sessão venceu no meio da edição: login por cima, sem desmontar o editor */}
      {expired && <Login overlay onDone={(s) => { setSession(s); setExpired(false); }} />}
    </>
  );
}

function Home({ email, onLogout }: { email: string | null; onLogout?: () => void }) {
  const [list, setList] = useState<ProjectSummary[] | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    backend.list().then(setList).catch((e) => { setErr(String(e.message ?? e)); setList([]); });
  }, []);
  const create = async () => {
    try {
      location.hash = await backend.create(name.trim() || 'Novo anúncio');
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <div className="home">
      <div className="brand brand-lg"><img src={logo} alt="GC" /><h1>IA Moviemate</h1></div>
      {onLogout && <div className="session muted">{email} · <button className="ghost" onClick={onLogout}>Sair</button></div>}
      <p className="muted">Você marca cortes, nomes, transições e observações; o Claude lê o mesmo projeto e aplica.</p>
      {backend.mode === 'local' && (<div className="new-project">
        <input autoFocus placeholder="Nome do anúncio (ex.: Réveillon - Clinprime - Gancho A)" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} />
        <button className="primary" onClick={create}>Criar projeto</button>
      </div>)}
      {backend.mode === 'artifact' && <p className="muted">Para começar uma edição nova, envie os vídeos brutos no chat do Claude.</p>}
      {err && <p className="error">{err}</p>}
      <ul className="project-list">
        {list === null && <li className="muted">Carregando…</li>}
        {list?.length === 0 && !err && <li className="muted">Nenhum projeto ainda.</li>}
        {list?.map((p) => (
          <li key={p.slug} onClick={() => (location.hash = p.slug)}>
            <strong>{p.name}</strong>
            <code>{p.slug}</code>
            <span className="muted">{p.clips} trechos</span>
            {p.openNotes > 0 && <span className="badge">{p.openNotes} obs. abertas</span>}
            <span className="muted">{p.updatedAt ? new Date(p.updatedAt).toLocaleString('pt-BR') : ''}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
