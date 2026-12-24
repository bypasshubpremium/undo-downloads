import { open, readFile, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { categories, statOf } from './files.js';

export const logName = '.undo-downloads.jsonl';

const isPlainName = (value) => typeof value === 'string' && basename(value) === value && !/^[. ]*$/.test(value);

function isMove({ from, to, size }) {
  const [category, name, ...deeper] = String(to).split('/');
  return isPlainName(from) && categories.includes(category) && isPlainName(name) && !deeper.length && Number.isSafeInteger(size);
}

function addRecord(runs, line) {
  const record = JSON.parse(line);
  if (record.run === true) return runs.push({ folders: [], moves: [] });
  const run = runs.at(-1);
  if (categories.includes(record.folder)) return run.folders.push(record.folder);
  if (!isMove(record)) throw new Error('unknown record');
  return run.moves.push(record);
}

// Whatever follows the last newline is a half-written record, and its move never started.
export async function readRuns(root) {
  const path = join(root, logName);
  const stats = await statOf(path);
  if (!stats) return [];
  if (!stats.isFile()) throw new Error(`${logName} is not a plain file, nothing was touched`);

  const lines = (await readFile(path, 'utf8')).split('\n').slice(0, -1);
  const runs = [];
  for (const [index, line] of lines.entries()) {
    try {
      addRecord(runs, line);
    } catch {
      throw new Error(`${logName} line ${index + 1} is not valid, nothing was touched`);
    }
  }
  return runs;
}

async function save(path, records, flags) {
  const handle = await open(path, flags);
  try {
    await handle.writeFile(records.map((record) => `${JSON.stringify(record)}\n`).join(''));
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export const appendRecord = (root, record) => save(join(root, logName), [record], 'a');

export async function writeRuns(root, runs) {
  const path = join(root, logName);
  if (!runs.length) return rm(path, { force: true });
  const records = runs.flatMap(({ folders, moves }) => [{ run: true }, ...folders.map((folder) => ({ folder })), ...moves]);
  const draft = `${path}.tmp`;
  await rm(draft, { force: true });
  await save(draft, records, 'wx');
  await rename(draft, path);
}
