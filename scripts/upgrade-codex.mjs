// Run from the new, trusted kit at the already registered local marketplace.
// This is an explicit owner operation, never a postinstall hook.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { environment, ensure, publicError, scopeOf } from '../plugins/afterward/lib/runtime.mjs';
import { liveFingerprint, recovery, snapshot } from '../plugins/afterward/lib/backup.mjs';
import { executable, sameTree } from './codex-files.mjs';
import pkg from '../plugins/afterward/package.json' with {type:'json'};

const inside=(parent,child)=>{
  const r=relative(parent,child);
  return r!=='..' && !r.startsWith('..'+sep) && !isAbsolute(r);
};
function upgrade() {
  ensure(process.argv.length===3 && process.argv[2]==='--apply','ARGUMENT',
    'Run with --apply to back up all scopes and update the registered local Codex plugin.');
  const config={...environment(),audience:'private'},policy=scopeOf(config);
  ensure(!policy.perspective && policy.mode==='normal','POLICY','Use a normal, unbound owner session.');
  const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
  const cache=join(resolve(process.env.CODEX_HOME || join(homedir(),'.codex')),'plugins','cache');
  const home=realpathSync(config.home);
  ensure(!inside(root,home) && !inside(cache,home),'UNSAFE_PATH','Place memory outside the kit and plugin cache.');
  const exe=executable();
  const cli=(...args)=>JSON.parse(execFileSync(exe,['plugin',...args,'--json'],
    {cwd:root,encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']}));
  const sources=cli('marketplace','list').marketplaces.filter(m=>m.name==='afterward-local');
  ensure(sources.length===1 && !relative(root,realpathSync(sources[0].root)),
    'MARKETPLACE','Run the kit registered as afterward-local. No plugin was changed.');
  const original=liveFingerprint(policy);
  const backup=snapshot(policy,true,'upgrade');
  console.log(JSON.stringify({stage:'backed-up',...backup}));
  ensure(liveFingerprint(policy)===original,'CHANGED','Memory changed during backup. Pause writers before upgrading.');
  // Publish the recovery location before invoking the installer. A failed CLI
  // may still have replaced its cache. Never automatically roll back data.
  const id='afterward@afterward-local';
  const install=cli('add',id);
  ensure(install.pluginId===id && install.version===pkg.version,'INSTALL','Check the installed plugin and version.');
  const checked=sameTree(join(root,'plugins','afterward'),install.installedPath);
  const verified=recovery('verify-backup',config,{from:backup.backup});
  ensure(verified.sha256===backup.sha256,'BACKUP_INVALID','Recheck the archive after installation.');
  ensure(liveFingerprint(policy)===original,'CHANGED','Plugin installed, but memory files changed. Check concurrent writers before any recovery.');
  console.log(JSON.stringify({stage:'installed',version:install.version,pluginId:id,...checked,memoryUnchanged:true,
    advice:'Review both hooks in Codex, then start a new conversation.'}));
}
try { upgrade(); } catch(error) {
  const detail=publicError(error);
  if(detail.code==='STORAGE_ERROR') detail.message='Check the data home and Codex marketplace. If a backup receipt was printed, check the installed version before retrying.';
  console.error(JSON.stringify({error:detail}));
  process.exitCode=1;
}
