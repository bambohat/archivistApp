import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';

const DEFAULT_MODEL_ID = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';

// Always download from Hugging Face Hub and cache persistently in the browser Cache API / OPFS
env.allowLocalModels = false;
env.useBrowserCache = true;
if (env.backends?.onnx?.wasm) {
  // Single-threaded WASM avoids COOP/COEP SharedArrayBuffer errors in iframes & mobile browsers
  env.backends.onnx.wasm.numThreads = 1;
}

type WorkerRequest =
  | { id: number; type: 'load'; modelId?: string }
  | { id: number; type: 'embed'; texts: string[]; modelId?: string };

let extractorPromise: Promise<FeatureExtractionPipeline> | null = null;
let loadedModelId: string | null = null;

async function getExtractor(modelId = DEFAULT_MODEL_ID, requestId?: number): Promise<FeatureExtractionPipeline> {
  if (extractorPromise && loadedModelId === modelId) {
    return extractorPromise;
  }
  loadedModelId = modelId;
  extractorPromise = (async () => {
    const ext = await pipeline('feature-extraction', modelId, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (info: { status?: string; file?: string; progress?: number; loaded?: number; total?: number }) => {
        self.postMessage({
          type: 'progress',
          id: requestId,
          status: info.status || 'loading',
          file: info.file || '',
          progress: typeof info.progress === 'number' ? info.progress : undefined,
        });
      },
    });
    return ext as unknown as FeatureExtractionPipeline;
  })();

  try {
    return await extractorPromise;
  } catch (err) {
    extractorPromise = null;
    loadedModelId = null;
    throw err;
  }
}

self.addEventListener('message', async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'load') {
      await getExtractor(msg.modelId || DEFAULT_MODEL_ID, msg.id);
      self.postMessage({ id: msg.id, type: 'loaded', modelId: msg.modelId || DEFAULT_MODEL_ID });
      return;
    }

    if (msg.type === 'embed') {
      const extractor = await getExtractor(msg.modelId || DEFAULT_MODEL_ID, msg.id);
      const texts = msg.texts || [];
      if (texts.length === 0) {
        self.postMessage({ id: msg.id, type: 'embedded', vectors: [] });
        return;
      }

      const vectors: number[][] = [];
      const batchSize = 8;
      for (let i = 0; i < texts.length; i += batchSize) {
        const batch = texts.slice(i, i + batchSize).map((t) => (t || '').slice(0, 1200));
        const output = await extractor(batch, { pooling: 'mean', normalize: true });
        const raw = output.data as Float32Array;
        const dims = output.dims;
        const dim = dims[dims.length - 1] || 384;
        for (let b = 0; b < batch.length; b++) {
          const slice = raw.slice(b * dim, (b + 1) * dim);
          vectors.push(Array.from(slice));
        }
        self.postMessage({
          id: msg.id,
          type: 'embed-progress',
          done: Math.min(i + batch.length, texts.length),
          total: texts.length,
        });
      }

      self.postMessage({ id: msg.id, type: 'embedded', vectors });
    }
  } catch (err) {
    self.postMessage({
      id: msg.id,
      type: 'error',
      error: err instanceof Error ? err.message : 'Neural embedding worker error.',
    });
  }
});
