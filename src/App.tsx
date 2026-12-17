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
  const [err, setErr] = useState('');
  const [menu, setMenu] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ kind: 'new' } | { kind: 'rename' | 'delete'; p: ProjectSummary } | null>(null);
  const canCreate = backend.mode === 'local';
  const canManage = !!backend.rename && !!backend.remove;
  const load = () => backend.list().then(setList).catch((e) => { setErr(String(e.message ?? e)); setList([]); });
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [menu]);
  return (
    <div className="home">
      <div className="brand brand-lg"><img src={logo} alt="GC" /><h1>IA Moviemate</h1></div>
      {onLogout && <div className="session muted">{email} · <button className="ghost" onClick={onLogout}>Sair</button></div>}
      <p className="muted">Você marca cortes, nomes, transições e observações; o Claude lê o mesmo projeto e aplica.</p>
      {backend.mode === 'artifact' && <p className="muted">Para começar uma edição nova, envie os vídeos brutos no chat do Claude.</p>}
      {err && <p className="error">{err}</p>}
      {list === null && <p className="muted">Carregando…</p>}
      {list && (
        <div className="project-grid">
          {canCreate && (
            <button className="project-card new-card" onClick={() => setDialog({ kind: 'new' })}>
              <span className="new-plus">+</span>
              <span className="new-label">Novo projeto</span>
            </button>
          )}
          {list.map((p) => (
            <div key={p.slug} className="project-card" role="link" tabIndex={0} onClick={() => (location.hash = p.slug)} onKeyDown={(e) => e.key === 'Enter' && (location.hash = p.slug)}>
              <div className="thumb">
                <Thumb p={p} />
                {canManage && (
                  <button className="card-menu-btn" title="Mais opções" onClick={(e) => { e.stopPropagation(); setMenu(menu === p.slug ? null : p.slug); }}>⋯</button>
                )}
                {menu === p.slug && (
                  <div className="card-menu" onClick={(e) => e.stopPropagation()}>
                    <button onClick={() => { setMenu(null); setDialog({ kind: 'rename', p }); }}>Renomear</button>
                    <button className="danger" onClick={() => { setMenu(null); setDialog({ kind: 'delete', p }); }}>Excluir</button>
                  </div>
                )}
              </div>
              <div className="card-info">
                <strong title={p.name}>{p.name}</strong>
                <span className="muted">{p.updatedAt ? new Date(p.updatedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : ''}</span>
                <span className="muted">{p.clips} {p.clips === 1 ? "trecho" : "trechos"}{p.openNotes > 0 && <span className="badge">{p.openNotes} obs. abertas</span>}</span>
              </div>
            </div>
          ))}
        </div>
      )}
      {list?.length === 0 && !err && !canCreate && <p className="muted">Nenhum projeto ainda.</p>}
      {dialog && <ProjectDialog dialog={dialog} onClose={() => setDialog(null)} onDone={() => { setDialog(null); void load(); }} />}
    </div>
  );
}

function Thumb({ p }: { p: ProjectSummary }) {
  const [ok, setOk] = useState(!!backend.thumb);
  return ok && backend.thumb ? (
    <img src={backend.thumb(p.slug, p.updatedAt)} alt="" loading="lazy" onError={() => setOk(false)} />
  ) : (
    <div className="thumb-empty" aria-hidden>
      <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" /></svg>
    </div>
  );
}

type Dialog = { kind: 'new' } | { kind: 'rename' | 'delete'; p: ProjectSummary };

function ProjectDialog({ dialog, onClose, onDone }: { dialog: Dialog; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(dialog.kind === 'rename' ? dialog.p.name : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      if (dialog.kind === 'new') {
        location.hash = await backend.create(name.trim() || 'Novo anúncio');
        return onClose();
      }
      if (dialog.kind === 'rename') {
        if (!name.trim()) throw new Error('Digite um nome.');
        await backend.rename!(dialog.p.slug, name.trim());
      } else await backend.remove!(dialog.p.slug);
      onDone();
    } catch (e: any) {
      setErr(String(e.message ?? e));
      setBusy(false);
    }
  };
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" onClick={(e) => e.stopPropagation()}>
        {dialog.kind === 'delete' ? (
          <>
            <h2>Excluir “{dialog.p.name}”?</h2>
            <p>Isso apaga o projeto, os vídeos enviados e os renders. <strong>Não tem volta.</strong></p>
          </>
        ) : (
          <>
            <h2>{dialog.kind === 'new' ? 'Novo projeto' : 'Renomear projeto'}</h2>
            <input autoFocus maxLength={120} placeholder="Nome do anúncio (ex.: Réveillon - Clinprime - Gancho A)" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
          </>
        )}
        {err && <p className="error">{err}</p>}
        <div className="modal-actions">
          <button className="ghost" onClick={onClose}>Cancelar</button>
          <button className={dialog.kind === 'delete' ? 'danger-solid' : 'primary'} disabled={busy} onClick={submit}>
            {busy ? 'Aguarde…' : dialog.kind === 'new' ? 'Criar projeto' : dialog.kind === 'rename' ? 'Salvar' : 'Excluir para sempre'}
          </button>
        </div>
      </div>
    </div>
  );
}
