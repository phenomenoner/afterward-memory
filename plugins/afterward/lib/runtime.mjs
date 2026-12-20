import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export class MemoryError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MemoryError';
    this.code = code;
  }
}

export function ensure(ok, code, message) {
  if (!ok) throw new MemoryError(code, message);
}

export function publicError(error) {
  if (error instanceof MemoryError) return { code: error.code, message: error.message };
  if (error?.errcode === 5 || error?.errcode === 6)
    return { code: 'BUSY', message: 'Database is busy. Verify the current revision before retrying.' };
  return { code: 'STORAGE_ERROR', message: 'Local operation failed. Check the data directory and database with doctor.' };
}

export const digest = text => createHash('sha256').update(text, 'utf8').digest('hex');
export const normalize = s => s.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
export const levels = ['public', 'project', 'private'];
export const modes = ['normal', 'incognito', 'withhold', 'off'];

export function defaultHome() {
  const user = homedir();
  if (process.platform === 'win32') {
    // Prefer a relocated user data volume when that user profile directory already exists.
    const relocated = path.join('D:\\Users', path.basename(user), 'AppData', 'Local');
    if (/^[cC]:\\Users\\[^\\]+$/u.test(user) && existsSync(relocated))
      return path.join(relocated, 'Afterward');
    return path.join(user, 'AppData', 'Local', 'Afterward');
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(user, '.local', 'share'), 'afterward');
}

export function privateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  ensure(stat.isDirectory() && !stat.isSymbolicLink(), 'UNSAFE_PATH', 'Data directories must not be links.');
}

export function canonicalWorkspace(dir) {
  ensure(typeof dir === 'string' && path.isAbsolute(dir), 'WORKSPACE', 'An absolute workspace directory is required.');
  let real;
  try {
    real = realpathSync.native(dir);
    ensure(statSync(real).isDirectory(), 'WORKSPACE', 'Workspace must be a directory.');
  } catch {
    throw new MemoryError('WORKSPACE', 'Workspace is unavailable.');
  }
  if (process.platform === 'win32') real = real.replace(/^\\\\\?\\([A-Za-z]:\\)/u, '$1').toLowerCase();
  return real;
}

// Only a trusted host may construct options. No request parameter can choose the database.
export function environment(env = process.env) {
  return {
    workspace: env.AFTERWARD_WORKSPACE ?? process.cwd(),
    profile: env.AFTERWARD_PROFILE ?? 'default',
    home: env.AFTERWARD_HOME ?? defaultHome(),
    audience: env.AFTERWARD_AUDIENCE ?? 'project',
    mode: env.AFTERWARD_MODE ?? 'normal',
    perspective: env.AFTERWARD_PERSPECTIVE,
  };
}

export function scopeOf({ workspace = process.cwd(), profile = 'default', home = defaultHome(),
  audience = 'project', mode = 'normal', perspective } = {}) {
  ensure(typeof profile === 'string' && /^[\w.-]{1,64}$/u.test(profile), 'PROFILE', 'Invalid profile.');
  ensure(typeof home === 'string' && path.isAbsolute(home), 'HOME', 'Use an absolute data directory.');
  ensure(levels.includes(audience) && modes.includes(mode), 'POLICY', 'Unknown audience or privacy mode.');
  ensure(perspective===undefined || (typeof perspective==='string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(perspective)),
    'POLICY','Invalid host perspective.');
  const workspacePath = canonicalWorkspace(workspace);
  const scope = digest(JSON.stringify([workspacePath, profile]));
  const folder = path.join(path.resolve(home), 'spaces', scope);
  return Object.freeze({ scope, folder, file: path.join(folder, 'memory.sqlite'),
    clearance: levels.indexOf(audience), audience, mode, perspective });
}

export function readLevel(policy, audience) {
  const level = audience === undefined ? policy.clearance : levels.indexOf(audience);
  ensure(level >= 0 && level <= policy.clearance, 'AUDIENCE', 'The host has not granted this audience.');
  return level;
}
