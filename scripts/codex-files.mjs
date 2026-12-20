import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, delimiter, isAbsolute } from 'node:path';

const win=process.platform==='win32';
export function executable() {
  if (process.env.AFTERWARD_CODEX_BIN) {
    assert(isAbsolute(process.env.AFTERWARD_CODEX_BIN),'Use an absolute path for AFTERWARD_CODEX_BIN.');
    return realpathSync(process.env.AFTERWARD_CODEX_BIN);
  }
  for (const dir of process.env.PATH.split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    const arch=process.arch==='arm64'?'aarch64':'x86_64';
    const native=join(dir,'node_modules','@openai','codex','node_modules','@openai','codex-win32-'+process.arch,
      'vendor',arch+'-pc-windows-msvc','bin','codex.exe');
    for (const f of win?[join(dir,'codex.exe'),native]:[join(dir,'codex')]) if(existsSync(f)) return realpathSync(f);
  }
  throw new Error('Supply the absolute path of Codex CLI in AFTERWARD_CODEX_BIN.');
}

export function sameTree(src,dst) {
  const paths=readdirSync(src,{recursive:true,withFileTypes:true}).filter(x=>x.isFile())
    .map(x=>relative(src,join(x.parentPath,x.name))).sort();
  const inventory=readdirSync(dst,{recursive:true,withFileTypes:true});
  assert(!inventory.some(x=>x.isSymbolicLink()),'Unexpected link in installed plugin.');
  assert.deepEqual(inventory.filter(x=>x.isFile()).map(x=>relative(dst,join(x.parentPath,x.name))).sort(),paths);
  const hash=createHash('sha256');
  for (const name of paths) {
    const expected=readFileSync(join(src,name));
    assert.deepEqual(readFileSync(join(dst,name)),expected,name);
    hash.update(name.replaceAll('\\','/')).update('\0').update(expected).update('\0');
  }
  return {files:paths.length,sha256:hash.digest('hex')};
}
