import { expect, test } from '@playwright/test';

// Fictional identities from docs/clinical/demo-cases. The test is offline.
// Local review can supply the ten reference_case rows via COPE_THEME_FIXTURES.
const examples = [
  ['Maya', 'Okonkwo-Reyes', 'low'], ['Daniel', 'Whitaker', 'moderate'],
  ['Priya', 'Raman', 'high'], ['Marcus', 'Bell', 'high'], ['Elena', 'Vasquez', 'low'],
  ['Robert', 'Hanley', 'high'], ['Aisha', 'Rahman', 'moderate'], ['Tyler', 'Nguyen', 'moderate'],
  ['Jordan', 'Ellis', 'moderate'], ['Grace', 'Lindqvist', 'low'],
];
const reference = JSON.parse(process.env.COPE_THEME_FIXTURES ?? '[]') as { mrn: string }[];
const now = new Date().toISOString();
const patients = examples.map(([first_name, last_name, risk_level], index) => {
  const mrn = 'REF-' + String(index + 1).padStart(4, '0');
  return {
    patient_id: mrn, id: mrn, mrn, first_name, last_name, risk_level, created_at: now,
    date_of_birth: '1992-04-12', tracking_streak: 3, status: index === 3 ? 'crisis' : 'active',
    todays_submitted_at: null, todays_sleep_minutes: null, todays_mood: null,
    unacknowledged_alert_count: 0, highest_alert_severity: null,
    ...reference.find(row => row.mrn === mrn),
  };
});
const threads = patients.slice(0, 3).map((patient, i) => ({
  id: 'thread-' + i, patient_id: patient.mrn, patient_first_name: patient.first_name,
  patient_last_name: patient.last_name, status: 'active', response_expectation_hours: 48,
  subject: ['Preparing for our visit', 'Sleep diary', 'Next appointment'][i],
  message_count: 2, unread_count: i === 2 ? 1 : 0, last_message_at: now,
}));
const snapshot = { active_patients: 9, total_patients: 10, crisis_patients: 1,
  critical_alerts_count: 1, warning_alerts_count: 2, avg_mood_x10: 64, checkin_rate_pct: 70, is_live: true };
const alerts = { total: 1, items: [{ id: 'test', patient_id: 'REF-0004', patient_name: 'Marcus Bell',
  severity: 'critical', status: 'new', title: 'Safety review requested', rule_key: 'EXAMPLE', created_at: now }] };

function response(path: string) {
  if (path.endsWith('/me')) return { first_name: 'Alex', last_name: 'Kim', clinician_role: 'psychiatrist' };
  if (path.endsWith('/caseload')) return patients;
  if (path.endsWith('/snapshot')) return snapshot;
  if (path.endsWith('/snapshot-history')) return Array.from({ length: 14 }, (_, i) => ({
    ...snapshot, snapshot_date: '2026-12-' + (10 + i), avg_mood_x10: 50 + i + (i % 3) * 2,
  }));
  if (path.endsWith('/population-breakdown')) return {
    moodDistribution: { high: 2, good: 3, moderate: 1, low: 1 },
    adherenceRate: { taken: 42, total: 50, pct: 84 }, assessmentCompletion: { completed: 6, total: 10, pct: 60 },
  };
  if (path.endsWith('/messages')) return { items: threads, total: 3 };
  if (threads.some(t => path.endsWith(t.id))) {
    const thread = threads.find(t => path.endsWith(t.id))!;
    return { thread, can_acknowledge: true, read_receipts: [], messages: [
      { id: 'a', thread_id: thread.id, sender_type: 'patient', body: 'Could we go over my sleep diary together at our next visit?', created_at: now },
      { id: 'b', thread_id: thread.id, sender_type: 'clinician', body: 'Yes, I added it to our agenda.', created_at: now },
    ] };
  }
  if (path.endsWith('/reports')) return { total: 1, items: [{
    id: 'sample', report_type: 'weekly_summary', title: 'Weekly summary', patient_id: 'REF-0001',
    patient_first_name: 'Maya', patient_last_name: 'Okonkwo-Reyes', status: 'failed',
    date_range_start: '2026-12-10', date_range_end: '2026-12-17', created_at: now,
  }] };
  if (path.endsWith('/alerts')) return alerts;
  if (path.endsWith('/cohorts/count')) return { count: 10 };
  if (path.endsWith('/research/') || path.endsWith('/prompt-templates') || /\/(journal|notes)$/.test(path)) return { items: [], total: 0 };
  if (path.includes('/patients/REF-') && /REF-\d+$/.test(path)) return patients.find(patient => path.endsWith(patient.mrn));
  return [];
}

test.use({ storageState: { cookies: [], origins: [] }, contextOptions: { reducedMotion: 'reduce' } });

for (const mode of ['light', 'dark'] as const) {
  test('clinical page themes · ' + mode, async ({ page }, testInfo) => {
    test.setTimeout(90000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(theme => {
      localStorage.setItem('cope_theme', theme);
      Object.assign(sessionStorage, {
        cope_role: location.pathname === '/cohort' ? 'admin' : 'clinician',
        cope_access_token: 'fixture', cope_clinician_id: 'example', cope_org_id: 'fixture',
        cope_token_expires_at: String(Date.now() / 1000 + 900),
      });
    }, mode);
    await page.routeWebSocket(/\/ws\?/, () => {});
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.includes('/metrics/')) return route.fulfill({ status: 503, json: {} });
      return route.fulfill({ json: { success: true, data: response(path) } });
    });
    for (const [route, selector] of [
      ['messages', '.sent-message'], ['reports', '.failed-report'], ['trends', '.clinical-trends .recharts-surface'],
      ['cohort', '.cohort-layout'], ['dashboard', '.metric-card'], ['patients', '.patient-table tbody tr'],
      ['alerts', '[data-testid="alert-card-test"]'], ['patients/REF-0001', '.patient-detail-header .detail-name'],
    ] as const) {
      await page.setViewportSize({ width: 1440, height: 960 });
      await page.goto('/' + route);
      await expect(page.locator('html')).toHaveAttribute('data-theme', mode);
      await expect(page.locator(selector).first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      if (route === 'messages') {
        await page.getByRole('button', { name: /Daniel Whitaker/ }).click();
        await expect(page.locator('.conversation')).toContainText('Daniel Whitaker');
      }
      if (route === 'reports') {
        await page.getByText('Individual Patient', { exact: true }).first().click();
        await expect(page.locator('.report-fields option')).toHaveCount(11);
      }
      if (route === 'cohort') await page.getByText('+ Add First Rule').click();
      if (route === 'patients') await expect(page.locator(selector)).toHaveCount(10);
      for (const width of [1440, 1024]) {
        await page.setViewportSize({ width, height: 960 });
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const overflow = await page.locator('.content').evaluate(el => el.scrollWidth - el.clientWidth);
        expect.soft(overflow, route + ' horizontal overflow at ' + width).toBeLessThanOrEqual(1);
        if (process.env.COPE_THEME_CAPTURE) {
          // Recharts interpolates SVG paths in JS even when CSS motion is reduced.
          if (route === 'trends') await page.waitForTimeout(1800);
          await page.screenshot({ path: testInfo.outputPath(route.replace('/', '-') + '-' + width + '.png'), animations: 'disabled' });
        }
      }
    }
    expect(errors).toEqual([]);
  });
}
