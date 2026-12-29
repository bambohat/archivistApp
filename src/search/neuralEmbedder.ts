import { NEURAL_MODEL_ID } from './searchEngine';

export type NeuralEngineStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface NeuralEngineState {
  status: NeuralEngineStatus;
  modelId: string;
  progress: number; // 0..100
  statusText: string;
  error: string | null;
  enabled: boolean;
}

const NEURAL_ENABLED_KEY = 'the_archivist_neural_enabled_v1';

class NeuralEmbedderClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    {
      resolve: (val: unknown) => void;
      reject: (err: Error) => void;
      onEmbedProgress?: (done: number, total: number) => void;
    }
  >();
  private listeners = new Set<(state: NeuralEngineState) => void>();
  private fileProgress = new Map<string, number>();

  private state: NeuralEngineState = {
    status: 'idle',
    modelId: NEURAL_MODEL_ID,
    progress: 0,
    statusText: '',
    error: null,
    enabled: (() => {
      try {
        return localStorage.getItem(NEURAL_ENABLED_KEY) === 'true';
      } catch {
        return false;
      }
    })(),
  };

  getState(): NeuralEngineState {
    return this.state;
  }

  subscribe(listener: (state: NeuralEngineState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  private emit(patch: Partial<NeuralEngineState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('../workers/embeddingWorker.ts', import.meta.url), {
      type: 'module',
    });

    worker.addEventListener('message', (event: MessageEvent) => {
      const msg = event.data as {
        id?: number;
        type: string;
        status?: string;
        file?: string;
        progress?: number;
        done?: number;
        total?: number;
        vectors?: number[][];
        error?: string;
      };

      if (msg.type === 'progress') {
        if (msg.file && typeof msg.progress === 'number') {
          this.fileProgress.set(msg.file, msg.progress);
          const vals = Array.from(this.fileProgress.values());
          const avg = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
          const shortFile = msg.file.split('/').pop() || msg.file;
          this.emit({
            status: 'loading',
            progress: Math.min(99, Math.round(avg)),
            statusText: `Downloading ${shortFile} (${Math.round(msg.progress)}%)`,
          });
        } else if (msg.status === 'ready') {
          this.emit({ status: 'ready', progress: 100, statusText: 'Neural model ready' });
        } else if (msg.status) {
          this.emit({ status: 'loading', statusText: 'Initializing neural model...' });
        }
        return;
      }

      if (msg.type === 'embed-progress' && typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id);
        entry?.onEmbedProgress?.(msg.done || 0, msg.total || 0);
        return;
      }

      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        if (msg.type === 'error') {
          entry.reject(new Error(msg.error || 'Neural embedding failed.'));
        } else {
          entry.resolve(msg);
        }
      }
    });

    worker.addEventListener('error', (err) => {
      const message = err.message || 'Embedding worker crashed.';
      this.emit({ status: 'error', error: message, statusText: '' });
      for (const [, entry] of this.pending) {
        entry.reject(new Error(message));
      }
      this.pending.clear();
    });

    this.worker = worker;
    return worker;
  }

  private send<T>(
    payload: Record<string, unknown>,
    onEmbedProgress?: (done: number, total: number) => void
  ): Promise<T> {
    const worker = this.ensureWorker();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (val: unknown) => void,
        reject,
        onEmbedProgress,
      });
      worker.postMessage({ ...payload, id });
    });
  }

  async ensureLoaded(): Promise<void> {
    if (this.state.status === 'ready') return;
    this.fileProgress.clear();
    this.emit({
      status: 'loading',
      progress: 1,
      statusText: 'Loading multilingual neural model...',
      error: null,
    });
    try {
      await this.send({ type: 'load', modelId: NEURAL_MODEL_ID });
      try {
        localStorage.setItem(NEURAL_ENABLED_KEY, 'true');
      } catch {
        // ignore storage errors
      }
      this.emit({
        status: 'ready',
        enabled: true,
        progress: 100,
        statusText: 'Neural model ready (cached offline)',
        error: null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load neural search model.';
      this.emit({ status: 'error', error: msg, statusText: '' });
      throw err;
    }
  }

  async embedTexts(
    texts: string[],
    onProgress?: (done: number, total: number) => void
  ): Promise<number[][]> {
    if (texts.length === 0) return [];
    await this.ensureLoaded();
    const res = await this.send<{ vectors: number[][] }>(
      { type: 'embed', texts, modelId: NEURAL_MODEL_ID },
      onProgress
    );
    return res.vectors || [];
  }

  async embedQuery(query: string): Promise<number[]> {
    const vectors = await this.embedTexts([query]);
    return vectors[0] || [];
  }
}

export const neuralEmbedder = new NeuralEmbedderClient();
