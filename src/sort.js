import { lstat, mkdir, readdir, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { categoryOf, isLeftAlone, isRealFolder, moveWithoutReplacing, numbered, reasonOf, statOf } from './files.js';
import { appendRecord, readRuns, writeRuns } from './log.js';

async function freeTarget(root, category, name, taken) {
  for (let count = 1; ; count++) {
    const target = `${category}/${numbered(name, count)}`;
    if (!taken.has(target.toLowerCase()) && !(await statOf(join(root, target)))) return target;
  }
}

export async function plan(root) {
  const entries = await readdir(root, { withFileTypes: true });
  const taken = new Set();
  const moves = [];
  const skipped = [];
  for (const { name } of entries.filter((entry) => entry.isFile() && !isLeftAlone(entry.name))) {
    const category = categoryOf(name);
    const folder = await statOf(join(root, category));
    if (folder && !folder.isDirectory()) {
      skipped.push({ name, reason: `${category} is not a normal folder`, failed: true });
      continue;
    }
    const to = await freeTarget(root, category, name, taken);
    taken.add(to.toLowerCase());
    moves.push({ from: name, to });
  }
  return { moves, skipped };
}

async function moveIn(root, from, category, run) {
  const folder = join(root, category);
  if (!(await statOf(folder))) {
    await appendRecord(root, { folder: category });
    await mkdir(folder);
    run.folders.push(category);
  }
  const source = join(root, from);
  const { size } = await lstat(source);
  let move;
  await moveWithoutReplacing(source, folder, from, async (name) => {
    move = { from, to: `${category}/${name}`, size };
    await appendRecord(root, move);
  });
  return move;
}

export async function sort(root) {
  const earlier = await readRuns(root);
  const { moves, skipped } = await plan(root);
  if (!moves.length) return { done: [], skipped };

  const run = { folders: [], moves: [] };
  await writeRuns(root, [...earlier, run]);
  for (const { from, to } of moves) {
    try {
      run.moves.push(await moveIn(root, from, to.split('/')[0], run));
    } catch (error) {
      skipped.push({ name: from, reason: reasonOf(error), failed: true });
    }
  }
  await writeRuns(root, run.moves.length || run.folders.length ? [...earlier, run] : earlier);
  return { done: run.moves, skipped };
}

// An interrupted run can leave the empty file that claimed a name, with the original still untouched.
async function putBack(root, { from, to, size }) {
  const [category] = to.split('/');
  const original = await statOf(join(root, from));
  const current = (await isRealFolder(join(root, category))) ? await statOf(join(root, to)) : null;
  if (!current) return { name: to, reason: original ? `not there, ${from} is already in place` : 'not there any more' };
  if (!current.isFile()) return { name: to, reason: 'no longer a plain file' };

  if (current.size === 0 && size > 0 && original?.size === size) {
    await unlink(join(root, to));
    return { name: to, reason: `never moved, ${from} is still in place` };
  }
  return { from: to, to: await moveWithoutReplacing(join(root, to), root, from) };
}

export async function undo(root) {
  const runs = await readRuns(root);
  const run = runs.pop();
  if (!run) return null;

  const done = [];
  const skipped = [];
  const retry = [];
  for (const move of run.moves.toReversed()) {
    try {
      const result = await putBack(root, move);
      (result.reason ? skipped : done).push(result);
    } catch (error) {
      skipped.push({ name: move.to, reason: reasonOf(error), failed: true });
      retry.unshift(move);
    }
  }
  for (const category of run.folders) {
    const folder = join(root, category);
    if ((await isRealFolder(folder)) && !(await readdir(folder)).length) await rmdir(folder);
  }
  await writeRuns(root, retry.length ? [...runs, { folders: run.folders, moves: retry }] : runs);
  return { done, skipped };
}
