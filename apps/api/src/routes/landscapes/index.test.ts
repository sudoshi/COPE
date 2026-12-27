import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import swagger from '@fastify/swagger';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import landscapeRoutes from './index.js';

// Tiny 1×1 grayscale JPEGs. Vary the quantization table to give each asset a distinct digest.
function jpeg(quantizer: number) {
  const code = Buffer.concat([Buffer.from([1]), Buffer.alloc(16)]);
  return Buffer.concat([
    Buffer.from('ffd8ffdb004300', 'hex'),
    Buffer.alloc(64, quantizer),
    Buffer.from('ffc0000b080001000101011100ffc4002600', 'hex'),
    code,
    Buffer.from([0x10]),
    code,
    Buffer.from('ffda0008010100003f003fffd9', 'hex'),
  ]);
}

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const day = jpeg(1);
const night = jpeg(2);
const scene = {
  id: 'coast-1',
  title: 'Tidal pools',
  description: 'Reflections in the water.',
  credit: 'Fixture',
  license: 'Test',
  day: hash(day),
  night: hash(night),
};
const index = { version: 1, scenes: [scene] };
const prefix = '/api/v1/landscapes';
const indexURL = prefix + '/index.json';
const imageURL = (digest: string) => prefix + '/' + digest + '.jpg';

