import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  CANONICAL_LEGAL_IDENTITY,
  COOKIE_STORAGE_INVENTORY,
  DATA_RETENTION_SCHEDULE,
  LEGAL_EFFECTIVE_DATE,
  LEGAL_POLICY_VERSION,
  SUPPLEMENTARY_LEGAL_SCHEDULES,
  THIRD_PARTY_PROCESSORS,
  buildCookiePolicySections,
  buildPrivacyPolicySections,
  buildRefundPolicySections,
  buildTermsOfServiceSections,
  resolveLegalIdentity,
} from '../src/lib/legalDocuments.ts';

import {
  buildLegalConsentPayload,
  hasOptionalCookieConsent,
  isCookieBannerSuppressedRoute,
  isValidEmailFormat,
} from '../src/lib/legalConsent.ts';

const ROOT = process.cwd();

test('firestore.rules closes public PII reads on users, students, and individualStudents and adds compliance collections', () => {
  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

  // Ensure the dangerous public read bypasses are completely gone
  assert.doesNotMatch(rules, /allow\s+read:\s*if\s+isAuth\(\)\s*\|\|\s*true\s*;/);

  const usersBlock = rules.slice(rules.indexOf('match /users/{userId}'), rules.indexOf('match /users/{userId}') + 900);
  assert.doesNotMatch(usersBlock, /allow\s+read:\s*if\s+true\s*;/);
  assert.match(usersBlock, /isAuth\(\)/);

  const individualStudentsBlock = rules.slice(
    rules.indexOf('match /individualStudents/{studentId}'),
    rules.indexOf('match /individualStudents/{studentId}') + 1100
  );
  assert.doesNotMatch(individualStudentsBlock, /allow\s+read:\s*if\s+true\s*;/);

  const studentsBlock = rules.slice(
    rules.indexOf('match /students/{studentId}'),
    rules.indexOf('match /students/{studentId}') + 1100
  );
  assert.doesNotMatch(studentsBlock, /allow\s+read:\s*if\s+true\s*;/);

  // Compliance collections present and hardened
  assert.match(rules, /match\s+\/legalConsentRecords\/\{recordId\}/);
  assert.match(rules, /match\s+\/newsletterSubscriptions\/\{subId\}/);
  assert.match(rules, /match\s+\/privacyRequests\/\{requestId\}/);
  assert.match(rules, /allow\s+update,\s*delete:\s*if\s+false;/);
});

test('firebase.json registers storage.rules alongside firestore rules', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
  assert.equal(cfg.firestore?.rules, 'firestore.rules');
  assert.equal(cfg.storage?.rules, 'storage.rules');

  const storageRules = fs.readFileSync(path.join(ROOT, 'storage.rules'), 'utf8');
  assert.match(storageRules, /allow\s+read,\s*write:\s*if\s+false;/);
});

test('legalDocuments publishes canonical domain, privacy contact, full NDPA/Terms/Cookie/Refund structure', () => {
  assert.equal(LEGAL_POLICY_VERSION, '2026.2');
  assert.ok(LEGAL_EFFECTIVE_DATE.length > 0);
  assert.equal(CANONICAL_LEGAL_IDENTITY.canonicalDomain, 'https://jaystarblissstudios.com');
  assert.equal(CANONICAL_LEGAL_IDENTITY.privacyEmail, 'privacy@jaystarblissstudios.com');
  assert.equal(CANONICAL_LEGAL_IDENTITY.supportEmail, 'support@jaystarblissstudios.com');

  const resolved = resolveLegalIdentity({ companyName: 'Jaystarbliss Studios' });
  assert.equal(resolved.privacyEmail, 'privacy@jaystarblissstudios.com');

  const privacySections = buildPrivacyPolicySections(resolved);
  assert.equal(privacySections.length, 20);
  const privacyText = JSON.stringify(privacySections);
  assert.match(privacyText, /NDPA/i);
  assert.match(privacyText, /privacy@jaystarblissstudios\.com/i);
  assert.match(privacyText, /opt-in/i);
  assert.match(privacyText, /Missed Class Bank/i);

  const termsSections = buildTermsOfServiceSections(resolved);
  assert.equal(termsSections.length, 21);
  assert.equal(SUPPLEMENTARY_LEGAL_SCHEDULES.length, 5);
  const schedulesText = JSON.stringify(SUPPLEMENTARY_LEGAL_SCHEDULES);
  assert.match(schedulesText, /Complimentary Make-Up Month/i);
  assert.match(schedulesText, /counsel review/i);

  const cookieSections = buildCookiePolicySections(resolved);
  assert.ok(cookieSections.length >= 4);
  assert.ok(COOKIE_STORAGE_INVENTORY.length >= 5);

  const refundSections = buildRefundPolicySections(resolved);
  assert.equal(refundSections.length, 7);
  const refundText = JSON.stringify(refundSections);
  assert.match(refundText, /7\s*(calendar\s*)?days/i);
  assert.match(refundText, /Paystack/i);
  assert.match(refundText, /non-cash/i);

  assert.ok(THIRD_PARTY_PROCESSORS.length >= 7);
  assert.ok(DATA_RETENTION_SCHEDULE.length >= 8);
});

