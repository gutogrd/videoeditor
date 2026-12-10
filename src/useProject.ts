import { useCallback, useEffect, useRef, useState } from 'react';
import type { Project } from '../shared/types';
import { api } from './api';

/** Compara projetos ignorando o carimbo de data. */
const key = (p: Project) => JSON.stringify({ ...p, updatedAt: undefined });

export type SaveState = 'saved' | 'saving' | 'dirty' | 'error';

/**
 * Estado do projeto aberto: salva sozinho no disco, mantém desfazer/refazer e
 * recarrega quando o project.json é alterado por fora (pelo Claude ou pela CLI).
 */
export function useProject(slug: string, onExternal: (msg: string) => void) {
  const [project, setState] = useState<Project | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const past = useRef<Project[]>([]);
  const future = useRef<Project[]>([]);
  const lastSent = useRef<string>('');
  const dirty = useRef(false);
  const current = useRef<Project | null>(null);
  current.current = project;

  useEffect(() => {
    let alive = true;
    api.get(slug).then((p) => {
      if (!alive) return;
      lastSent.current = key(p);
      past.current = [];
      future.current = [];
      setState(p);
    });
    return () => {
      alive = false;
    };
  }, [slug]);

  /** Altera o projeto. `history: false` serve para arrastos contínuos (o histórico foi salvo no início). */
  const update = useCallback((fn: (p: Project) => Project, opts: { history?: boolean } = {}) => {
    setState((prev) => {
      if (!prev) return prev;
      const next = fn(prev);
      if (next === prev) return prev;
      if (opts.history !== false) {
        past.current.push(prev);
        if (past.current.length > 200) past.current.shift();
        future.current = [];
      }
      dirty.current = true;
      return next;
    });
  }, []);

  const checkpoint = useCallback(() => {
    if (current.current) {
      past.current.push(current.current);
      future.current = [];
    }
  }, []);

  const undo = useCallback(() => {
    setState((prev) => {
      const p = past.current.pop();
      if (!p || !prev) return prev;
      future.current.push(prev);
      dirty.current = true;
      return p;
    });
  }, []);

  const redo = useCallback(() => {
    setState((prev) => {
      const p = future.current.pop();
      if (!p || !prev) return prev;
      past.current.push(prev);
      dirty.current = true;
      return p;
    });
  }, []);

  const flush = useCallback(async () => {
    const p = current.current;
    if (!p || !dirty.current) return;
    dirty.current = false;
    const k = key(p);
    if (k === lastSent.current) {
      setSaveState('saved');
      return;
    }
    lastSent.current = k;
    setSaveState('saving');
    try {
      await api.save(slug, p);
      setSaveState(dirty.current ? 'dirty' : 'saved');
    } catch {
      setSaveState('error');
      dirty.current = true;
    }
  }, [slug]);

  // salvamento automático
  useEffect(() => {
    if (!project || !dirty.current) return;
    setSaveState('dirty');
    const t = setTimeout(flush, 500);
    return () => clearTimeout(t);
  }, [project, flush]);

  // mudanças feitas fora da interface
  useEffect(() => {
    const hot = import.meta.hot;
    if (!hot) return;
    const handler = (data: { slug: string; content: string }) => {
      if (data.slug !== slug) return;
      let incoming: Project;
      try {
        incoming = JSON.parse(data.content);
      } catch {
        return;
      }
      const k = key(incoming);
      if (k === lastSent.current || (current.current && k === key(current.current))) return;
      lastSent.current = k;
      setState((prev) => {
        if (prev) {
          past.current.push(prev);
          future.current = [];
        }
        return incoming;
      });
      onExternal('Projeto atualizado pelo Claude');
    };
    hot.on('project:changed', handler);
    return () => hot.off?.('project:changed', handler);
  }, [slug, onExternal]);

  /** Substitui o projeto sem passar pelo salvamento (ex.: resposta do upload, já gravada no disco). */
  const replaceFromServer = useCallback((p: Project) => {
    lastSent.current = key(p);
    setState((prev) => {
      if (prev) past.current.push(prev);
      return p;
    });
  }, []);

  return { project, update, checkpoint, undo, redo, flush, saveState, replaceFromServer };
}
