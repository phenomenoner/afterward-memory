import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, isAbsolute } from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { privateDir, ensure, defaultHome } from '../plugins/afterward/lib/runtime.mjs';
import { model, modelDir, readAsset } from '../plugins/afterward/lib/model.mjs';
import { loadModel } from '../plugins/afterward/lib/model-worker.mjs';

const {values}=parseArgs({options:{from:{type:'string'},offline:{type:'boolean'}}});
const source=fileURLToPath(new URL('./model/',import.meta.url));
async function verify(dir) {
  const embed=await loadModel(dir);
  const a=await embed('將會議改到下星期五的下午。');
  const b=await embed('When is our meeting?');
  const similarity=a.reduce((s,x,i)=>s+x*b[i],0);
  ensure(a.length===model.dimensions && similarity>=model.threshold,'MODEL','Cross-language check failed.');
  return {model:model.name,space:model.space,dimensions:a.length,similarity:Number(similarity.toFixed(4))};
}

async function download(file,target) {
  const url='https://huggingface.co/'+model.repository+'/resolve/'+model.revision+'/'+file.name;
  const response=await fetch(url,{signal:AbortSignal.timeout(600000)});
  ensure(response.ok && response.url.startsWith('https:'),'MODEL','Model download failed (HTTP '+response.status+').');
  let size=0;
  const chunks=[];
  for await (const chunk of response.body) {
    size+=chunk.length;
    ensure(size<=file.bytes,'MODEL','Unexpected download size.');
    chunks.push(chunk);
  }
  writeFileSync(target,Buffer.concat(chunks),{flag:'wx',mode:0o600});
}

async function install() {
  ensure(isAbsolute(modelDir),'HOME','Use an absolute user data path.');
  privateDir(defaultHome());
  privateDir(dirname(modelDir));
  if (existsSync(modelDir)) return {...await verify(modelDir),state:'already installed'};
  ensure(!values.offline || values.from,'MODEL','Use --from DIR with --offline.');
  ensure(process.env.npm_execpath,'MODEL','Run npm run setup:model from the source kit.');
  // An interrupted setup must never make a partial model available to retrieval.
  const dir=mkdtempSync(join(dirname(modelDir),'.install-'));
  for (const file of model.files) {
    const target=join(dir,file.name);
    mkdirSync(dirname(target),{recursive:true,mode:0o700});
    if (values.from) {
      const nested=resolve(values.from,file.name);
      copyFileSync(existsSync(nested)?nested:resolve(values.from,basename(file.name)),target);
    } else await download(file,target);
    readAsset(dir,file);
  }
  for (const name of ['package.json','package-lock.json']) copyFileSync(join(source,name),join(dir,name));
  const npm=spawnSync(process.execPath,[process.env.npm_execpath,'ci','--ignore-scripts','--no-audit','--no-fund',
    ...(values.offline?['--offline']:[])],{cwd:dir,stdio:'inherit',windowsHide:true});
  ensure(npm.status===0,'MODEL','Failed to install the pinned JavaScript and WebAssembly runtime.');
  const checked=await verify(dir);
  ensure(!existsSync(modelDir),'MODEL','Another setup installed the model. Run setup again to verify.');
  renameSync(dir,modelDir);
  return {...checked,state:'installed'};
}

try { console.log(JSON.stringify(await install(),null,2)); }
catch (err) {
  console.error('Model setup failed:',err.message);
  process.exitCode=1;
}