test('legalConsent gates optional cookies strictly, suppresses banner on exam routes, and builds auditable consent payloads', () => {
  assert.equal(hasOptionalCookieConsent(null, 'analytics'), false);
  assert.equal(hasOptionalCookieConsent(undefined, 'marketing'), false);
  assert.equal(
    hasOptionalCookieConsent(
      {
        version: LEGAL_POLICY_VERSION,
        decidedAt: '2026-12-07T10:00:00.000Z',
        necessary: true,
        analytics: false,
        marketing: true,
      },
      'analytics'
    ),
    false
  );
  assert.equal(
    hasOptionalCookieConsent(
      {
        version: LEGAL_POLICY_VERSION,
        decidedAt: '2026-12-07T10:00:00.000Z',
        necessary: true,
        analytics: false,
        marketing: true,
      },
      'marketing'
    ),
    true
  );
  assert.equal(
    hasOptionalCookieConsent(
      {
        version: '2025.0',
        decidedAt: '2025-12-07T10:00:00.000Z',
        necessary: true,
        analytics: true,
        marketing: true,
      },
      'analytics'
    ),
    false
  );

  assert.equal(isCookieBannerSuppressedRoute('/portal/student/exams/attempt-123'), true);
  assert.equal(isCookieBannerSuppressedRoute('/portal/student/exam/attempt-123'), true);
  assert.equal(isCookieBannerSuppressedRoute('/coding-lab/assessment/abc'), true);
  assert.equal(isCookieBannerSuppressedRoute('/privacy-policy'), false);

  assert.equal(isValidEmailFormat('parent@jaystarblissstudios.com'), true);
  assert.equal(isValidEmailFormat('not-an-email'), false);

  const payload = buildLegalConsentPayload(
    {
      userId: 'uid_123',
      email: 'Parent@Example.com ',
      userRole: 'PARENT',
      consentContext: 'parent_enrollment',
      acceptedDocuments: ['terms_of_service', 'privacy_policy', 'terms_of_service'],
      optionalConsents: { marketingEmails: false, studentMediaShowcase: true },
      guardianAuthorityAttested: true,
      sourceRoute: '/register',
    },
    new Date('2026-12-07T12:00:00.000Z')
  );

  assert.equal(payload.email, 'parent@example.com');
  assert.equal(payload.userRole, 'parent');
  assert.equal(payload.policyVersion, LEGAL_POLICY_VERSION);
  assert.deepEqual(payload.acceptedDocuments, ['terms_of_service', 'privacy_policy']);
  assert.equal(payload.optionalConsents.marketingEmails, false);
  assert.equal(payload.optionalConsents.studentMediaShowcase, true);
  assert.equal(payload.guardianAuthorityAttested, true);
  assert.equal(payload.acceptedAt, '2026-12-07T12:00:00.000Z');
});

test('Footer removes placeholder # legal links and wires all compliance routes and Cookie Preferences', () => {
  const footerSrc = fs.readFileSync(path.join(ROOT, 'src/components/layout/Footer.tsx'), 'utf8');
  assert.doesNotMatch(footerSrc, /to=["']#["']/);
  assert.match(footerSrc, /to="\/privacy-policy"/);
  assert.match(footerSrc, /to="\/terms-of-service"/);
  assert.match(footerSrc, /to="\/cookie-policy"/);
  assert.match(footerSrc, /to="\/refund-policy"/);
  assert.match(footerSrc, /to="\/privacy-request"/);
  assert.match(footerSrc, /to="\/unsubscribe"/);
  assert.match(footerSrc, /Cookie Preferences/);
  assert.match(footerSrc, /submitNewsletterSubscription/);
});
