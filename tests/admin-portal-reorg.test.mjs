import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { isSubAdminAllowedForPath } from '../src/utils/adminRbac.ts';

const ROOT = process.cwd();
const readSource = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function walkFiles(dir, result = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, result);
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      result.push(full);
    }
  }
  return result;
}

test('AdminLayout implements the exact 11 primary navigation groups and active-only default expansion', () => {
  const layoutSrc = readSource('src/components/admin/AdminLayout.tsx');
  const expectedGroups = [
    'Dashboard & Reports',
    'Admissions & Partnerships',
    'Student Management',
    'Faculty & Tutors',
    'Schools & Institutions',
    'Learning Operations',
    'Website & Content',
    'Jaystarbliss Ecosystem',
    'Communications & Support',
    'System & Security',
    'Billing',
  ];

  for (const group of expectedGroups) {
    assert.ok(layoutSrc.includes(group), `AdminLayout must include primary navigation group "${group}"`);
  }

  assert.ok(layoutSrc.includes('admin_expanded_nav_sections_v2'), 'Must use v2 active-only collapsed default key');
  assert.ok(layoutSrc.includes('tutorSubjectApplications'), 'Pending badges must count canonical tutorSubjectApplications');
  assert.ok(layoutSrc.includes('Coding Lab Studio'), 'Must use clean Coding Lab Studio title');
});

test('App.tsx safely redirects duplicate /admin/assessments route to canonical /admin/examinations', () => {
  const appSrc = readSource('src/App.tsx');
  assert.ok(
    appSrc.includes('path="assessments"') && appSrc.includes('to={`/admin/examinations${location.search || ""}`}'),
    '/admin/assessments must redirect cleanly to /admin/examinations while preserving query params'
  );
});

test('Strict RBAC route allowlists remain intact across all 4 admin scopes', () => {
  assert.equal(isSubAdminAllowedForPath('SUPER_ADMIN', '/admin/settings'), true);
  assert.equal(isSubAdminAllowedForPath('SUPER_ADMIN', '/admin/reports'), true);
  assert.equal(isSubAdminAllowedForPath('ACADEMIC_ADMIN', '/admin/students'), true);
  assert.equal(isSubAdminAllowedForPath('ACADEMIC_ADMIN', '/admin/settings'), false);
  assert.equal(isSubAdminAllowedForPath('ACADEMIC_ADMIN', '/admin/billing'), false);
  assert.equal(isSubAdminAllowedForPath('FINANCE_ADMIN', '/admin/billing'), true);
  assert.equal(isSubAdminAllowedForPath('FINANCE_ADMIN', '/admin/students'), false);
  assert.equal(isSubAdminAllowedForPath('CMS_ADMIN', '/admin/pages'), true);
  assert.equal(isSubAdminAllowedForPath('CMS_ADMIN', '/admin/settings'), false);
});

test('Canonical 360 entity deep-linking (?studentId=, ?tutorId=, ?schoolId=) is wired across Student, Faculty, and School workspaces', () => {
  const studentsSrc = readSource('src/pages/admin/AdminStudents.tsx');
  const staffSrc = readSource('src/pages/admin/AdminStaff.tsx');
  const schoolsSrc = readSource('src/pages/admin/AdminSchools.tsx');
  const tutorSubjectsSrc = readSource('src/pages/admin/AdminTutorSubjects.tsx');

  assert.ok(studentsSrc.includes("searchParams.get('studentId')"), 'AdminStudents must support ?studentId= deep-linking');
  assert.ok(studentsSrc.includes('AdminEntityLink'), 'AdminStudents must link to School 360 and Billing');
  assert.ok(staffSrc.includes("searchParams.get('tutorId')"), 'AdminStaff must support ?tutorId= deep-linking');
  assert.ok(staffSrc.includes('/admin/schools?schoolId='), 'AdminStaff must link assigned schools to School 360');
  assert.ok(staffSrc.includes('/admin/students?studentId='), 'AdminStaff must link assigned students to Student 360');
  assert.ok(
    tutorSubjectsSrc.includes('&tutorId=') && tutorSubjectsSrc.includes('Open Faculty 360'),
    'AdminTutorSubjects must link approved tutors to Faculty 360'
  );
  assert.ok(schoolsSrc.includes("searchParams.get('schoolId')"), 'AdminSchools must support ?schoolId= deep-linking');
  assert.ok(schoolsSrc.includes('/admin/students?studentId='), 'AdminSchools must link enrolled students to Student 360');
});

