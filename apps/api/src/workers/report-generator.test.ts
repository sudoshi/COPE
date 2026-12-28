import { describe, expect, it, vi } from 'vitest';

vi.mock('@cope/db', () => ({ sql: vi.fn() }));
vi.mock('./rules-engine.js', () => ({ connection: {} }));
vi.mock('./queue-factory.js', () => ({ createQueue: () => ({ add: vi.fn() }) }));
vi.mock('../services/storage.js', () => ({ createSignedUrl: vi.fn(), saveObject: vi.fn() }));

const { esc, renderHtml } = await import('./report-generator.js');

const job = {
  reportId: '00000000-0000-4000-8000-000000000001',
  patientId: 'p1', clinicianId: 'c1', orgId: 'o1',
  reportType: 'weekly_summary' as const,
  periodStart: '2026-11-28', periodEnd: '2026-12-28', title: 'Individual Patient Report',
};

const data = {
  patient: {
    id: 'p1', first_name: 'Marcus', last_name: 'Bell', mrn: 'REF-0004',
    date_of_birth: '1985-11-09', gender: 'male',
    diagnosis: 'F32.2 — Major depressive disorder', risk_level: 'high', status: 'crisis',
  },
  clinician: {
    first_name: 'Sarah', last_name: 'Kim', email: 's@example.org',
    push_token: null, alert_push_enabled: true, alert_email_enabled: true,
  },
  entries: [
    { entry_date: '2026-11-28', mood: 2, coping: 1, sleep_hours: 4, sleep_minutes: 0,
      exercise_minutes: null, submitted_at: '2026-11-28T12:00:00Z', notes: '<img src=x onerror=alert(1)>' },
    { entry_date: '2026-11-29', mood: 5, coping: 3, sleep_hours: 3, sleep_minutes: 15,
      exercise_minutes: 60, submitted_at: '2026-11-29T12:00:00Z', notes: null },
  ],
  alerts: [{ created_at: '2026-12-25T12:05:00Z', severity: 'critical', title: 'SI <b>reported</b>',
    rule_key: 'si_daily', status: 'acknowledged' }],
  meds: [{ name: 'Escitalopram', dosage: '20 mg', frequency: 'once_daily_morning', total_doses: 28, taken_doses: 26 }],
  notes: [{ created_at: '2026-12-20T10:00:00Z', note_type: 'progress_note', body: 'Safe <script>x</script>',
    clinician_first: 'Sarah', clinician_last: 'Kim' }],
  journals: [{ entry_date: '2026-12-01', word_count: 140, mood_at_writing: 3 }],
};

describe('esc', () => {
  it('escapes markup characters and tolerates null', () => {
    expect(esc('<a href="x">\'&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&lt;/a&gt;');
    expect(esc(null)).toBe('');
  });
});

describe('renderHtml (individual patient report)', () => {
  const html = renderHtml(job, data as never);

  it('renders the sections from the real schema fields', () => {
    expect(html).toContain('Marcus Bell');
    expect(html).toContain('REF-0004');
    expect(html).toContain('F32.2 — Major depressive disorder');
    expect(html).toContain('Escitalopram');
    expect(html).toContain('20 mg');
    expect(html).toContain('93%'); // 26 of 28 doses
    expect(html).toContain('acknowledged');
    expect(html).toContain('>140<'); // journal word count
  });

  it('keeps calendar dates on their own day whatever the server time zone', () => {
    expect(html).toContain('Nov 28, 2026');
    expect(html).toContain('Dec 28, 2026');
    expect(html).toContain('Nov 9, 1985');
  });

  it('never emits text typed by people as markup', () => {
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>x</script>');
    expect(html).not.toContain('<b>reported</b>');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
  });
});
