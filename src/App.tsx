import { useEffect, useState } from 'react';
import { api, type ProjectSummary } from './api';
import { Editor } from './Editor';

const slugFromHash = () => decodeURIComponent(location.hash.match(/^#\/p\/(.+)$/)?.[1] ?? '');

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
  useEffect(() => {
    api.list().then(setList).catch(() => setList([]));
  }, []);
  const create = async () => {
    const { slug } = await api.create(name.trim() || 'Novo anúncio');
    location.hash = `#/p/${slug}`;
  };
  return (
    <div className="home">
      <h1>Editor de anúncios</h1>
      <p className="muted">Você marca cortes, nomes, transições e observações; o Claude lê o mesmo projeto e aplica.</p>
      <div className="new-project">
        <input autoFocus placeholder="Nome do anúncio (ex.: Réveillon - Clinprime - Gancho A)" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} />
        <button className="primary" onClick={create}>Criar projeto</button>
      </div>
      <ul className="project-list">
        {list === null && <li className="muted">Carregando…</li>}
        {list?.length === 0 && <li className="muted">Nenhum projeto ainda.</li>}
        {list?.map((p) => (
          <li key={p.slug} onClick={() => (location.hash = `#/p/${p.slug}`)}>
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
