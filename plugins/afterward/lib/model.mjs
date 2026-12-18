import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { Worker } from 'node:worker_threads';
import { defaultHome, digest, ensure } from './runtime.mjs';

export const model = Object.freeze({
  name:'sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2',
  repository:'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
  revision:'2c4055b12046f11709e9df2c122e59ffbdc2f900',
  space:'afterward.minilm-l12-v2.q8.2c4055b1.mean128.v1',
  dimensions:384, maxTokens:128, threshold:0.40,
  files:[
    {name:'tokenizer.json',bytes:17082913,sha256:'b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441'},
    {name:'onnx/model_quantized.onnx',bytes:118308126,sha256:'66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc'},
  ],
});

// Executable dependencies live in one host-owned location, never under a caller's workspace or database.
export const modelDir = join(defaultHome(),'models',model.space);
export function readAsset(directory, file) {
  const path=join(directory,file.name);
  const st=lstatSync(path);
  ensure(st.isFile() && st.size===file.bytes,'MODEL','Unexpected model file or size.');
  const bytes=readFileSync(path);
  ensure(digest(bytes)===file.sha256,'MODEL','Model checksum mismatch.');
  return bytes;
}

let worker, failed=false, idle;
function stop() {
  clearTimeout(idle);
  if (worker) void worker.terminate();
  worker=undefined;
}

export function installed() {
  return isAbsolute(modelDir) && existsSync(join(modelDir,'package-lock.json')) &&
    existsSync(join(modelDir,'node_modules')) && model.files.every(f=>existsSync(join(modelDir,f.name)));
}

// Preserve the synchronous SDK while sharing the async WASM session across MCP requests.
// No query cache, server or runtime downloads. A failed worker cannot block lexical retrieval.
function embed(text) {
  if (failed || !installed()) return null;
  try {
    if (!worker) {
      const current=new Worker(new URL('./model-worker.mjs',import.meta.url),{execArgv:[],workerData:modelDir});
      current.on('error',()=>{ if (worker===current) { failed=true; stop(); } });
      current.on('exit',()=>{ if (worker===current) worker=undefined; });
      current.unref();
      worker=current;
    }
    const buffer=new SharedArrayBuffer(4+model.dimensions*4);
    const state=new Int32Array(buffer,0,1);
    worker.postMessage({text,buffer});
    Atomics.wait(state,0,0,15000);
    if (Atomics.load(state,0)!==1) throw new Error('Inference failed');
    clearTimeout(idle);
    idle=setTimeout(stop,120000).unref();
    return new Float32Array(buffer,4);
  } catch {
    failed=true;
    stop();
    return null;
  }
}

// Avoid holding a database write lock during a cold start.
export function warmLocalModel() {
  if (!worker) embed('Afterward');
}

export const localEncoder=Object.freeze({name:model.space,threshold:model.threshold,embed});

export function selectEncoder(option) {
  if (option===false) return undefined;
  if (option!==undefined && option!=='local') return option;
  const mode=option??process.env.AFTERWARD_EMBEDDING??'local';
  ensure(['off','local'].includes(mode),'ENCODER','AFTERWARD_EMBEDDING must be local or off.');
  return mode==='local' && installed()?localEncoder:undefined;
}

// Report the selected search path without paying a model startup cost on status requests.
export function encoderStatus(encoder) {
  if (!encoder) return {mode:'lexical'};
  if (encoder!==localEncoder) return {mode:'custom'};
  if (failed || !installed()) return {mode:'lexical',fallback:true};
  return {mode:'local',space:model.space,state:worker?'ready':'cold'};
}

// A cheap settings check alone does not establish that the runtime can actually execute.
export function modelStatus() {
  const enabled=Boolean(selectEncoder());
  const ready=enabled && Boolean(embed('Afterward'));
  return {model:model.name,space:model.space,dimensions:model.dimensions,threshold:model.threshold,
    state:ready?'ready':enabled?'failed':process.env.AFTERWARD_EMBEDDING==='off'?'off':'missing',
    retrieval:ready?'hybrid':'lexical',local:true};
}
