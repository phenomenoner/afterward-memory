// Run from the source kit with node examples/perspectives.mjs.
// Choices are scripted to illustrate release timing. No model or network.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import assert from 'node:assert/strict';
import { Afterward } from '../plugins/afterward/index.mjs';

const parent=realpathSync(tmpdir());
const home=mkdtempSync(join(parent,'afterward-example-'));
try {
  let day=1;
  const options={workspace:home,home,encoder:false,clock:()=>Date.UTC(2026,3,day)};
  const owner=new Afterward(options);
  const original=owner.run('observe',{source:'user',kind:'episode',text:'A photo worked only on the editor’s computer.'});
  const method={applies:'Delivering media',action:'Test under the recipient’s conditions.',
    except:'For an online preview, verify the link and access instead of disconnecting.'};
  const subject='Album review';
  const open=participant=>owner.run('perspective',{participant,subject,opening:'method',exposure:'reconstruction'}).id;
  const left=open('Editor'), right=open('Reviewer');
  const editor=new Afterward({...options,perspective:left});
  const reviewer=new Afterward({...options,perspective:right});
  const share=perspective=>owner.run('deliver',{perspective,expected:owner.run('replay',{perspective}).revision,
    id:original.id,revision:original.revision,share:'method',via:'handoff',method});
  const judge=(client,stage,choice,reason,uses)=>client.run('judge',{stage,choice,reason,uses,expected:client.run('replay').revision});
  const advice=share(right);
  assert.deepEqual(editor.run('replay').steps,[]);
  assert.deepEqual(reviewer.run('replay').steps[0].method,method);
  assert(!JSON.stringify(reviewer.run('replay')).includes(original.id));
  day++;
  const initial=judge(editor,'first','Copy the album','The brief says this is an exhibition.',[]);
  judge(reviewer,'first','Ask about delivery','We need to know how the audience will open it.',[advice.id]);
  day++;
  const info=owner.run('observe',{source:'user',kind:'fact',text:'It is an online preview.'});
  share(left);
  for(const [perspective,client] of [[left,editor],[right,reviewer]]) {
    const receipt=owner.run('deliver',{perspective,expected:client.run('replay').revision,
      id:info.id,revision:info.revision,share:'history',via:'handoff'});
    const tip=client.run('replay').steps.find(s=>s.method);
    assert.equal(client.run('replay').steps.at(-1).text,'It is an online preview.');
    judge(client,'later','Check link access','The recipient needs to open the preview online.',[tip.id,receipt.id]);
  }
  const before=editor.run('replay',{asOf:initial.at});
  const report=owner.run('compare',{perspectives:[left,right]});
  assert.equal(before.steps.length,1);
  assert.equal(report.distinctSources,1);
  console.log('Before the handoff:',before.steps[0].choice);
  for(const p of report.positions) console.log(p.participant,p.first,'→',p.choice);
  console.log('Distinct sources for the final decisions:',report.distinctSources);
} finally {
  const dir=realpathSync(home);
  assert(dir===home && dirname(dir)===parent && basename(dir).startsWith('afterward-example-'));
  rmSync(dir,{recursive:true,maxRetries:2});
}
