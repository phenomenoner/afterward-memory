import { DatabaseSync } from 'node:sqlite';
import { existsSync, lstatSync, chmodSync } from 'node:fs';
import { createHmac, randomBytes } from 'node:crypto';
import path from 'node:path';
import { ensure, privateDir, levels, normalize } from './runtime.mjs';

const application = 0x41465452; // AFTR
const version = 2;

const machineSchema = `
  CREATE TABLE objects (
    owner TEXT PRIMARY KEY REFERENCES memory(id) ON DELETE CASCADE,
    data BLOB NOT NULL CHECK(length(data)<=262144)
  ) STRICT;
  CREATE INDEX by_key ON memory(level,json_extract(body,'$.key')) WHERE json_extract(body,'$.key') IS NOT NULL;
  CREATE TABLE vectors (
    owner TEXT PRIMARY KEY REFERENCES memory(id) ON DELETE CASCADE,
    space TEXT NOT NULL,
    embedding ANY NOT NULL CHECK(typeof(embedding)='blob' OR (typeof(embedding)='text' AND json_valid(embedding)))
  ) STRICT;
  CREATE INDEX by_space ON vectors(space);
  PRAGMA user_version=${version};
`;

const schema = `
  CREATE TABLE meta (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE memory (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    revision INTEGER NOT NULL CHECK (revision>0),
    kind TEXT NOT NULL,
    source TEXT NOT NULL,
    state TEXT NOT NULL,
    level INTEGER NOT NULL CHECK (level BETWEEN 0 AND 2),
    body TEXT NOT NULL CHECK(json_valid(body)),
    happened INTEGER NOT NULL,
    created INTEGER NOT NULL,
    changed INTEGER NOT NULL,
    expires INTEGER,
    utility INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX by_state ON memory(level,state,kind,changed);
  CREATE INDEX expiration ON memory(expires) WHERE expires IS NOT NULL;
  CREATE TABLE basis (
    child TEXT NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
    parent TEXT NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
    PRIMARY KEY (child,parent)
  ) STRICT;
  CREATE INDEX children ON basis(parent);
  CREATE TABLE prior (
    id TEXT NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    old TEXT NOT NULL,
    reason TEXT NOT NULL,
    changed INTEGER NOT NULL,
    PRIMARY KEY(id, revision)
  ) STRICT;
  CREATE TABLE results (
    id TEXT NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    verdict TEXT NOT NULL,
    source TEXT NOT NULL,
    evidence TEXT NOT NULL,
    ts INTEGER NOT NULL,
    PRIMARY KEY(id,revision)
  ) STRICT;
  -- A forgotten event leaves only a keyed replay guard. No text, source label or path.
  CREATE TABLE seen (
    fingerprint TEXT PRIMARY KEY,
    owner TEXT REFERENCES memory(id) ON DELETE SET NULL
  ) STRICT;
  CREATE INDEX owners ON seen(owner);
  CREATE TABLE roles (
    owner TEXT NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
    side TEXT NOT NULL,
    role TEXT NOT NULL,
    PRIMARY KEY(owner, side, role)
  ) STRICT;
  CREATE INDEX by_role ON roles(side,role);
  ${machineSchema}
  CREATE VIRTUAL TABLE words USING fts5(terms, tokenize='unicode61 remove_diacritics 0');
  INSERT INTO words(words,rank) VALUES ('secure-delete',1);
  PRAGMA application_id=${application};
`;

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
export function transact(policy, writing, operation) {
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
      ensure(id === application && (ver===1 || ver===version), 'FORMAT', 'Unknown database format. No migration attempted.');
      ensure(db.prepare("SELECT value FROM meta WHERE name='scope'").get()?.value === policy.scope,
        'SCOPE', 'This database belongs to another workspace or profile.');
      // Read-only access does not mutate v1. Upgrade atomically on the first authorized write.
      if (ver===1 && writing) db.exec(`ALTER TABLE vectors RENAME TO vectors_v1;
        ${machineSchema}
        INSERT INTO vectors SELECT * FROM vectors_v1;
        DROP TABLE vectors_v1;`);
    }
    const data = operation(db, transient);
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
  visible AS (SELECT * FROM memory WHERE id NOT IN (SELECT id FROM invalid))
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
