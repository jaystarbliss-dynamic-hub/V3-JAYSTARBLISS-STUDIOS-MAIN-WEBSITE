import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pickPublicBannerSettings,
  pickPublicCloudinarySettings,
  pickPublicEdclubSettings,
  pickPublicGlobalSettings,
} from '../src/lib/publicSettings.ts';
import {
  computeCleanUniqueProgramSlug,
  extractPublicAndInternalProgramData,
  isCorruptedLegacyProgramSlug,
} from '../src/lib/programSlugAndStaffUtils.ts';

test('pickPublicGlobalSettings strips Cloudinary secrets, API keys, and internal metadata', () => {
  const safe = pickPublicGlobalSettings({
    companyName: 'Jaystarbliss Studios',
    contactEmail: 'info@jaystarblissstudios.com',
    whatsappNumber: '+234 913 651 8194',
    cloudinaryApiKey: 'LEAKED_KEY',
    cloudinaryApiSecret: 'LEAKED_SECRET',
    apiSecret: 'ANOTHER_SECRET',
    apiKey: 'ANOTHER_KEY',
    updatedBy: 'admin_uid_123',
    adminNotes: 'internal only',
    customChannels: [
      { id: 'c1', label: 'Desk', type: 'email', value: 'hi@example.com', description: 'General', active: true },
    ],
  });

  assert.equal(safe.companyName, 'Jaystarbliss Studios');
  assert.equal(safe.contactEmail, 'info@jaystarblissstudios.com');
  assert.equal('cloudinaryApiKey' in safe, false);
  assert.equal('cloudinaryApiSecret' in safe, false);
  assert.equal('apiSecret' in safe, false);
  assert.equal('apiKey' in safe, false);
  assert.equal('updatedBy' in safe, false);
  assert.equal('adminNotes' in safe, false);
  assert.equal(Array.isArray(safe.customChannels), true);
  assert.equal(safe.customChannels[0].description, 'General');
  assert.equal(safe.customChannels[0].active, true);
});

test('pickPublicCloudinarySettings and pickPublicBannerSettings emit allowlisted fields only', () => {
  const cloud = pickPublicCloudinarySettings({
    cloudName: 'jaystarbliss',
    uploadPreset: 'jaystarbliss_cms',
    apiKey: 'SECRET_KEY',
    apiSecret: 'SECRET_VALUE',
  });
  assert.deepEqual(cloud, {
    cloudName: 'jaystarbliss',
    uploadPreset: 'jaystarbliss_cms',
  });

  const banner = pickPublicBannerSettings({
    enabled: true,
    message: 'Welcome',
    updatedBy: 'uid_admin',
    secret: 'no',
  });
  assert.deepEqual(banner, { enabled: true, message: 'Welcome' });

  const edclub = pickPublicEdclubSettings({
    portalUrl: 'https://jaystarbliss.edclub.com',
    enabled: true,
    apiKey: 'nope',
  });
  assert.deepEqual(edclub, {
    portalUrl: 'https://jaystarbliss.edclub.com',
    enabled: true,
  });
});

test('legacy corrupted programme slugs are detected and cleaned uniquely without breaking valid slugs', () => {
  assert.equal(
    isCorruptedLegacyProgramSlug('https://jaystarbliss-studios.name.ng/pages/auth/login'),
    true
  );
  assert.equal(isCorruptedLegacyProgramSlug(''), true);
  assert.equal(isCorruptedLegacyProgramSlug('python-programming'), false);

  const used = new Set(['python-programming']);
  assert.equal(
    computeCleanUniqueProgramSlug('p1', 'Python Programming', 'python-programming', new Set()),
    'python-programming'
  );
  assert.equal(
    computeCleanUniqueProgramSlug(
      'p2',
      'Python Programming',
      'https://jaystarbliss-studios.name.ng/pages/auth/login',
      used
    ),
    'python-programming-2'
  );
  assert.equal(
    computeCleanUniqueProgramSlug(
      'p3',
      'Scratch & Blockly Studio',
      'https://jaystarbliss-studios.name.ng/pages/auth/login',
      used
    ),
    'scratch-and-blockly-studio'
  );
});

test('extractPublicAndInternalProgramData removes tutorAssignments and assignedTutorIds from public payload', () => {
  const DELETE_SENTINEL = Symbol('DELETE_FIELD');
  const { publicPayload, tutorAssignments, assignedTutorIds } = extractPublicAndInternalProgramData(
    {
      title: 'Web Development',
      slug: 'web-development',
      tutorAssignments: [
        {
          tutorId: 'tutor_1',
          tutorName: 'Jane Doe',
          tutorEmail: 'jane@example.com',
          percentage: 25,
        },
      ],
      assignedTutorIds: ['tutor_1', 'tutor_2'],
    },
    DELETE_SENTINEL
  );

  assert.equal(publicPayload.title, 'Web Development');
  assert.equal(publicPayload.tutorAssignments, DELETE_SENTINEL);
  assert.equal(publicPayload.assignedTutorIds, DELETE_SENTINEL);
  assert.equal(tutorAssignments.length, 1);
  assert.equal(tutorAssignments[0].tutorId, 'tutor_1');
  assert.equal(tutorAssignments[0].percentage, 25);
  assert.deepEqual(assignedTutorIds, ['tutor_1', 'tutor_2']);
});
