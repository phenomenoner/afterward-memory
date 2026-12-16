import { createHash } from 'node:crypto';
import { endianness } from 'node:os';
import { ensure } from './runtime.mjs';
import { visible } from './storage.mjs';

export const valueLimit = 262144;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const valid = ok => ensure(ok, 'PAYLOAD', 'Use finite JSON (max 32 levels, 32768 nodes) or canonical base64, up to 256 KiB.');
const object = x => x !== null && typeof x === 'object' &&
  [null, Object.prototype].includes(Object.getPrototypeOf(x)) && !Array.isArray(x);

// Canonical JSON for stable identities. No prototype interpretation, executable codecs or file references.
function encodeJSON(root) {
  let nodes=0, size=0;
  const count=n=>{ size+=n; valid(size<=valueLimit); };
  function visit(value, depth) {
    valid(++nodes<=32768 && depth<=32);
    if (value===null || typeof value==='boolean') return value;
    if (typeof value==='string') {
      valid(value.isWellFormed());
      count(Buffer.byteLength(value));
      return value;
    }
    if (typeof value==='number') {
      valid(Number.isFinite(value) && !Object.is(value,-0) && (!Number.isInteger(value) || Number.isSafeInteger(value)));
      return value;
    }
    if (Array.isArray(value)) {
      valid(value.length<=32768 && Object.keys(value).length===value.length);
      return Array.from(value,x=>visit(x,depth+1));
    }
    valid(object(value));
    const out=Object.create(null);
    for(const key of Object.keys(value).sort()) {
      valid(key.isWellFormed());
      count(Buffer.byteLength(key));
      out[key]=visit(value[key],depth+1);
    }
    return out;
  }
  return Buffer.from(JSON.stringify(visit(root,0)));
}

export function pack(input) {
  let bytes;
  const {format,schema,value}=input;
  if (format==='json') bytes=encodeJSON(value);
  else if (value instanceof Uint8Array) {
    valid(value.byteLength<=valueLimit);
    bytes=Buffer.from(value);
  } else {
    valid(typeof value==='string' && value.length<=Math.ceil(valueLimit/3)*4);
    bytes=Buffer.from(value,'base64');
    valid(bytes.toString('base64')===value);
  }
  valid(bytes.length<=valueLimit);
  return {meta:{format,schema,bytes:bytes.length,sha256:hash(bytes)},bytes};
}

export function putValue(db,id,packed) {
  if (packed) db.prepare('INSERT INTO objects(owner,data) VALUES (?,coalesce(?,zeroblob(0))) ON CONFLICT(owner) DO UPDATE SET data=excluded.data')
    .run(id,packed.bytes.length?packed.bytes:null);
}

export function checkValues(db) {
  if(db.prepare('PRAGMA user_version').get().user_version===1) return true;
  const check=db.prepare(`SELECT o.data,json_extract(m.body,'$.payload.sha256') sha,
    json_extract(m.body,'$.payload.bytes') size FROM memory m LEFT JOIN objects o ON m.id=o.owner
    WHERE o.owner IS NOT NULL OR json_type(m.body,'$.payload') IS NOT NULL`);
  for(const row of check.iterate())
    if (!row.data || row.data.length!==row.size || hash(row.data)!==row.sha) return false;
  return true;
}

export function fetchValue(db,level,now,{id,revision,key}) {
  ensure(key!==undefined ? id===undefined && revision===undefined : id!==undefined && revision!==undefined,
    'ADDRESS','Supply a key or both id and revision.');
  const row=key!==undefined
    ? db.prepare(visible+`SELECT * FROM visible WHERE level=? AND json_extract(body,'$.key')=?`).get(level,now,level,key)
    : db.prepare(visible+'SELECT * FROM visible WHERE id=?').get(level,now,id);
  ensure(row,'NOT_FOUND','The requested current record is unavailable.');
  ensure(revision===undefined || row.revision===revision,'CONFLICT','Revision changed. Refresh the reference first.');
  const {payload,text,key:label}=JSON.parse(row.body);
  const result={id:row.id,revision:row.revision,kind:row.kind,state:row.state,source:row.source,
    ...(label?{key:label}:{}),...(text?{text}:{})};
  if (!payload) return result;
  const blob=db.prepare('SELECT data FROM objects WHERE owner=?').get(row.id)?.data;
  ensure(blob && blob.length===payload.bytes && hash(blob)===payload.sha256,'CORRUPT','The stored payload did not match its receipt.');
  const value=payload.format==='json'?JSON.parse(Buffer.from(blob).toString('utf8')):Buffer.from(blob).toString('base64');
  return {...result,payload:{...payload,value}};
}

export function normalized(values) {
  ensure((Array.isArray(values) || values instanceof Float32Array) && values.length>=2 && values.length<=4096 &&
    Array.from(values).every(Number.isFinite), 'ENCODER','Use 2–4096 finite embedding values.');
  const norm=Math.hypot(...values);
  ensure(norm>0 && Number.isFinite(norm), 'ENCODER','Invalid embedding norm.');
  return Float32Array.from(values,x=>x/norm);
}

export function encodeVector(vector) {
  const bytes=Buffer.alloc(vector.length*4);
  for(let i=0;i<vector.length;i++) bytes.writeFloatLE(vector[i],i*4);
  return bytes;
}

const nativeLittleEndian=endianness()==='LE';
export function decodeVector(bytes) {
  if(typeof bytes==='string') return normalized(JSON.parse(bytes)); // pre-release v1
  ensure(bytes.length%4===0 && bytes.length>=8 && bytes.length<=16384,'CORRUPT','Invalid vector length.');
  if (nativeLittleEndian && bytes.byteOffset%4===0)
    return new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const output=new Float32Array(bytes.byteLength/4);
  for(let i=0;i<output.length;i++) output[i]=data.getFloat32(i*4,true);
  return output;
}
