// Offline only. See docs/strategy/LANDSCAPE-PUBLISHING.md for the editorial checklist.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const current = fileURLToPath(new URL('../apps/api/public/landscapes', import.meta.url));
const maxJSON = 32 * 1024;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const json = (value) => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const usage =
  'node scripts/prepare-landscapes.mjs check [DIR] | prepare SPEC NEW_DIR [--base DIR] | review NEW_DIR';

function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

function folder(path) {
  requireValid(lstatSync(resolve(path)).isDirectory(), 'Expected a local directory, not a symlink');
  return realpathSync(path);
}

function read(path, limit) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const file = fstatSync(fd);
    requireValid(
      file.isFile() && file.size > 0 && file.size <= limit,
      `Expected a regular file of 1–${limit} bytes`,
    );
    const data = Buffer.alloc(file.size + 1);
    requireValid(readSync(fd, data) === file.size, 'File changed during read');
    return data.subarray(0, file.size);
  } finally {
    closeSync(fd);
  }
}

function parse(bytes) {
  let source, value;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    value = JSON.parse(source);
  } catch {
    throw new Error('Expected valid UTF-8 JSON');
  }
  // JSON.parse silently keeps the last repeated key. Count field tokens in
  // valid JSON before and after parsing so a duplicate cannot hide a decision.
  const keyCount = (text) =>
    (text.match(/"(?:[^"\\]|\\.)*"\s*:?/g) ?? []).filter((token) => token.endsWith(':')).length;
  requireValid(keyCount(source) === keyCount(JSON.stringify(value)), 'Duplicate JSON field');
  return value;
}

function fields(obj, names) {
  requireValid(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Object.keys(obj).length === names.length &&
      names.every((name) => Object.hasOwn(obj, name)),
    `Expected exactly these fields — ${names.join(', ')}`,
  );
}

function label(value, limit, name) {
  requireValid(
    typeof value === 'string' &&
      value.trim() &&
      [...value].length <= limit &&
      !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value),
    `Invalid ${name} (1–${limit} characters without controls)`,
  );
}

// Current exports contain only sRGB + pixel dimensions and a Photoshop container
// with empty IPTC and its empty digest. No general EXIF, XMP, comments or thumbnails.
const safeExif =
  '4578696600004d4d002a00000008000187690004000000010000001a000000000003a00100030000000100010000a002000400000001000004b0a0030004000000010000032000000000';
const emptyIPTC =
  '50686f746f73686f7020332e30003842494d04040000000000003842494d0425000000000010d41d8cd98f00b204e9800998ecf8427e';

// Inspect the whole JPEG including markers between progressive scans.
function inspectJPEG(bytes) {
  const invalid = 'Invalid or incomplete JPEG';
  requireValid(bytes.length >= 4 && bytes.readUInt16BE(0) === 0xffd8, invalid);
  let pos = 2,
    frame = false,
    scan = false,
    quant = false,
    huffman = false;
  const seen = new Set();
  while (pos < bytes.length) {
    requireValid(bytes[pos++] === 0xff, invalid);
    while (bytes[pos] === 0xff) pos++;
    const tag = bytes[pos++];
    if (tag === 0xd9) {
      requireValid(scan && pos === bytes.length, invalid);
      return;
    }
    requireValid(pos + 2 <= bytes.length, invalid);
    const size = bytes.readUInt16BE(pos);
    requireValid(size > 2 && pos + size <= bytes.length, invalid);
    const part = bytes.subarray(pos + 2, pos + size);
    pos += size;
    if (tag >= 0xe0) {
      const jfif =
        tag === 0xe0 &&
        part.length === 14 &&
        part.subarray(0, 5).equals(Buffer.from('JFIF\0')) &&
        part[5] === 1 &&
        part[6] <= 2 &&
        part[7] <= 2 &&
        part.readUInt16BE(12) === 0;
      requireValid(
        !scan &&
          !seen.has(tag) &&
          (jfif ||
            (tag === 0xe1 && part.toString('hex') === safeExif) ||
            (tag === 0xed && part.toString('hex') === emptyIPTC)),
        'Unexpected JPEG metadata. Export without metadata.',
      );
      seen.add(tag);
    } else if (tag === 0xc0 || tag === 0xc2) {
      requireValid(
        !frame && part[0] === 8 && [1, 3].includes(part[5]) && size === 8 + 3 * part[5],
        invalid,
      );
      const width = part.readUInt16BE(3),
        height = part.readUInt16BE(1);
      requireValid(
        width >= 900 &&
          width <= 2048 &&
          height >= 600 &&
          height <= 1536 &&
          width > height &&
          width <= 2 * height,
        'Invalid landscape dimensions',
      );
      frame = true;
    } else if (tag === 0xdb) {
      requireValid(size >= 67, invalid);
      quant = true;
    } else if (tag === 0xc4) {
      requireValid(size >= 20, invalid);
      huffman = true;
    } else if (tag === 0xda) {
      requireValid(
        frame && quant && huffman && part[0] >= 1 && part[0] <= 3 && size === 6 + 2 * part[0],
        invalid,
      );
      scan = true;
      const start = pos;
      while (pos < bytes.length) {
        if (bytes[pos] !== 0xff) pos++;
        else if (bytes[pos + 1] === 0 || (bytes[pos + 1] >= 0xd0 && bytes[pos + 1] <= 0xd7))
          pos += 2;
        else break;
      }
      requireValid(pos > start, invalid);
    } else {
      requireValid(tag === 0xdd && size === 4, invalid);
    }
  }
  throw new Error(invalid);
}

