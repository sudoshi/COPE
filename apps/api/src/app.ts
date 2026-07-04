// =============================================================================
// COPE API — Fastify application factory
// Separated from server.ts to enable testing without starting a server.
// =============================================================================

import Fastify from 'fastify';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import { config } from './config.js';
import { resolveRequestId, correlationStorage } from './plugins/request-id.js';
import authPlugin from './plugins/auth.js';
import auditPlugin from './plugins/audit.js';
import errorHandlerPlugin from './plugins/error-handler.js';
import websocketPlugin from './plugins/websocket.js';
import notificationsPlugin from './plugins/notifications.js';
import { registerRoutes } from './routes/index.js';

export async function buildApp() {
  const fastify = Fastify({
    // Correlation IDs — honour a well-formed incoming x-request-id, else UUID
    genReqId: (req) => resolveRequestId(req.headers['x-request-id']),
    logger: {
      level: config.isDev ? 'debug' : 'info',
      // Pino pretty-print in development
      ...(config.isDev
        ? {
            transport: {
              target: 'pino-pretty',
              options: { colorize: true, translateTime: 'SYS:HH:MM:ss' },
            },
          }
        : {
            // Production: redact PHI fields from structured logs
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'req.body.password',
                'req.body.access_token',
                'req.body.refresh_token',
                'req.body.email',
              ],
              censor: '[Redacted]',
            },
          }),
    },
    // Trust X-Forwarded-For in production (behind load balancer)
    trustProxy: config.isProd,
  });

  // ------------------------------------------------------------------
  // Correlation IDs — expose the request id to background job enqueues
  // (queue-factory stamps it onto job data) and echo it to the client.
  // ------------------------------------------------------------------
  fastify.addHook('onRequest', (request, _reply, done) => {
    correlationStorage.enterWith(request.id);
    done();
  });
  fastify.addHook('onSend', (request, reply, _payload, done) => {
    reply.header('x-request-id', request.id);
    done();
  });

  // ------------------------------------------------------------------
  // Security headers
  // ------------------------------------------------------------------
  await fastify.register(fastifyHelmet, {
    // Enable HSTS in production (1 year, include subdomains)
    hsts: config.isProd
      ? { maxAge: 31536000, includeSubDomains: true, preload: true }
      : false,
    // Prevent MIME type sniffing
    noSniff: true,
    // Deny all framing (clickjacking protection)
    frameguard: { action: 'deny' },
    // Disable X-Powered-By
    hidePoweredBy: true,
    contentSecurityPolicy: false, // CSP applied at nginx / CDN level
    // Referrer policy — no PHI in referer headers
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });

  await fastify.register(fastifyCors, {
    origin: config.corsOrigin,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  });

  // ------------------------------------------------------------------
  // Global rate limiting
  // ------------------------------------------------------------------
  await fastify.register(fastifyRateLimit, {
    global: true,
    max: 200,
    timeWindow: '1 minute',
    // Skip rate-limiting for WebSocket upgrade requests — the WS client may
    // retry rapidly on reconnect and the upgrade itself is auth-gated anyway.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    allowList: (request: any) =>
      (request.headers as Record<string, string>)['upgrade'] === 'websocket',
    errorResponseBuilder: (_request, context) => ({
      success: false,
      error: {
        code: 'RATE_LIMITED',
        message: `Too many requests. Retry after ${String(context.after)}.`,
      },
    }),
  });

  // ------------------------------------------------------------------
  // OpenAPI
  // ------------------------------------------------------------------
  await fastify.register(fastifySwagger, {
    mode: 'dynamic',
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'COPE API',
        description: 'Clinical Outcomes Platform for Empowerment API',
        version: '0.96.1',
      },
      servers: [
        {
          url: config.apiPublicUrl || `http://localhost:${config.port}`,
          description: config.isProd ? 'Production API' : 'Local or configured API',
        },
      ],
      tags: [
        { name: 'auth', description: 'Authentication, MFA, registration, and refresh' },
        { name: 'patients', description: 'Patient profile and intake workflows' },
        { name: 'daily-entries', description: 'Daily check-ins and clinical self-report data' },
        { name: 'journal', description: 'Patient journal entries' },
        { name: 'medications', description: 'Medication schedule and adherence' },
        { name: 'assessments', description: 'Validated clinical assessments' },
        { name: 'sync', description: 'Offline-first mobile synchronization' },
        { name: 'consent', description: 'Patient consent records' },
        { name: 'notifications', description: 'Push token and notification preferences' },
        { name: 'safety', description: 'Crisis resources and safety plans' },
      ],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
        },
      },
    },
  });

  if (!config.isProd) {
    await fastify.register(fastifySwaggerUi, {
      routePrefix: '/documentation',
      uiConfig: {
        docExpansion: 'list',
        deepLinking: true,
      },
    });
  }

  // ------------------------------------------------------------------
  // Plugins
  // ------------------------------------------------------------------
  await fastify.register(errorHandlerPlugin);
  await fastify.register(authPlugin);
  await fastify.register(auditPlugin);
  if (process.env['OPENAPI_EXPORT'] !== 'true') {
    await fastify.register(websocketPlugin);
  }
  await fastify.register(notificationsPlugin);

  // ------------------------------------------------------------------
  // Routes
  // ------------------------------------------------------------------
  await registerRoutes(fastify);

  return fastify;
}
