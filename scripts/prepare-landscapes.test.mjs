import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('prepare-landscapes.mjs', import.meta.url));
const get = (path) => JSON.parse(readFileSync(path, 'utf8'));
const put = (path, value) => writeFileSync(path, JSON.stringify(value));
const hash = (data) => createHash('sha256').update(data).digest('hex');
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

// A neutral 1200x800 grayscale baseline JPEG. Each block is DC zero + EOB.
// Keep testing even if the public catalogue withdraws every scene.
function jpeg(quality) {
  const table = (kind) => [0xff, 0xc4, 0, 20, kind, 1, ...Array(15).fill(0), 0];
  return Buffer.from([
    0xff,
    0xd8,
    0xff,
    0xdb,
    0,
    67,
    0,
    ...Array(64).fill(quality),
    0xff,
    0xc0,
    0,
    11,
    8,
    3,
    32,
    4,
    176,
    1,
    1,
    0x11,
    0,
    ...table(0),
    ...table(16),
    0xff,
    0xda,
    0,
    8,
    1,
    1,
    0,
    0,
    63,
    0,
    ...Array(3750).fill(0),
    0xff,
    0xd9,
  ]);
}
const first = {
  id: 'first',
  title: 'Test only',
  description: 'Sample',
  credit: 'Test',
  license: 'Test',
  day: hash(jpeg(1)),
  night: hash(jpeg(2)),
};

function cli(args, failure) {
  const result = spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, failure ? 1 : 0, result.stderr + result.stdout);
  if (failure) assert.match(result.stderr, failure);
  return result.stdout;
}

// All writes are temporary.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'cope-art-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const spec = join(root, 'spec.json'),
    dest = join(root, 'candidate');
  const scene = { ...first, id: 'sample', day: 'My Day.jpg', night: 'Night.jpeg' };
  writeFileSync(join(root, scene.day), jpeg(1));
  writeFileSync(join(root, scene.night), jpeg(2));
  put(spec, { version: 1, scenes: [scene] });
  const prepare = ['prepare', spec, dest];
  function reject(error) {
    cli(prepare, error);
    assert.equal(existsSync(dest), false);
  }
  return {
    root,
    scene,
    spec,
    dest,
    prepare,
    reject,
    review: join(dest, 'review.json'),
    output: join(dest, 'landscapes'),
    index: join(dest, 'landscapes', 'index.json'),
  };
}

test('checks the repository catalogue and copies an ordered mix without changing the base', (t) => {
  const f = fixture(t);
  assert.match(cli(['check']), /Checked \d+ scenes and \d+ JPEGs/);
  const base = join(f.root, 'base');
  mkdirSync(base);
  put(join(base, 'index.json'), { version: 1, scenes: [first] });
  for (const key of ['day', 'night'])
    copyFileSync(join(f.root, f.scene[key]), join(base, first[key] + '.jpg'));
  put(f.spec, { version: 1, scenes: [{ reuse: first.id }, f.scene] });
  cli([...f.prepare, '--base', base]);
  assert.deepEqual(get(join(base, 'index.json')).scenes, [first]);
  cli(['check', f.output]);
  assert.deepEqual(get(f.index), { version: 1, scenes: [first, { ...first, id: f.scene.id }] });
  assert.deepEqual(
    readdirSync(f.output).sort(),
    ['index.json', first.day + '.jpg', first.night + '.jpg'].sort(),
  );
  assert.equal(hash(readFileSync(join(f.output, first.day + '.jpg'))), first.day);
  const record = get(f.review);
  assert.equal(record.catalogueSha256, hash(readFileSync(f.index)));
  assert.equal(record.reviewer, '');
  assert.equal(record.decision, 'pending');
  assert.ok(record.scenes.every((row) => !row.licenseChecked && row.anatomy === 'pending'));
  if (process.platform !== 'win32') assert.equal(statSync(f.review).mode & 0o077, 0);
  cli(['review', f.dest], /pending/);
});