// On the iOS team's Macs, force a full decode with Apple's built-in image tool.
// Only validated bytes enter its private scratch folder. Never re-encode public art.
function verifyDecode(bytes) {
  if (process.platform !== 'darwin') return;
  const dir = mkdtempSync(join(tmpdir(), 'cope-decode-'));
  try {
    const source = join(dir, 'source.jpg'),
      output = join(dir, 'proof.png');
    writeFileSync(source, bytes, { flag: 'wx' });
    const result = spawnSync('/usr/bin/sips', ['-s', 'format', 'png', source, '--out', output], {
      timeout: 10000,
    });
    requireValid(
      result.status === 0 && !result.stderr.length && lstatSync(output).size > 0,
      'JPEG decode failed',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The same contract drives an existing index and the full ordered candidate list.
function catalogue(path, preparing = false, base) {
  const root = folder(dirname(resolve(path)));
  const bytes = read(path, maxJSON);
  const spec = parse(bytes);
  fields(spec, ['version', 'scenes']);
  requireValid(
    spec.version === 1 && Array.isArray(spec.scenes) && spec.scenes.length <= 12,
    'Expected v1 with 0–12 scenes',
  );
  const files = new Map(),
    ids = new Set();
  const limits = { title: 50, description: 220, credit: 140, license: 140 };
  const scenes = spec.scenes.map((item, index) => {
    const reuse = preparing && item && Object.hasOwn(item, 'reuse');
    if (reuse) {
      fields(item, ['reuse']);
      item = base?.scenes.find(({ id }) => id === item.reuse);
      requireValid(item, 'Unknown reuse ID or missing --base');
    }
    fields(item, ['id', ...Object.keys(limits), 'day', 'night']);
    requireValid(
      typeof item.id === 'string' && /^[a-z][a-z0-9-]{0,30}$/.test(item.id) && !ids.has(item.id),
      `Invalid or duplicate ID at scene ${index + 1}`,
    );
    ids.add(item.id);
    for (const [key, max] of Object.entries(limits)) label(item[key], max, item.id + ' ' + key);
    const result = { ...item };
    for (const variant of ['day', 'night']) {
      const value = item[variant],
        local = preparing && !reuse;
      const pattern = local ? /^[a-z0-9][a-z0-9_ -]{0,120}\.jpe?g$/i : /^[a-f0-9]{64}$/;
      requireValid(
        typeof value === 'string' && pattern.test(value),
        `Invalid ${item.id} ${variant} ${local ? 'filename' : 'hash'}`,
      );
      try {
        const data = reuse
          ? base.files.get(value)
          : read(join(root, local ? value : value + '.jpg'), 1024 * 1024);
        const hash = digest(data);
        requireValid(local || hash === value, 'JPEG hash mismatch');
        if (!files.has(hash) && !base?.files.has(hash)) {
          inspectJPEG(data);
          verifyDecode(data);
        }
        files.set(hash, data);
        result[variant] = hash;
      } catch (error) {
        error.scene = item.id + ' ' + variant;
        throw error;
      }
    }
    requireValid(
      !preparing || reuse || result.day !== result.night,
      `Provide distinct day and night images for ${item.id}`,
    );
    return result;
  });
  if (!preparing) {
    const allowed = new Set(['index.json', ...Array.from(files.keys(), (hash) => hash + '.jpg')]);
    requireValid(
      readdirSync(root).every((name) => allowed.has(name)),
      'Unexpected file in public catalogue',
    );
  }
  const index = preparing ? json({ version: 1, scenes }) : bytes;
  requireValid(index.length <= maxJSON, 'Generated index exceeds 32 KiB');
  return { scenes, files, index, root };
}

function check(dir) {
  return catalogue(join(folder(dir), 'index.json'));
}

function prepare(spec, dest, baseDir) {
  const base = baseDir && check(baseDir);
  const { scenes, files, index } = catalogue(spec, true, base);
  const path = resolve(dest);
  const root = join(folder(dirname(path)), basename(path));
  for (const source of [folder(dirname(current)), base?.root].filter(Boolean)) {
    requireValid(
      root !== source && !root.startsWith(source + sep),
      'Output must be outside the API public folder and base',
    );
  }
  const record = {
    version: 1,
    catalogueSha256: digest(index),
    reviewer: '',
    reviewedOn: '',
    reviewBy: '',
    decision: 'pending',
    scenes: scenes.map(({ id }) => ({
      id,
      anatomy: 'pending',
      rightsReference: '',
      licenseChecked: false,
    })),
  };
  // Exclusive creation is intentional. Never reuse, clean or modify a prior release.
  mkdirSync(root, { mode: 0o700 });
  const output = join(root, 'landscapes');
  mkdirSync(output);
  writeFileSync(join(root, 'review.json'), json(record), { mode: 0o600, flag: 'wx' });
  for (const [hash, data] of files)
    writeFileSync(join(output, hash + '.jpg'), data, { flag: 'wx' });
  writeFileSync(join(output, 'index.json'), index, { flag: 'wx' });
  console.log(
    `Prepared ${scenes.length} scenes. Human review is pending. Keep review.json private.`,
  );
}

function date(value) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

function review(path) {
  const root = folder(path);
  const { scenes, index } = check(join(root, 'landscapes'));
  const record = parse(read(join(root, 'review.json'), maxJSON));
  fields(record, [
    'version',
    'catalogueSha256',
    'reviewer',
    'reviewedOn',
    'reviewBy',
    'decision',
    'scenes',
  ]);
  requireValid(
    record.version === 1 && record.catalogueSha256 === digest(index),
    'Review does not match the catalogue',
  );
  requireValid(record.decision === 'approved', 'Human review pending or not approved');
  label(record.reviewer, 140, 'reviewer');
  const today = new Date().toISOString().slice(0, 10);
  requireValid(
    date(record.reviewedOn) &&
      date(record.reviewBy) &&
      record.reviewedOn <= today &&
      today < record.reviewBy,
    'Invalid or expired review dates',
  );
  requireValid(
    Array.isArray(record.scenes) && record.scenes.length === scenes.length,
    'Review every scene',
  );
  record.scenes.forEach((row, i) => {
    fields(row, ['id', 'anatomy', 'rightsReference', 'licenseChecked']);
    requireValid(
      row.id === scenes[i].id &&
        ['not-present', 'checked'].includes(row.anatomy) &&
        row.licenseChecked === true,
      `Review anatomy and license for ${scenes[i].id}`,
    );
    label(row.rightsReference, 280, 'rights reference');
  });
  console.log(
    `Review record complete for ${scenes.length} scenes. Revisit before ${record.reviewBy} UTC.`,
  );
}

try {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'check' && args.length <= 1) {
    const result = check(args[0] ?? current);
    console.log(`Checked ${result.scenes.length} scenes and ${result.files.size} JPEGs.`);
  } else if (
    command === 'prepare' &&
    (args.length === 2 || (args.length === 4 && args[2] === '--base' && args[3]))
  ) {
    prepare(args[0], args[1], args[3]);
  } else if (command === 'review' && args.length === 1) {
    review(args[0]);
  } else throw new Error(usage);
} catch (error) {
  const hint = {
    EEXIST: 'Use a fresh candidate folder.',
    ENOENT: 'Check the input paths, JPEG filenames and output parent directory.',
    ELOOP: 'Use regular files instead of symlinks.',
    EMLINK: 'Use regular files instead of symlinks.',
  }[error.code];
  const context = error.scene ? error.scene + ' — ' : '';
  console.error(context + (hint ? error.code + ' — ' + hint : (error.code ?? error.message)));
  process.exitCode = 1;
}
