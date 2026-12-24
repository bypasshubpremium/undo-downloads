#!/usr/bin/env node
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { plan, sort, undo } from '../src/sort.js';

const help = `usage: undo-downloads [path]         show what would move
       undo-downloads [path] --go    move it
       undo-downloads undo [path]    put the last run back

path defaults to the Downloads folder in your home directory.`;

const count = (items) => `${items.length} ${items.length === 1 ? 'file' : 'files'}`;

function report(moves, skipped) {
  const width = Math.min(40, moves.reduce((widest, { from }) => Math.max(widest, from.length), 0));
  for (const { from, to } of moves) console.log(`${from.padEnd(width)}  ->  ${to}`);
  for (const { name, reason } of skipped) console.log(`skipped ${name}: ${reason}`);
  if (skipped.some(({ failed }) => failed)) process.exitCode = 1;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { go: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) return console.log(help);

  const isUndo = positionals[0] === 'undo';
  const [path, ...extra] = positionals.slice(isUndo ? 1 : 0);
  if (extra.length) throw new Error('more than one path given, put quotes around a path with spaces');
  if (path === '') throw new Error('the path is empty');
  const shown = path ?? join(homedir(), 'Downloads');
  const root = resolve(shown);
  const target = await stat(root).catch(() => null);
  if (!target?.isDirectory()) throw new Error(`${shown} is not a folder`);

  if (isUndo) {
    const result = await undo(root);
    if (!result) return console.log(`Nothing to undo in ${shown}`);
    report(result.done, result.skipped);
    return console.log(`\n${count(result.done)} put back.`);
  }

  if (values.go) {
    const { done, skipped } = await sort(root);
    report(done, skipped);
    if (!done.length) return console.log(`Nothing was moved in ${shown}`);
    return console.log(`\n${count(done)} moved. To put them back: undo-downloads undo${path ? ` "${path}"` : ''}`);
  }

  const { moves, skipped } = await plan(root);
  report(moves, skipped);
  if (!moves.length) return console.log(`Nothing to sort in ${shown}`);
  console.log(`\n${count(moves)} would move. Nothing has changed yet, add --go to do it.`);
}

main().catch((error) => {
  console.error(`undo-downloads: ${error.message}`);
  process.exitCode = 1;
});