test('requires an owner, UTC dates and per-scene licensing and anatomy, bound to these exact bytes', (t) => {
  const f = fixture(t);
  cli(f.prepare);
  const record = get(f.review);
  Object.assign(record, {
    reviewer: 'Synthetic unit test only',
    reviewedOn: day(-1),
    reviewBy: day(1),
    decision: 'approved',
  });
  Object.assign(record.scenes[0], {
    licenseChecked: true,
    anatomy: 'checked',
    rightsReference: 'Unit test only',
  });
  const verify = (data, error) => {
    put(f.review, data);
    cli(['review', f.dest], error);
  };
  verify({ ...record, reviewer: ' ' }, /reviewer/);
  verify({ ...record, reviewBy: day(0) }, /dates/);
  verify({ ...record, reviewedOn: day(1) }, /dates/);
  verify({ ...record, reviewedOn: '2025-02-29' }, /dates/);
  verify({ ...record, scenes: [] }, /every scene/);
  for (const change of [
    { id: 'other' },
    { anatomy: 'pending' },
    { licenseChecked: false },
    { rightsReference: '' },
  ]) {
    verify({ ...record, scenes: [{ ...record.scenes[0], ...change }] }, /anatomy|rights reference/);
  }
  verify(record);
  writeFileSync(
    f.review,
    JSON.stringify(record).replace('"decision":', '"decision":"pending","decision":'),
  );
  cli(['review', f.dest], /Duplicate JSON field/);
  record.scenes[0].anatomy = 'not-present';
  verify(record);
  const updated = get(f.index);
  updated.scenes[0].title = 'Unreviewed';
  put(f.index, updated);
  verify(record, /does not match/);
});

test('withdrawal produces only a v1 empty index and preserves any existing output', (t) => {
  const f = fixture(t);
  put(f.spec, { version: 1, scenes: [] });
  cli(f.prepare);
  assert.deepEqual(readdirSync(f.output), ['index.json']);
  assert.deepEqual(get(f.index), { version: 1, scenes: [] });
  cli(['check', f.output]);
  writeFileSync(f.review, 'untouched');
  cli(f.prepare, /EEXIST/);
  assert.equal(readFileSync(f.review, 'utf8'), 'untouched');
  const link = join(f.root, 'another');
  symlinkSync(f.dest, link, 'dir');
  cli(['prepare', f.spec, link], /EEXIST/);
  cli(['prepare', f.spec, join(f.output, 'nested'), '--base', f.output], /outside/);
});

test('enforces the manifest limits, scalar counts, strict keys and complete pairs', (t) => {
  const f = fixture(t);
  for (const [change, error] of [
    [{ id: 'Capital' }, /ID/],
    [{ id: 'a'.repeat(32) }, /ID/],
    [{ reviewer: 'private' }, /fields/],
    [{ day: undefined }, /fields/],
    [{ night: '' }, /filename/],
    [{ day: f.scene.night }, /distinct/],
    [{ title: '🌿'.repeat(51) }, /title/],
    [{ description: 'a'.repeat(221) }, /description/],
    [{ credit: ' '.repeat(2) }, /credit/],
    [{ credit: 'a'.repeat(141) }, /credit/],
    [{ license: 'a'.repeat(141) }, /license/],
    [{ description: 'text\u202e' }, /description/],
    [{ license: '\n' }, /license/],
  ]) {
    put(f.spec, { version: 1, scenes: [{ ...f.scene, ...change }] });
    f.reject(error);
  }
  for (const [spec, error] of [
    [{ version: 2, scenes: [] }, /v1/],
    [{ version: 1, scenes: [], notes: 'private' }, /fields/],
    [{ version: 1, scenes: Array(13).fill(f.scene) }, /12 scenes/],
    [{ version: 1, scenes: [f.scene, f.scene] }, /duplicate/],
    [{ version: 1, scenes: [{ reuse: first.id }] }, /reuse/],
  ]) {
    put(f.spec, spec);
    f.reject(error);
  }
  writeFileSync(f.spec, Buffer.alloc(32769));
  f.reject(/32768/);
  writeFileSync(f.spec, Buffer.from([0xff]));
  f.reject(/UTF-8/);
  put(f.spec, { version: 1, scenes: [{ ...f.scene, title: 'A "title": one' }] });
  cli(['prepare', f.spec, join(f.root, 'quotes')]);
  put(f.spec, {
    version: 1,
    scenes: Array.from({ length: 12 }, (_, n) => ({
      ...f.scene,
      id: 'a' + n,
      title: '🌿'.repeat(50),
    })),
  });
  cli(f.prepare);
  cli(['check', f.output]);
});

