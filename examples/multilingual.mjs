// A real local lookup in an isolated workspace. No personal database or model download.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Afterward } from '../plugins/afterward/index.mjs';
import { modelStatus } from '../plugins/afterward/lib/model.mjs';

const status=modelStatus();
if (status.state!=='ready') {
  console.error('Local model:',status.state);
  console.error(status.state==='off'?'Unset AFTERWARD_EMBEDDING or set it to local.':
    'Run npm run setup:model from the source kit, then node ./afterward.mjs model.');
  process.exitCode=1;
} else {
  const parent=realpathSync(tmpdir());
  const home=mkdtempSync(join(parent,'afterward-languages-'));
  try {
    const options={home,workspace:home};
    const note='將會議改到下星期五的下午。';
    const query='When is our meeting?';
    const first=new Afterward(options);
    const saved=first.run('observe',{kind:'episode',source:'user',text:note});
    const lexical=new Afterward({...options,encoder:false});
    const hybrid=new Afterward(options);
    const search=(client,query)=>client.run('prepare',{query,limit:1}).cards;
    const words=search(lexical,query);
    const [match]=search(hybrid,query);
    assert.equal(search(lexical,'會議')[0].id,saved.id);
    assert.equal(words.length,0);
    assert.equal(match?.id,saved.id);
    assert.deepEqual(match.reason,['embedding']);
    assert.equal(search(hybrid,'What color are pumpkins?').length,0);
    console.log('Question:',query);
    console.log('Keywords:',words.length);
    console.log('Hybrid:',match.text);
    console.log('Reason:',match.reason.join(', '));
  } finally {
    const actual=realpathSync(home);
    assert(actual===home && dirname(actual)===parent);
    rmSync(actual,{recursive:true,maxRetries:2});
  }
}
