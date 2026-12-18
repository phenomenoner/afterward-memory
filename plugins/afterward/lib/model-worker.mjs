import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { model, readAsset } from './model.mjs';
import { normalized } from './values.mjs';

export async function loadModel(directory) {
  const root=realpathSync(directory);
  const require=createRequire(join(root,'package.json'));
  function dependency(name) {
    const file=realpathSync(require.resolve(name));
    if (!file.startsWith(join(root,'node_modules')+sep)) throw new Error('Missing inference dependency');
    return require(file);
  }
  const {Tokenizer}=dependency('@huggingface/tokenizers');
  const ort=dependency('onnxruntime-web/wasm');
  ort.env.wasm.numThreads=1;
  const tokenizer=new Tokenizer(JSON.parse(readAsset(root,model.files[0]).toString('utf8')),
    {model_max_length:model.maxTokens});
  const session=await ort.InferenceSession.create(readAsset(root,model.files[1]),{executionProviders:['wasm']});
  return async text=>{
    const {ids}=tokenizer.encode(text);
    // Keep the final separator. There is one unpadded sequence, so every position contributes.
    if (ids.length>model.maxTokens) ids.splice(model.maxTokens-1,ids.length-model.maxTokens);
    const input={}, shape=[1,ids.length];
    let output;
    try {
      for (const name of session.inputNames) {
        const values=name==='input_ids'?ids:ids.map(()=>name==='attention_mask'?1:0);
        input[name]=new ort.Tensor('int64',BigInt64Array.from(values,BigInt),shape);
      }
      output=await session.run(input);
      const states=output.last_hidden_state.data;
      if (states.length!==ids.length*model.dimensions) throw new Error('Unexpected model output');
      const sum=new Float64Array(model.dimensions);
      for (let i=0;i<states.length;i++) sum[i%sum.length]+=states[i];
      // Normalizing the sum is equivalent to normalizing the mean.
      return normalized(Array.from(sum));
    } finally {
      for (const tensor of [...Object.values(input),...Object.values(output??{})]) tensor.dispose();
    }
  };
}

let inference;
if (!isMainThread && parentPort) parentPort.on('message',async ({text,buffer})=>{
  const state=new Int32Array(buffer,0,1);
  try {
    inference??=await loadModel(workerData);
    new Float32Array(buffer,4).set(await inference(text));
    Atomics.store(state,0,1);
  } catch {
    Atomics.store(state,0,-1);
  } finally { Atomics.notify(state,0); }
});
