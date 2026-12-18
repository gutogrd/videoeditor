// Fila de render (como a do Remotion Studio): um job por vez, na ordem em que entram.
import path from 'node:path';
import { projectDir, readProject } from './store';
import { renderProject, type RenderOptions } from './render';

export interface QueueJob {
  id: string;
  slug: string;
  name: string;
  options: RenderOptions;
  state: 'queued' | 'running' | 'done' | 'error' | 'canceled';
  progress: number;
  output: string;
  error?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
}

const jobs: QueueJob[] = [];
const aborts = new Map<string, AbortController>();
const canceling = new Set<string>();
let busy = false;

export function listJobs(slug?: string) {
  return jobs.filter((j) => !slug || j.slug === slug).slice().reverse().slice(0, 50);
}

export function enqueue(slug: string, options: RenderOptions): QueueJob {
  const p = readProject(slug);
  const fmt = options.format ?? 'mp4';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const range = fmt === 'png' ? `-${(options.from ?? 0).toFixed(2).replace('.', 's')}` : options.from !== undefined || options.to !== undefined ? '-trecho' : '';
  const job: QueueJob = {
    id: Math.random().toString(36).slice(2, 9),
    slug,
    name: p.name,
    options: { ...options, format: fmt },
    state: 'queued',
    progress: 0,
    output: `renders/${slug}-${stamp}${range}.${fmt}`,
    createdAt: new Date().toISOString(),
  };
  jobs.push(job);
  void next();
  return job;
}

export function cancel(id: string) {
  const j = jobs.find((x) => x.id === id);
  if (j && j.state === 'queued') j.state = 'canceled';
  // em andamento: mata o FFmpeg do passo atual; o estado vira "canceled" quando o render termina de limpar
  else if (j && j.state === 'running') {
    canceling.add(j.id);
    aborts.get(j.id)?.abort();
  }
  return j;
}

/** cancela os jobs que ainda não começaram deste projeto; um job em andamento termina antes de a pasta sumir (ver deleteProject) */
export function cancelSlug(slug: string) {
  for (const j of jobs) if (j.slug === slug && j.state === 'queued') j.state = 'canceled';
  return jobs.some((j) => j.slug === slug && j.state === 'running');
}

export function clearFinished() {
  for (let i = jobs.length - 1; i >= 0; i--) if (!['queued', 'running'].includes(jobs[i].state)) jobs.splice(i, 1);
}

async function next() {
  if (busy) return;
  const job = jobs.find((j) => j.state === 'queued');
  if (!job) return;
  busy = true;
  job.state = 'running';
  job.startedAt = new Date().toISOString();
  try {
    // lê o projeto na hora de renderizar: pega as últimas edições
    const p = readProject(job.slug);
    const ac = new AbortController();
    aborts.set(job.id, ac);
    await renderProject(p, projectDir(job.slug), path.join(projectDir(job.slug), job.output), (x) => (job.progress = x), { ...job.options, signal: ac.signal });
    job.state = 'done';
    job.progress = 1;
  } catch (e: any) {
    if (canceling.has(job.id)) job.state = 'canceled';
    else {
      job.state = 'error';
      job.error = String(e?.message ?? e);
    }
  } finally {
    aborts.delete(job.id);
    canceling.delete(job.id);
    job.finishedAt = new Date().toISOString();
    busy = false;
    void next();
  }
}