test('rejects unsafe filenames, absent images, symlinks, directories and oversized input', (t) => {
  const f = fixture(t);
  for (const day of [
    '../art.jpg',
    'folder/image.jpg',
    'https://example.invalid/x.jpg',
    '/abs.jpg',
    'a\\b.jpg',
  ]) {
    put(f.spec, { version: 1, scenes: [{ ...f.scene, day }] });
    f.reject(/filename/);
  }
  const path = join(f.root, 'other.jpg');
  put(f.spec, { version: 1, scenes: [{ ...f.scene, day: 'other.jpg' }] });
  f.reject(/sample day .*ENOENT/);
  symlinkSync(join(f.root, f.scene.day), path);
  f.reject(/ELOOP|EMLINK/);
  rmSync(path);
  mkdirSync(path);
  f.reject(/regular file|EISDIR/);
  rmSync(path, { recursive: true });
  writeFileSync(path, Buffer.alloc(1024 * 1024 + 1));
  f.reject(/1048576/);
});

test('rejects embedded metadata before or after a scan and malformed image data', (t) => {
  const f = fixture(t);
  const path = join(f.root, f.scene.day),
    orig = readFileSync(path);
  for (const tag of [0xe1, 0xe2, 0xed, 0xfe]) {
    const extra = Buffer.from([0xff, tag, 0, 5, 71, 80, 83]);
    for (const pos of [2, orig.length - 2]) {
      writeFileSync(path, Buffer.concat([orig.subarray(0, pos), extra, orig.subarray(pos)]));
      f.reject(/metadata/);
    }
  }
  const exif = Buffer.from('ffe1000d4578696600004750530000', 'hex');
  writeFileSync(path, Buffer.concat([orig.subarray(0, 2), exif, orig.subarray(2)]));
  f.reject(/metadata/);
  for (const bad of [
    orig.subarray(0, -2),
    Buffer.concat([orig, orig]),
    Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
  ]) {
    writeFileSync(path, bad);
    f.reject(/JPEG/);
  }
  const frame = orig.indexOf(Buffer.from([0xff, 0xc0]));
  assert.ok(frame > 0);
  for (const [width, height] of [
    [899, 600],
    [2049, 1250],
    [900, 599],
    [1700, 1537],
    [900, 900],
    [1201, 600],
  ]) {
    const image = Buffer.from(orig);
    image.writeUInt16BE(height, frame + 5);
    image.writeUInt16BE(width, frame + 7);
    writeFileSync(path, image);
    f.reject(/dimensions/);
  }
});

test('rejects a corrupt base, stray private files, missing assets and changed hashes', (t) => {
  const f = fixture(t);
  cli(f.prepare);
  const extra = join(f.output, 'review.json');
  copyFileSync(f.review, extra);
  cli(['check', f.output], /Unexpected file/);
  rmSync(extra);
  const image = join(f.output, first.day + '.jpg');
  rmSync(image);
  cli(['check', f.output], /ENOENT/);
  copyFileSync(join(f.output, first.night + '.jpg'), image);
  cli(['check', f.output], /hash mismatch/);
  const dest = join(f.root, 'next');
  cli(['prepare', f.spec, dest, '--base', f.output], /hash mismatch/);
  assert.equal(existsSync(dest), false);
});
