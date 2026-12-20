import { digest, ensure } from './runtime.mjs';

export const application=0x41465452; // AFTR
export const version=2;
export const perspectiveVersion=3;

export function checkFormat(db,scope) {
  const id=db.prepare('PRAGMA application_id').get().application_id;
  const ver=db.prepare('PRAGMA user_version').get().user_version;
  ensure(id===application && [1,version,perspectiveVersion].includes(ver),
    'FORMAT','Unknown database format. No migration attempted.');
  ensure(db.prepare("SELECT value FROM meta WHERE name='scope'").get()?.value===scope,
    'SCOPE','This database belongs to another workspace or profile.');
  return ver;
}

function checkValues(db) {
  if(db.prepare('PRAGMA user_version').get().user_version===1) return true;
  const check=db.prepare(`SELECT o.data,json_extract(m.body,'$.payload.sha256') sha,
    json_extract(m.body,'$.payload.bytes') size FROM memory m LEFT JOIN objects o ON m.id=o.owner
    WHERE o.owner IS NOT NULL OR json_type(m.body,'$.payload') IS NOT NULL`);
  for(const row of check.iterate())
    if(!row.data || row.data.length!==row.size || digest(row.data)!==row.sha) return false;
  return true;
}

// The owner doctor and recovery path must agree on object and index integrity.
export function health(db,full=false) {
  const check=full?'integrity_check':'quick_check';
  const ok=db.prepare('PRAGMA '+check).all().every(r=>r[check]==='ok');
  const orphan=db.prepare('PRAGMA foreign_key_check').get();
  const unindexed=db.prepare('SELECT 1 FROM memory LEFT JOIN words ON words.rowid=seq WHERE words.rowid IS NULL LIMIT 1').get();
  const dangling=db.prepare('SELECT 1 FROM words LEFT JOIN memory ON seq=words.rowid WHERE seq IS NULL LIMIT 1').get();
  const valuesAligned=checkValues(db);
  return {integrity:ok && !orphan && valuesAligned,valuesAligned,indexAligned:!unindexed && !dangling};
}

export const machineSchema = `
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

export const schema = `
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

export const localIndexSchema=`
    CREATE TABLE local_vectors (
      owner TEXT PRIMARY KEY REFERENCES memory(id) ON DELETE CASCADE,
      space TEXT NOT NULL, embedding BLOB NOT NULL
    ) STRICT;
    CREATE TRIGGER invalidate_local_vector AFTER UPDATE OF body ON memory
      BEGIN DELETE FROM local_vectors WHERE owner=NEW.id; END;
  `;
