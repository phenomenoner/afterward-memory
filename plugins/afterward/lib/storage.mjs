import { DatabaseSync } from 'node:sqlite';
import { existsSync, lstatSync, chmodSync } from 'node:fs';
import { createHmac, randomBytes } from 'node:crypto';
import path from 'node:path';
import { ensure, privateDir, levels, normalize } from './runtime.mjs';
import { schema, machineSchema, version, perspectiveVersion, checkFormat } from './database.mjs';
import { snapshot } from './backup.mjs';

// Only opening a perspective needs sealed event rows. Readers predating this
// boundary must refuse the file instead of exposing those rows through list.
function enablePerspectives(db) {
  db.exec(`CREATE INDEX IF NOT EXISTS by_perspective
    ON memory(json_extract(body,'$.perspective'),seq) WHERE kind='perspective';
    PRAGMA user_version=`+perspectiveVersion);
}

function location(policy, writing) {
  const { file, folder } = policy;
  if (writing) {
    privateDir(path.dirname(folder));
    privateDir(folder);
  }
  for (const p of [path.dirname(folder),folder,file]) {
    const stat = lstatSync(p, {throwIfNoEntry:false});
    if (!stat) continue;
    ensure(!stat.isSymbolicLink() && (p === file ? stat.isFile() && stat.nlink === 1 : stat.isDirectory()),
      'UNSAFE_PATH', 'Use a regular local database, without links.');
    // A failed first transaction can leave SQLite's empty file behind.
    if (!writing && p===file && stat.size===0) return ':memory:';
  }
  return !writing && !existsSync(file) ? ':memory:' : file;
}

// One transaction per operation. A second process sees a whole correction, never half its lineage.
export function transact(policy, writing, operation, target=version) {
  const filename = location(policy, writing);
  const transient = filename === ':memory:';
  const db = new DatabaseSync(filename, {
    readOnly: !writing && !transient, timeout: 4500, enableForeignKeyConstraints: true,
    enableDoubleQuotedStringLiterals: false, allowExtension: false,
  });
  try {
    if (writing && process.platform !== 'win32') chmodSync(filename, 0o600);
    db.exec('PRAGMA busy_timeout=4500; PRAGMA temp_store=MEMORY; PRAGMA foreign_keys=ON;');
    if (writing || transient) db.exec('PRAGMA secure_delete=ON; PRAGMA synchronous=FULL;');
    db.exec(writing ? 'BEGIN IMMEDIATE' : 'BEGIN');
    const id = db.prepare('PRAGMA application_id').get().application_id;
    const ver = db.prepare('PRAGMA user_version').get().user_version;
    if (id === 0 && ver === 0 && (writing || transient)
        && !db.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get()) {
      db.exec(schema);
      const insert = db.prepare('INSERT INTO meta VALUES (?,?)');
      insert.run('scope',policy.scope);
      insert.run('salt',randomBytes(32).toString('hex'));
    } else {
      checkFormat(db,policy.scope);
      // A failed snapshot aborts before any DDL. Reads and same-format writes
      // never create a recovery copy. An empty new file has no previous state.
      if(writing && ver<target) snapshot(policy,false,'migration');
      // Read-only access does not mutate v1. Upgrade atomically on the first authorized write.
      if (ver===1 && writing) db.exec(`ALTER TABLE vectors RENAME TO vectors_v1;
        ${machineSchema}
        INSERT INTO vectors SELECT * FROM vectors_v1;
        DROP TABLE vectors_v1;`);
    }
    if(writing && target===perspectiveVersion && ver<target) enablePerspectives(db);
    const data = operation(db, transient);
    if(writing) ensure(db.prepare('PRAGMA user_version').get().user_version===Math.max(ver,target),
      'FORMAT','Unexpected format change. The operation was rolled back.');
    db.exec('COMMIT');
    return data;
  } catch (e) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw e;
  } finally {
    db.close();
  }
}

export function fingerprint(db, ...fields) {
  const secret = db.prepare("SELECT value FROM meta WHERE name='salt'").get().value;
  return createHmac('sha256', Buffer.from(secret, 'hex')).update(JSON.stringify(fields)).digest('hex');
}

export const visible = `WITH RECURSIVE
  invalid(id) AS (
    SELECT id FROM memory WHERE level > ? OR (expires IS NOT NULL AND expires<=?)
       OR state IN ('dismissed','stale','cancelled','done')
    UNION
    SELECT child FROM basis JOIN invalid ON parent=invalid.id
  ),
  current AS (SELECT * FROM memory WHERE id NOT IN (SELECT id FROM invalid)),
  visible AS (SELECT * FROM current WHERE kind<>'perspective')
`;

export function visibleOne(db, level, now, id) {
  return db.prepare(visible + 'SELECT * FROM visible WHERE id=?').get(level, now, id);
}

export function lineage(db, id) {
  return db.prepare(`WITH RECURSIVE offspring(id) AS (
    SELECT ? UNION SELECT child FROM basis JOIN offspring ON parent=offspring.id
  ) SELECT id,revision,level,state FROM memory WHERE id IN offspring ORDER BY id`).all(id);
}

export function invalidate(db, id, now) {
  const update = db.prepare("UPDATE memory SET state='stale', revision=revision+1, changed=? WHERE id=?");
  for (const descendant of lineage(db,id)) {
    if (descendant.id !== id && !['stale','dismissed','done','cancelled'].includes(descendant.state))
      update.run(now,descendant.id);
  }
}

export function summary(row) {
  return { id: row.id, revision: row.revision, kind: row.kind, source: row.source,
    audience: levels[row.level], state: row.state };
}

export function present(row) {
  return { ...summary(row), ...JSON.parse(row.body),
    happenedAt: new Date(row.happened).toISOString(),
    recordedAt: new Date(row.created).toISOString(),
    changedAt: new Date(row.changed).toISOString(),
    ...(row.expires === null ? {} : {expiresAt: new Date(row.expires).toISOString()}),
    utility: row.utility };
}

export function erase(db, policy, {id,confirm}) {
  const affected = lineage(db,id);
  ensure(affected.length && affected.every(r => r.level <= policy.clearance),
    'NOT_FOUND', 'No erasable record at this clearance. Check dependent visibility.');
  const token = fingerprint(db, 'forget', policy.scope, affected);
  if (!confirm) return { preview: true, affected: affected.map(x=>({id:x.id,revision:x.revision})),
    count: affected.length, confirm: token };
  ensure(confirm === token, 'STALE_PREVIEW', 'The preview changed. Inspect the current affected records first.');
  const delIndex = db.prepare('DELETE FROM words WHERE rowid=(SELECT seq FROM memory WHERE id=?)');
  const delRow = db.prepare('DELETE FROM memory WHERE id=?');
  const derived=db.prepare("SELECT body,level FROM memory WHERE id=? AND source='reflection'");
  const suppress=db.prepare('INSERT OR IGNORE INTO seen(fingerprint,owner) VALUES(?,NULL)');
  for (const item of affected) {
    // A pairing key prevents automatic re-creation. Also block the exact prose from a later ordinary import.
    const row=derived.get(item.id);
    if(row) suppress.run(fingerprint(db,'content',row.level,normalize(JSON.parse(row.body).text)));
    delIndex.run(item.id);
    delRow.run(item.id);
  }
  return { removed: affected.length, scope: 'active local database including index, revisions and derived records',
    retained: 'keyed replay guards; external source files, past model contexts and backups are outside this operation' };
}
