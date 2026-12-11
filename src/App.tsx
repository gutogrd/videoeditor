import { useEffect, useState } from 'react';
import logo from './assets/logo-gc.png';
import { backend, type ProjectSummary } from './backend';
import { Editor } from './Editor';

const slugFromHash = () => decodeURIComponent(location.hash.replace(/^#(\/p\/)?/, ''));

export function App() {
  const [slug, setSlug] = useState(slugFromHash());
  useEffect(() => {
    const h = () => setSlug(slugFromHash());
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);
  if (slug) return <Editor key={slug} slug={slug} onExit={() => (location.hash = '')} />;
  return <Home />;
}

function Home() {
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
