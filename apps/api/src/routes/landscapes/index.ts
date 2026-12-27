import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

// Both src/routes/landscapes and dist/routes/landscapes resolve to the same public folder.
const artwork = fileURLToPath(new URL('../../../public/landscapes/', import.meta.url));
const digest = z.string().regex(/^[a-f0-9]{64}$/);
// Count Unicode scalars like the app and keep control or direction overrides out of labels.
const text = (limit: number) =>
  z
    .string()
    .refine(
      (value) =>
        value.trim().length > 0 &&
        [...value].length <= limit &&
        !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value),
    );
const scene = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/),
    title: text(50),
    description: text(220),
    credit: text(140),
    license: text(140),
    day: digest,
    night: digest,
  })
  .strict();
const manifest = z
  .object({
    version: z.literal(1),
    scenes: z
      .array(scene)
      .max(12)
      .refine((entries) => new Set(entries.map((item) => item.id)).size === entries.length),
  })
  .strict();

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

// Read the same descriptor we checked. An in-place file change cannot grow the allocation.
// Refuse symlinks and special files, including FIFOs that would otherwise block open().
async function readBounded(path: string, limit: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size < 1 || info.size > limit) return;
    const data = Buffer.alloc(info.size + 1);
    const { bytesRead } = await file.read(data);
    if (bytesRead === info.size) return data.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

async function readManifest(directory: string) {
  const bytes = await readBounded(join(directory, 'index.json'), 32 * 1024);
  if (!bytes) return;
  const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return manifest.parse(JSON.parse(json));
}

function unavailable(reply: FastifyReply, status: 404 | 503) {
  return reply.header('Cache-Control', 'no-store').code(status).send();
}

function sendAsset(
  request: FastifyRequest,
  reply: FastifyReply,
  bytes: Buffer,
  imageHash?: string,
) {
  const etag = '"' + (imageHash ?? sha256(bytes)) + '"';
  reply
    .header('X-Content-Type-Options', 'nosniff')
    .header('ETag', etag)
    .header(
      'Cache-Control',
      imageHash
        ? 'public, max-age=31536000, immutable, no-transform'
        : 'public, no-cache, no-transform',
    );
  const tags = request.headers['if-none-match']?.split(',').map((item) => item.trim());
  if (tags?.some((tag) => tag === '*' || tag === etag || tag === 'W/' + etag)) {
    return reply.code(304).send();
  }
  return reply.type(imageHash ? 'image/jpeg' : 'application/json; charset=utf-8').send(bytes);
}

// Public decoration, intentionally separate from patient data and the clinical OpenAPI contract.
const landscapeRoutes: FastifyPluginAsync<{ directory?: string }> = async (
  fastify,
  { directory = artwork },
) => {
  const options = { schema: { hide: true }, logLevel: 'silent' } as const;

  fastify.get('/index.json', options, async (request, reply) => {
    const index = await readManifest(directory).catch(() => undefined);
    if (!index) return unavailable(reply, 503);
    return sendAsset(request, reply, Buffer.from(JSON.stringify(index)));
  });

  fastify.get<{ Params: { filename: string } }>('/:filename', options, async (request, reply) => {
    const hash = /^([a-f0-9]{64})\.jpg$/.exec(request.params.filename)?.[1];
    if (!hash) return unavailable(reply, 404);

    // Re-read before each request so deleting a scene also withdraws its files at the origin.
    const index = await readManifest(directory).catch(() => undefined);
    if (!index) return unavailable(reply, 503);
    if (!index.scenes.some(({ day, night }) => day === hash || night === hash)) {
      return unavailable(reply, 404);
    }

    const bytes = await readBounded(join(directory, hash + '.jpg'), 1024 * 1024).catch(
      () => undefined,
    );
    if (
      !bytes ||
      bytes[0] !== 0xff ||
      bytes[1] !== 0xd8 ||
      bytes[2] !== 0xff ||
      bytes.at(-2) !== 0xff ||
      bytes.at(-1) !== 0xd9 ||
      sha256(bytes) !== hash
    ) {
      return unavailable(reply, 404);
    }
    return sendAsset(request, reply, bytes, hash);
  });
};

export default landscapeRoutes;
