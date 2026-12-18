import { scopeOf, ensure } from './runtime.mjs';
import { visible, visibleOne, transact } from './storage.mjs';
import { encodeVector } from './values.mjs';
import { localEncoder, selectEncoder } from './model.mjs';

// Derived data is independent of caller-provided vectors. Old readers still work;
// even a correction from an older client invalidates the derived vector.
export function hasLocalIndex(db) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='local_vectors'").get());
}

function put(db,id,values) {
  if (!hasLocalIndex(db)) db.exec(`
    CREATE TABLE local_vectors (
      owner TEXT PRIMARY KEY REFERENCES memory(id) ON DELETE CASCADE,
      space TEXT NOT NULL, embedding BLOB NOT NULL
    ) STRICT;
    CREATE TRIGGER invalidate_local_vector AFTER UPDATE OF body ON memory
      BEGIN DELETE FROM local_vectors WHERE owner=NEW.id; END;
  `);
  db.prepare('INSERT OR REPLACE INTO local_vectors VALUES(?,?,?)')
    .run(id,localEncoder.name,encodeVector(values));
}

export function indexLocalText(db,row,text) {
  if (!text || row.source==='document' || row.kind==='intention') return;
  const values=localEncoder.embed(text);
  if (values) put(db,row.id,values);
}

// Explicit maintenance only. Read in bounded batches and release the SQLite lock
// during inference. Recheck visibility and revision before attaching each result.
export function reindex(options={}) {
  const policy=scopeOf(options);
  ensure(policy.mode==='normal','PRIVACY','Reindex requires normal mode.');
  ensure(selectEncoder(options.encoder)===localEncoder,'MODEL','Enable and install the local model first.');
  const report={space:localEncoder.name,indexed:0,changed:0};
  const level=policy.clearance;
  let after=0, end;
  while (true) {
    const rows=transact(policy,false,db=>{
      const now=Date.now();
      end??=db.prepare(visible+'SELECT max(seq) n FROM visible WHERE level=?').get(level,now,level).n??0;
      const missing=hasLocalIndex(db)?
        ' AND NOT EXISTS (SELECT 1 FROM local_vectors WHERE owner=m.id AND space=?)':'';
      return db.prepare(visible+`SELECT id,seq,revision,json_extract(body,'$.text') text FROM visible m
        WHERE level=? AND seq>? AND seq<=? AND source<>'document' AND kind<>'intention'
        AND state IN ('active','accepted','proposed') AND json_type(body,'$.text')='text'`+
        missing+' ORDER BY seq LIMIT 32').all(level,now,level,after,end,...(missing?[localEncoder.name]:[]));
    });
    if (!rows.length) break;
    for (const row of rows) {
      row.values=localEncoder.embed(row.text);
      ensure(row.values,'MODEL','Inference unavailable. Earlier batches are safe to resume.');
    }
    transact(policy,true,db=>{
      const now=Date.now();
      for (const row of rows) {
        const current=visibleOne(db,level,now,row.id);
        if (!current || current.level!==level || current.revision!==row.revision ||
            current.source==='document' || current.kind==='intention' ||
            !['active','accepted','proposed'].includes(current.state) || JSON.parse(current.body).text!==row.text) {
          report.changed++;
          continue;
        }
        put(db,row.id,row.values);
        report.indexed++;
      }
    });
    after=rows.at(-1).seq;
  }
  return report;
}
