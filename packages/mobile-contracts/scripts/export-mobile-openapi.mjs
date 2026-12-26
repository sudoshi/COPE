import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');
const sourcePath = resolve(root, 'docs/api/openapi.json');
const outputPath = resolve(import.meta.dirname, '../openapi-mobile.json');

const mobilePaths = [
  '/health',
  '/api/v1/auth/login',
  '/api/v1/auth/register',
  '/api/v1/auth/mfa/verify',
  '/api/v1/auth/refresh',
  '/api/v1/patients/me',
  '/api/v1/patients/me/access-log',
  '/api/v1/patients/me/export',
  '/api/v1/patients/me/delete-request',
  '/api/v1/patients/me/intake',
  '/api/v1/patients/me/symptoms',
  '/api/v1/patients/me/symptoms/{symptomId}',
  '/api/v1/patients/me/triggers',
  '/api/v1/patients/me/triggers/{triggerId}',
  '/api/v1/patients/me/strategies',
  '/api/v1/patients/me/strategies/{strategyId}',
  '/api/v1/catalogues/triggers',
  '/api/v1/catalogues/symptoms',
  '/api/v1/catalogues/strategies',
  '/api/v1/daily-entries/today',
  '/api/v1/daily-entries/date/{date}',
  '/api/v1/daily-entries/',
  '/api/v1/daily-entries/{id}/submit',
  '/api/v1/journal/',
  '/api/v1/journal/{id}',
  '/api/v1/journal/{id}/share',
  '/api/v1/pre-visit/current',
  '/api/v1/pre-visit/current/agenda',
  '/api/v1/metrics/stickiness/event',
  '/api/v1/health-data/sync',
  '/api/v1/health-data/me',
  '/api/v1/medications/today',
  '/api/v1/medications/',
  '/api/v1/medications/{id}/logs',
  '/api/v1/assessments/pending',
  '/api/v1/assessments/',
  '/api/v1/assessments/{scale}/responses',
  '/api/v1/sync/pull',
  '/api/v1/sync/push',
  '/api/v1/safety/resources',
  '/api/v1/safety/my-plan',
  '/api/v1/safety/my-plan/sign',
  '/api/v1/notifications/prefs',
  '/api/v1/notifications/push-token',
  '/api/v1/consent/',
  '/api/v1/consent/{type}',
];

const spec = JSON.parse(await readFile(sourcePath, 'utf8'));
const paths = {};

for (const path of mobilePaths) {
  if (spec.paths?.[path]) {
    paths[path] = spec.paths[path];
  }
}

const mobileSpec = {
  ...spec,
  info: {
    ...spec.info,
    title: `${spec.info?.title ?? 'COPE API'} - Mobile Contract`,
  },
  paths,
};

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(mobileSpec, null, 2)}\n`);
console.log(`Mobile OpenAPI document written to ${outputPath}`);
