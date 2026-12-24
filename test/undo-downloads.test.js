import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../bin/undo-downloads.js', import.meta.url));
const log = '.undo-downloads.jsonl';
const noHome = join(tmpdir(), 'undo-downloads-no-home');
const env = { ...process.env, HOME: noHome, USERPROFILE: noHome };

function cli(args, preload) {
  const flags = preload ? ['--import', preload] : [];
  return spawnSync(process.execPath, [...flags, bin, ...args], { encoding: 'utf8', env });
}

function renameHook(body) {
  const source = `
    import fs from 'node:fs/promises';
    import { syncBuiltinESMExports } from 'node:module';
    const { rename } = fs;
    let files = 0;
    fs.rename = async (from, to) => { ${body}; return rename(from, to); };
    syncBuiltinESMExports();`;
  return `data:text/javascript,${encodeURIComponent(source)}`;
}

async function folderWith(t, files) {
  const root = await mkdtemp(join(tmpdir(), 'undo-downloads-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await add(root, files);
  return root;
}

async function add(root, files) {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), text);
  }
}

async function tree(root, prefix = '') {
  const found = {};
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (path === log) continue;
    if (entry.isDirectory()) Object.assign(found, { [`${path}/`]: null }, await tree(root, `${path}/`));
    else found[path] = entry.isSymbolicLink() ? 'link' : await readFile(join(root, path), 'utf8');
  }
  return found;
}

const mixed = { 'photo.jpg': '1', 'clip.MP4': '2', 'song.mp3': '3', 'report.pdf': '4', 'bundle.zip': '5', 'setup.exe': '6', 'script.py': '7', mystery: '8' };

test('preview lists the plan and changes nothing', async (t) => {
  const root = await folderWith(t, mixed);
  const before = await tree(root);

  const { status, stdout } = cli([root]);

  assert.equal(status, 0);
  assert.match(stdout, /photo\.jpg +-> {2}Images\/photo\.jpg/);
  assert.match(stdout, /8 files would move/);
  assert.deepEqual(await tree(root), before);
  assert.ok(!(await readdir(root)).includes(log));
});

test('sorts by type, leaves the rest alone, and undo restores the exact folder', async (t) => {
  const kept = { '.hidden': 'a', 'desktop.ini': 'b', 'movie.mkv.crdownload': 'c', 'big.part': 'd', 'x.TMP': 'e', 'y.download': 'f', 'project/notes.txt': 'g' };
  const root = await folderWith(t, { ...mixed, ...kept });
  const outside = await folderWith(t, { 'elsewhere.txt': 'z' });
  await symlink(outside, join(root, 'shortcut'), 'junction');
  const before = await tree(root);

  assert.equal(cli([root, '--go']).status, 0);
  const sorted = await tree(root);
  const moved = ['Images/photo.jpg', 'Video/clip.MP4', 'Audio/song.mp3', 'Documents/report.pdf', 'Archives/bundle.zip', 'Installers/setup.exe', 'Code/script.py', 'Other/mystery'];
  assert.deepEqual(moved.map((path) => sorted[path]), Object.values(mixed));
  for (const [path, text] of Object.entries(kept)) assert.equal(sorted[path], text);
  assert.equal(sorted.shortcut, 'link');

  assert.equal(cli(['undo', root]).status, 0);
  assert.deepEqual(await tree(root), before);
  assert.ok(!(await readdir(root)).includes(log));
});

test('never overwrites on a name clash, in either direction', async (t) => {
  const root = await folderWith(t, { 'photo.jpg': 'new', 'Images/photo.jpg': 'old', 'Images/photo (2).jpg': 'older' });

  cli([root, '--go']);
  assert.equal((await tree(root))['Images/photo (3).jpg'], 'new');

  await add(root, { 'photo.jpg': 'downloaded again' });
  cli(['undo', root]);

  assert.deepEqual(await tree(root), {
    'photo.jpg': 'downloaded again',
    'photo (2).jpg': 'new',
    'Images/': null,
    'Images/photo.jpg': 'old',
    'Images/photo (2).jpg': 'older',
  });
});

