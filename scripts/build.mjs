// Dependency-free, reproducible source kit. Keep the inclusion list explicit to exclude local state.
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join, dirname, relative, resolve, isAbsolute } from 'node:path';
import { readFileSync, writeFileSync, readdirSync, realpathSync, mkdirSync, lstatSync, renameSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const plugin='plugins/afterward/';
const pluginFiles=[
  '.codex-plugin/plugin.json','.mcp.json','bin/afterward.mjs','hooks/hooks.json',
  'index.mjs','package.json','skills/afterward/SKILL.md','studio/index.html','studio/studio.css','studio/studio.js',
  ...['codex','contract','demo','lifecycle','local-index','model','model-worker','recall','runtime','stdio','storage','studio','values'].map(n=>'lib/'+n+'.mjs'),
];
const names=[
  '.agents/plugins/marketplace.json','README.md','README.en.md','LICENSE','AGENT-API.md',
  'assets/two-taps.png','afterward.mjs','package.json',
  'examples/replay.mjs','examples/multilingual.mjs','examples/python_agent.py',
  'scripts/model/package.json','scripts/model/package-lock.json','scripts/setup-model.mjs',
  ...['build','measure','local-turns','verify-codex','verify-studio'].map(n=>'scripts/'+n+'.mjs'),
  ...['core.test','integration.test','model.test','values.test','studio.test','decisions.test','fixture'].map(n=>'tests/'+n+'.mjs'),
  ...pluginFiles.map(n=>plugin+n),
].sort();
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const attributes=name=>(name.endsWith('/afterward.mjs')?0o100755:0o100644)*65536;
const input=name=>{
  const path=join(root,name);
  const r=relative(realpathSync(root),realpathSync(path));
  assert(!r.startsWith('..') && !isAbsolute(r) && r.replaceAll('\\','/')===name && lstatSync(path).isFile(),name);
  return readFileSync(path);
};
const tree=join(root,plugin);
const actual=readdirSync(tree,{recursive:true,withFileTypes:true});
assert(!actual.some(d=>d.isSymbolicLink()),'No linked files allowed in the plugin.');
assert.deepEqual(actual.filter(d=>d.isFile()).map(d=>relative(tree,join(d.parentPath,d.name)).replaceAll('\\','/')).sort(),
  [...pluginFiles].sort(),'Check the plugin inclusion list before packaging.');
const version=JSON.parse(input(plugin+'package.json')).version;
assert.match(version,/^\d+\.\d+\.\d+$/u);
assert.equal(version,JSON.parse(input(plugin+'.codex-plugin/plugin.json')).version);
const base='afterward-'+version;
const entries=names.map(name=>({name,bytes:input(name)}));
const manifest=entries.map(({name,bytes})=>sha(bytes)+'  '+name+'\n').join('');
entries.push({name:'MANIFEST.sha256',bytes:Buffer.from(manifest)});
assert.equal(new Set(entries.map(r=>r.name.toLowerCase())).size,entries.length);

// ZIP32, UTF-8 names, raw DEFLATE, 1980-01-01. No extra metadata, absolute paths, native executables or secrets.
const u16=n=>{const b=Buffer.alloc(2);b.writeUInt16LE(n);return b;};
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
const local=[],central=[];
let offset=0;
for (const {name,bytes} of entries) {
  const label=base+'/'+name;
  const filename=Buffer.from(label);
  const data=deflateRawSync(bytes,{level:9});
  assert(inflateRawSync(data).equals(bytes));
  const common=Buffer.concat([u16(20),u16(0x800),u16(8),u16(0),u16(33),u32(crc32(bytes)),
    u32(data.length),u32(bytes.length),u16(filename.length),u16(0)]);
  const block=Buffer.concat([u32(0x04034b50),common,filename,data]);
  local.push(block);
  central.push(Buffer.concat([u32(0x02014b50),u16(0x0314),common,u16(0),u16(0),u16(0),
    u32(attributes(label)),u32(offset),filename]));
  offset+=block.length;
}
const index=Buffer.concat(central);
const zip=Buffer.concat([...local,index,u32(0x06054b50),u16(0),u16(0),u16(entries.length),
  u16(entries.length),u32(index.length),u32(offset),u16(0)]);
const out=resolve(root,'out');
mkdirSync(out,{recursive:true});
assert(!lstatSync(out).isSymbolicLink() && realpathSync(out)===join(realpathSync(root),'out'));
function publish(name,bytes) {
  const final=join(out,name);
  if(existsSync(final)) {
    const stat=lstatSync(final);
    assert(stat.isFile() && !stat.isSymbolicLink() && stat.nlink===1,'Unexpected output path.');
    if(readFileSync(final).equals(bytes)) return;
  }
  const temp=join(out,'.'+name+'.'+process.pid+'.tmp');
  writeFileSync(temp,bytes,{flag:'wx'});
  renameSync(temp,final);
  assert(readFileSync(final).equals(bytes));
}
publish(base+'.zip',zip);
publish(base+'.zip.sha256',Buffer.from(sha(zip)+'  '+base+'.zip\n'));
console.log(JSON.stringify({file:'out/'+base+'.zip',files:entries.length,bytes:zip.length,sha256:sha(zip)}));
