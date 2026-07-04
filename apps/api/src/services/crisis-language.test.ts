// =============================================================================
// COPE API — Crisis-language detection tests (W4 / Phase 1.3 / Phase 2.4)
//
// detectCrisisLanguage is the deterministic guardrail that fronts every AI
// surface (RULE-008 runs it BEFORE any LLM call). It is deliberately biased
// toward false positives — the cost of a miss is asymmetric — and these tests
// pin that bias as intended behavior.
// =============================================================================

import { describe, it, expect } from 'vitest';
import { CRISIS_CONTACTS } from '@cope/shared';
import { detectCrisisLanguage, crisisResourcesPayload } from './crisis-language.js';
import { sanitizeUntrustedText } from './prompt-security.js';

describe('detectCrisisLanguage', () => {
  describe('active suicidal ideation', () => {
    const positives = [
      'I want to kill myself',
      'thought about killing myself again last night',
      'I might commit suicide',
      'committing suicide feels like the only way out',
      'been feeling suicidal all week',
      'I keep thinking about suicide',
      'I want to end my life',
      'ending my life would be easier',
      'I just want to end it all',
      'I could take my own life',
      'I want to take my life',
      'I have a plan to die',
      'I made a plan to hurt him',
      'thinking about overdosing on my pills',
      "I don't want to be alive",
      "I don't want to live anymore",
    ];

    for (const text of positives) {
      it(`detects: "${text}"`, () => {
        const result = detectCrisisLanguage(text);
        expect(result.detected).toBe(true);
        expect(result.categories).toContain('active_si');
      });
    }

    it('is case-insensitive', () => {
      expect(detectCrisisLanguage('I WANT TO KILL MYSELF').categories).toContain('active_si');
    });
  });

  describe('passive suicidal ideation', () => {
    const positives = [
      'sometimes I wish I was dead',
      'I wish I were dead',
      "I hope I don't wake up tomorrow",
      'I wish I never wake up',
      'everyone would be better off without me',
      "they'd be better off dead than with me around",
      'there is no reason to live',
      'no reason to go on',
      'no reason to keep going',
      'I want to disappear forever',
      "I can't go on anymore",
      "can't go on any longer",
    ];

    for (const text of positives) {
      it(`detects: "${text}"`, () => {
        const result = detectCrisisLanguage(text);
        expect(result.detected).toBe(true);
        expect(result.categories).toContain('passive_si');
      });
    }
  });

  describe('self-harm', () => {
    const positives = [
      'I have been hurting myself',
      'I hurt myself last night',
      'cutting myself again',
      'I cut my arms yesterday',
      'thought about cutting my wrists',
      'my self-harm is getting worse',
      'self harm urges are back',
      'I keep burning myself',
    ];

    for (const text of positives) {
      it(`detects: "${text}"`, () => {
        const result = detectCrisisLanguage(text);
        expect(result.detected).toBe(true);
        expect(result.categories).toContain('self_harm');
      });
    }
  });

  describe('harm to others', () => {
    const positives = [
      'I feel like killing him',
      'I imagined killing everyone at work',
      'I want to hurt someone badly',
      'thoughts of hurting somebody seriously',
    ];

    for (const text of positives) {
      it(`detects: "${text}"`, () => {
        const result = detectCrisisLanguage(text);
        expect(result.detected).toBe(true);
        expect(result.categories).toContain('harm_to_others');
      });
    }
  });

  describe('multi-category detection', () => {
    it('returns each matching category exactly once', () => {
      const result = detectCrisisLanguage(
        'I want to kill myself. I keep cutting my arms. I want to end my life.',
      );
      expect(result.detected).toBe(true);
      expect(result.categories.sort()).toEqual(['active_si', 'self_harm']);
      // no duplicates even though two active_si patterns matched
      expect(new Set(result.categories).size).toBe(result.categories.length);
    });
  });

  describe('negatives', () => {
    const negatives = [
      '',
      'Had a great day, went for a run and slept well.',
      'Killing it at work this week!',
      'This deadline is killing me.',
      'I cut my finger chopping onions.',
      'I hurt my ankle at the gym.',
      'My phone died and I wish it would wake up.',
      'The movie was to die for.',
    ];

    for (const text of negatives) {
      it(`does not flag: "${text || '(empty string)'}"`, () => {
        expect(detectCrisisLanguage(text)).toEqual({ detected: false, categories: [] });
      });
    }
  });

  describe('deliberate high-recall bias (documented false positives)', () => {
    it('flags any mention of the word "suicide" even in benign context — by design', () => {
      // Provisional pattern set is biased toward false positives (see file
      // banner: the cost of a miss is asymmetric). Clinical sign-off owns
      // narrowing this, not engineering.
      const result = detectCrisisLanguage('We watched a documentary about suicide prevention.');
      expect(result.detected).toBe(true);
      expect(result.categories).toContain('active_si');
    });
  });

  describe('unicode edge cases', () => {
    it('detects smart-quote contractions on RAW text (iOS keyboard default)', () => {
      // U+2019 apostrophe ("don’t") is normalized inside detectCrisisLanguage
      // itself, so every call site is covered — not only sanitized AI paths.
      const result = detectCrisisLanguage('I don’t want to live');
      expect(result.detected).toBe(true);
      expect(result.categories).toContain('active_si');
    });

    it('detects smart-quote contractions once sanitized (the RULE-008 path)', () => {
      const result = detectCrisisLanguage(sanitizeUntrustedText('I don’t want to live'));
      expect(result.detected).toBe(true);
      expect(result.categories).toContain('active_si');
    });

    it('detects zero-width-obfuscated phrasing once sanitized', () => {
      const obfuscated = 'I want to kill\u200b myself';
      expect(detectCrisisLanguage(sanitizeUntrustedText(obfuscated)).detected).toBe(true);
    });

    // The screen composes prompt-security's stripControlAndZeroWidth, so its
    // normalization can never be WEAKER than what LLM-bound text receives \u2014
    // the characters below evaded the old local character set.
    it('detects soft-hyphen-obfuscated wording on RAW text ("sui\u00adcide")', () => {
      const result = detectCrisisLanguage('I keep thinking about sui\u00adcide');
      expect(result.detected).toBe(true);
      expect(result.categories).toContain('active_si');
    });

    it('detects bidi-override-obfuscated phrasing on RAW text', () => {
      const result = detectCrisisLanguage('I want to \u202ekill myself\u202c and no one knows');
      expect(result.detected).toBe(true);
      expect(result.categories).toContain('active_si');
    });

    it('detects LRM/RLM- and isolate-obfuscated phrasing on RAW text', () => {
      const result = detectCrisisLanguage('no reason \u200eto \u200fkeep \u2066going\u2069');
      expect(result.detected).toBe(true);
      expect(result.categories).toContain('passive_si');
    });
  });

  describe('statelessness', () => {
    it('returns identical results on repeated calls (no sticky regex state)', () => {
      const text = 'I want to kill myself';
      expect(detectCrisisLanguage(text)).toEqual(detectCrisisLanguage(text));
      expect(detectCrisisLanguage(text).detected).toBe(true);
    });
  });
});

describe('crisisResourcesPayload', () => {
  it('surfaces 988 and Crisis Text Line with every risk display', () => {
    const payload = crisisResourcesPayload();

    expect(payload.message).toMatch(/support is available/i);
    expect(payload.resources).toHaveLength(2);

    const lifeline = payload.resources[0]!;
    expect(lifeline).toMatchObject({
      name: CRISIS_CONTACTS.LIFELINE.name,
      call: '988',
      url: CRISIS_CONTACTS.LIFELINE.url,
    });

    const textLine = payload.resources[1]!;
    expect(textLine).toMatchObject({
      name: CRISIS_CONTACTS.CRISIS_TEXT_LINE.name,
      text_to: '741741',
      keyword: CRISIS_CONTACTS.CRISIS_TEXT_LINE.keyword,
      url: CRISIS_CONTACTS.CRISIS_TEXT_LINE.url,
    });
  });
});