test('a run that dies halfway can still be undone', async (t) => {
  const root = await folderWith(t, { 'a.pdf': 'a', 'b.pdf': 'bb', 'c.pdf': 'ccc', 'd.pdf': 'dddd' });
  const before = await tree(root);
  const dieOnThirdFile = renameHook(`if (!to.includes('.undo-downloads') && ++files === 3) process.exit(70)`);

  assert.equal(cli([root, '--go'], dieOnThirdFile).status, 70);
  const halfway = await tree(root);
  assert.equal(halfway['Documents/b.pdf'], 'bb');
  assert.equal(halfway['c.pdf'], 'ccc');
  assert.equal(halfway['Documents/c.pdf'], '');

  const { status, stdout } = cli(['undo', root]);

  assert.equal(status, 0);
  assert.match(stdout, /never moved/);
  assert.deepEqual(await tree(root), before);
});

test('a file that cannot be moved is reported and stays where it was', async (t) => {
  const root = await folderWith(t, { 'a.pdf': 'a', 'b.pdf': 'b' });
  const lockSecondFile = renameHook(`if (from.endsWith('b.pdf')) throw Object.assign(new Error('busy'), { code: 'EBUSY' })`);

  const { status, stdout } = cli([root, '--go'], lockSecondFile);

  assert.equal(status, 1);
  assert.match(stdout, /skipped b\.pdf: in use by another program/);
  assert.deepEqual(await tree(root), { 'b.pdf': 'b', 'Documents/': null, 'Documents/a.pdf': 'a' });
});

test('undo reports files that were moved or deleted since, and puts back the rest', async (t) => {
  const root = await folderWith(t, { 'a.jpg': 'a', 'b.jpg': 'b', 'c.mp3': 'c' });
  cli([root, '--go']);
  await mkdir(join(root, 'keep'));
  await rename(join(root, 'Images', 'a.jpg'), join(root, 'keep', 'a.jpg'));
  await rm(join(root, 'Audio', 'c.mp3'));

  const { status, stdout } = cli(['undo', root]);

  assert.equal(status, 0);
  assert.match(stdout, /skipped Images\/a\.jpg: not there any more/);
  assert.match(stdout, /skipped Audio\/c\.mp3: not there any more/);
  assert.deepEqual(await tree(root), { 'b.jpg': 'b', 'keep/': null, 'keep/a.jpg': 'a' });
});

test('a tampered log is refused before anything moves', async (t) => {
  const records = [
    { from: '../stolen.txt', to: 'Other/victim', size: 1 },
    { from: 'victim', to: 'Other/../../victim', size: 1 },
    { from: 'victim', to: '../victim', size: 1 },
    { from: '..', to: 'Other/victim', size: 1 },
    { folder: '..' },
  ];
  for (const record of records) {
    const parent = await folderWith(t, { victim: 'outside', 'target/Other/victim': 'inside', 'target/new.txt': 'n' });
    const root = join(parent, 'target');
    await writeFile(join(root, log), `{"run":true}\n${JSON.stringify(record)}\n`);
    const before = await tree(parent);

    for (const args of [['undo', root], [root, '--go']]) {
      const { status, stderr } = cli(args);
      assert.equal(status, 1);
      assert.match(stderr, /line 2 is not valid/);
    }
    assert.deepEqual(await tree(parent), before);
  }
});

test('a second run is undone on its own, then the first', async (t) => {
  const root = await folderWith(t, { 'a.jpg': 'a' });
  cli([root, '--go']);
  await add(root, { 'b.jpg': 'b' });
  cli([root, '--go']);
  assert.match(cli([root, '--go']).stdout, /Nothing was moved/);

  cli(['undo', root]);
  assert.deepEqual(await tree(root), { 'b.jpg': 'b', 'Images/': null, 'Images/a.jpg': 'a' });

  cli(['undo', root]);
  assert.deepEqual(await tree(root), { 'a.jpg': 'a', 'b.jpg': 'b' });
  assert.match(cli(['undo', root]).stdout, /Nothing to undo/);
});

test('does not move files through a linked category folder', async (t) => {
  const root = await folderWith(t, { 'a.jpg': 'a' });
  const outside = await folderWith(t, {});
  await symlink(outside, join(root, 'Images'), 'junction');

  const { status, stdout } = cli([root, '--go']);

  assert.equal(status, 1);
  assert.match(stdout, /Images is not a normal folder/);
  assert.deepEqual(await readdir(outside), []);
  assert.equal((await tree(root))['a.jpg'], 'a');
});

test('refuses an unquoted path with spaces instead of sorting half of it', async (t) => {
  const root = await folderWith(t, { 'a.jpg': 'a' });

  const { status, stderr } = cli([root, 'Stuff', '--go']);

  assert.equal(status, 1);
  assert.match(stderr, /more than one path/);
  assert.deepEqual(await tree(root), { 'a.jpg': 'a' });
});
