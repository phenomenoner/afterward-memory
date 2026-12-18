import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { Afterward } from '../plugins/afterward/index.mjs';

export function fixture(t, overrides={}) {
  const parent=realpathSync(tmpdir());
  const directory=mkdtempSync(join(parent,'afterward-test-'));
  const workspace=join(directory,'一個 workspace');
  const home=join(directory,'private data');
  mkdirSync(workspace);
  t.after(()=>{
    if (process.env.AFTERWARD_KEEP_TEST_OUTPUT==='1') return;
    const current=realpathSync(directory);
    if (dirname(current)!==parent || !basename(current).startsWith('afterward-test-'))
      throw new Error('Unexpected test directory');
    rmSync(current,{recursive:true,maxRetries:2});
  });
  const options={home,workspace,encoder:false,...overrides};
  const fresh=(changes={})=>new Afterward({...options,...changes});
  const memory=fresh();
  const run=memory.run.bind(memory);
  return {directory,workspace,home,options,fresh,run,
    record:(text,fields={})=>run('observe',{kind:'episode',source:'user',text,...fields})};
}

export const correction = (r,text,fields={})=>({
  id:r.id,revision:r.revision,text,reason:'User corrected the original.',...fields,
});
export const outcome = (r,action,fields={})=>({
  id:r.id,revision:r.revision,outcome:action,source:'user',evidence:'Verified in another session',...fields,
});
export const code = value => e=>e.code===value;