test('AdminSchools enforces archive-first lifecycle protection and Super-Admin-only redacted diagnostics', () => {
  const schoolsSrc = readSource('src/pages/admin/AdminSchools.tsx');

  assert.ok(!schoolsSrc.includes("activeSchoolTab === 'raw'"), 'Raw Firestore tab must NOT be in ordinary School 360 tabs');
  assert.ok(schoolsSrc.includes('showDiagnosticsModal'), 'Raw diagnostics must be isolated in Super-Admin-only modal');
  assert.ok(schoolsSrc.includes('redactDiagnosticObject'), 'Diagnostics output must redact sensitive fields');
  assert.ok(schoolsSrc.includes('handleArchiveOrRestoreSchool'), 'Must provide safe Archive/Restore School workflow');
  assert.ok(
    schoolsSrc.includes('Permanent deletion blocked because this school has linked historical student, assessment, or payment records'),
    'Permanent school deletion must block schools with linked historical records'
  );
  assert.ok(
    !schoolsSrc.includes("for (const collectionName of ['students', 'individualStudents', 'payments', 'schoolExams']) {\n        const relSnap = await getDocs"),
    'Must NEVER cascade-delete historical payments or students'
  );
});

test('AdminSettings eliminates Cloudinary API secret client storage and separates Advanced System Tools', () => {
  const settingsSrc = readSource('src/pages/admin/AdminSettings.tsx');

  assert.ok(
    !settingsSrc.includes("cloudinaryApiSecret: ''") &&
      !settingsSrc.includes('cData.apiSecret') &&
      !settingsSrc.includes('name="cloudinaryApiSecret"'),
    'AdminSettings must never load, hold in state, or render private Cloudinary API secrets'
  );
  assert.ok(settingsSrc.includes('cloudinaryApiSecret: deleteField()'), 'AdminSettings must scrub legacy secret fields on save');
  assert.ok(settingsSrc.includes('apiSecret: deleteField()'), 'AdminSettings must scrub legacy settings/cloudinary apiSecret on save');
  assert.ok(settingsSrc.includes("activeTab === 'advanced'"), 'Advanced System Tools must be separated from ordinary Platform Settings');
  assert.ok(settingsSrc.includes('SystemSecurityWorkspaceNav'), 'AdminSettings must use SystemSecurityWorkspaceNav');
});

test('Admin Portal pages & components (excluding protected AdminBilling.tsx) have zero off-brand purple/violet/indigo/fuchsia classes', () => {
  const files = [
    ...walkFiles(path.join(ROOT, 'src/pages/admin')),
    ...walkFiles(path.join(ROOT, 'src/components/admin')),
  ].filter((f) => !f.endsWith('AdminBilling.tsx'));

  const offenders = [];
  const pattern = /\b(?:bg|text|border|from|to|via|ring|accent|decoration)-(?:purple|violet|indigo|fuchsia)-\d{2,3}\b/g;

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const matches = content.match(pattern);
    if (matches && matches.length > 0) {
      offenders.push(`${path.relative(ROOT, file)}: ${matches.slice(0, 3).join(', ')}`);
    }
  }

  assert.deepEqual(offenders, [], `Found off-brand purple/violet/indigo/fuchsia classes in Admin Portal: ${offenders.join(' | ')}`);
});
