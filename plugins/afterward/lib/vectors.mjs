import { endianness } from 'node:os';
import { ensure } from './runtime.mjs';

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