describe('public landscape feed', () => {
  let app: FastifyInstance;
  let directory: string;
  let indexFile: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'cope-landscapes-'));
    indexFile = join(directory, 'index.json');
    await writeFile(indexFile, JSON.stringify(index));
    await writeFile(join(directory, scene.day + '.jpg'), day);
    await writeFile(join(directory, scene.night + '.jpg'), night);
    app = Fastify({ logger: false });
    await app.register(landscapeRoutes, { prefix, directory });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });

  it('serves raw JSON and both verified JPEGs with separate revalidation policies', async () => {
    const feed = await app.inject(indexURL);
    expect(feed.statusCode).toBe(200);
    expect(feed.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(feed.headers['cache-control']).toContain('no-cache');
    expect(feed.json()).toEqual(index);
    expect(feed.headers.etag).toBe('"' + hash(feed.rawPayload) + '"');

    for (const bytes of [day, night]) {
      const url = imageURL(hash(bytes));
      const response = await app.inject(url);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('image/jpeg');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['cache-control']).toContain('immutable');
      expect(response.headers['cache-control']).toContain('no-transform');
      expect(response.rawPayload.equals(bytes)).toBe(true);
      expect(response.headers.etag).toBe('"' + hash(bytes) + '"');
      const cached = await app.inject({
        url,
        headers: { 'if-none-match': '"other", W/' + response.headers.etag },
      });
      expect(cached.statusCode).toBe(304);
      expect(cached.body).toBe('');
    }
  });

  it('reloads the allowlist without restart and withdraws unlisted images before conditional GET', async () => {
    const original = await app.inject(indexURL);
    const conditional = {
      url: indexURL,
      headers: { 'if-none-match': String(original.headers.etag) },
    };
    expect((await app.inject(conditional)).statusCode).toBe(304);
    const withdrawn = { version: 1, scenes: [] };
    await writeFile(indexFile + '.new', JSON.stringify(withdrawn));
    await rename(indexFile + '.new', indexFile);
    const updated = await app.inject(conditional);
    expect(updated.statusCode).toBe(200);
    expect(updated.headers.etag).not.toBe(original.headers.etag);
    expect(updated.json()).toEqual(withdrawn);
    const old = await app.inject({ url: imageURL(scene.day), headers: { 'if-none-match': '*' } });
    expect(old.statusCode).toBe(404);
    expect(old.headers['cache-control']).toBe('no-store');
  });

  it('accepts the maximum scene count, field lengths and 32 KiB index', async () => {
    const scenes = Array.from({ length: 12 }, (_, i) => ({
      ...scene,
      id: ('scene-' + i).padEnd(31, 'a'),
      title: '🌲'.repeat(50),
      description: 'd'.repeat(220),
      credit: 'c'.repeat(140),
      license: 'l'.repeat(140),
    }));
    const json = JSON.stringify({ version: 1, scenes });
    await writeFile(indexFile, json + ' '.repeat(32 * 1024 - Buffer.byteLength(json)));
    expect((await app.inject(indexURL)).json()).toEqual({ version: 1, scenes });
  });

  it('fails closed for unreadable, malformed or out-of-contract metadata', async () => {
    const invalid = [
      '{',
      Buffer.from([0xff]),
      JSON.stringify(index).padEnd(32 * 1024 + 1),
      JSON.stringify({ ...index, version: 2 }),
      JSON.stringify({ ...index, extra: 'no' }),
      JSON.stringify({ version: 1, scenes: [scene, scene] }),
      JSON.stringify({
        version: 1,
        scenes: Array.from({ length: 13 }, (_, i) => ({ ...scene, id: 's' + i })),
      }),
      ...[
        { id: '../coast' },
        { id: 'A' },
        { id: 'a'.repeat(32) },
        { title: '' },
        { title: '     ' },
        { title: 'a\u202eb' },
        { title: 'a\ud800' },
        { description: 'a\nb' },
        { title: 't'.repeat(51) },
        { description: 'd'.repeat(221) },
        { credit: 'c'.repeat(141) },
        { license: 'l'.repeat(141) },
        { day: scene.day.toUpperCase() },
        { night: '../file' },
        { url: 'https://example.invalid/' },
      ].map((changes) => JSON.stringify({ version: 1, scenes: [{ ...scene, ...changes }] })),
    ];
    for (const value of invalid) {
      await writeFile(indexFile, value);
      const failed = await app.inject(indexURL);
      expect(failed.statusCode).toBe(503);
      expect(failed.headers['cache-control']).toBe('no-store');
      expect(failed.body).toBe('');
      expect((await app.inject(imageURL(scene.day))).statusCode).toBe(503);
    }
    await rm(indexFile);
    expect((await app.inject(indexURL)).statusCode).toBe(503);
  });

  it('accepts a 1 MiB JPEG and refuses one more byte', async () => {
    // Sixteen legal JPEG comment blocks before the quantization table.
    for (const size of [1024 * 1024, 1024 * 1024 + 1]) {
      const comments = Array.from({ length: 16 }, (_, i) => {
        const block = Buffer.alloc(i === 15 ? size - day.length - 15 * 65536 : 65536);
        block.writeUInt16BE(0xfffe, 0);
        block.writeUInt16BE(block.length - 2, 2);
        return block;
      });
      const bytes = Buffer.concat([day.subarray(0, 2), ...comments, day.subarray(2)]);
      const digest = hash(bytes);
      await writeFile(join(directory, digest + '.jpg'), bytes);
      await writeFile(
        indexFile,
        JSON.stringify({ version: 1, scenes: [{ ...scene, day: digest }] }),
      );
      const result = await app.inject(imageURL(digest));
      if (size === 1024 * 1024) {
        expect(result.statusCode).toBe(200);
        expect(result.rawPayload.equals(bytes)).toBe(true);
      } else {
        expect(result.statusCode).toBe(404);
        expect(result.body).toBe('');
      }
    }
  });

  it('never opens an unlisted file or accepts a write or a path in place of a digest', async () => {
    const extra = jpeg(3);
    await writeFile(join(directory, hash(extra) + '.jpg'), extra);
    for (const filename of [
      hash(extra) + '.jpg',
      scene.day.toUpperCase() + '.jpg',
      'index.txt',
      '..%2Findex.json',
      '%2Findex.json',
      scene.day + '.jpg%00',
    ]) {
      const response = await app.inject(prefix + '/' + filename);
      expect(response.statusCode).toBe(404);
      expect(response.headers.location).toBeUndefined();
    }
    expect((await app.inject({ method: 'POST', url: indexURL })).statusCode).toBe(404);
    expect((await app.inject({ method: 'PUT', url: imageURL(scene.day) })).statusCode).toBe(404);
  });

  it('rejects wrong hashes, missing files, directories, symlinks and non-JPEG assets', async () => {
    const path = join(directory, scene.day + '.jpg');
    await writeFile(path, night);
    expect((await app.inject(imageURL(scene.day))).statusCode).toBe(404);
    await rm(path);
    expect((await app.inject(imageURL(scene.day))).statusCode).toBe(404);
    await mkdir(path);
    expect((await app.inject(imageURL(scene.day))).statusCode).toBe(404);
    await rm(path, { recursive: true });
    await writeFile(join(directory, 'other'), day);
    await symlink(join(directory, 'other'), path);
    expect((await app.inject(imageURL(scene.day))).statusCode).toBe(404);
    for (const bad of [Buffer.from('not a JPEG'), day.subarray(0, -2)]) {
      const digest = hash(bad);
      await writeFile(
        indexFile,
        JSON.stringify({ version: 1, scenes: [{ ...scene, day: digest }] }),
      );
      await writeFile(join(directory, digest + '.jpg'), bad);
      expect((await app.inject(imageURL(digest))).statusCode).toBe(404);
    }
    await rename(indexFile, indexFile + '.saved');
    await symlink(indexFile + '.saved', indexFile);
    expect((await app.inject(indexURL)).statusCode).toBe(503);
  });

  it('omits both endpoints from the clinical OpenAPI document', async () => {
    const documented = Fastify({ logger: false });
    try {
      await documented.register(swagger, {
        openapi: { openapi: '3.1.0', info: { title: 'Test', version: '1' } },
      });
      documented.get('/visible', async () => 'ok');
      await documented.register(landscapeRoutes, { prefix, directory });
      await documented.ready();
      expect(Object.keys(documented.swagger().paths ?? {})).toEqual(['/visible']);
    } finally {
      await documented.close();
    }
  });
});
