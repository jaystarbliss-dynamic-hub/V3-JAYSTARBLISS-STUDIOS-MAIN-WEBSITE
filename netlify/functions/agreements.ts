import type { Handler } from '@netlify/functions';
import { adminAuth, adminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import {
  AGREEMENT_CATEGORIES,
  AGREEMENT_STATUSES,
  createAgreementVersionSnapshot,
  canAccessAgreement,
  isPlatformAdminRole,
} from '../../api/_lib/jdi-assessment.js';
import { syncIndividualStudentOnboardingAcrossDocs } from '../../api/_lib/individual-onboarding';

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

const bearer = (event: any) => {
  const h = event.headers?.authorization || event.headers?.Authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : '';
};

const blocked = (v: unknown) =>
  ['DISABLED', 'SUSPENDED', 'BANNED'].includes(String(v || 'ACTIVE').toUpperCase());

async function resolveCaller(event: any) {
  const raw = bearer(event);
  if (!raw) throw new Error('AUTH');
  const decoded = await adminAuth.verifyIdToken(raw);
  const snap = await adminDb.collection('users').doc(decoded.uid).get();
  if (!snap.exists) throw new Error('PROFILE');
  const user = snap.data() || {};
  if (blocked(user.accountStatus || user.status)) throw new Error('INACTIVE');
  return {
    uid: decoded.uid,
    email: String(decoded.email || user.email || '').trim().toLowerCase(),
    role: String(user.role || '').trim().toUpperCase(),
    schoolId: String(user.schoolId || '').trim(),
    name: String(user.fullName || user.name || user.displayName || decoded.email || 'User').trim(),
    user,
  };
}

export const handler: Handler = async event => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  try {
    const actor = await resolveCaller(event);
    const method = event.httpMethod || 'GET';

    if (method === 'GET') {
      const snap = await adminDb.collection('agreements').limit(250).get();
      const allRecords: Array<Record<string, any>> = snap.docs.map(d => ({
        id: d.id,
        ...(d.data() as Record<string, any>),
      }));
      const visible = allRecords
        .filter(item => canAccessAgreement(item, actor))
        .sort((a, b) =>
          String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
        );
      return json(200, { records: visible });
    }

    if (method === 'POST') {
      const body = JSON.parse(event.body || '{}');
      const action = String(body.action || 'SAVE').toUpperCase();

      // Formal electronic signature (immutable snapshot + subcollection audit record + onboarding sync)
      if (action === 'SIGN_AGREEMENT') {
        const agreementId = String(body.id || '').trim();
        const signerName = String(body.signerName || '').trim();
        const termsAccepted = body.termsAccepted === true;
        if (!agreementId) return json(400, { error: 'Agreement ID is required.' });
        if (!termsAccepted) {
          return json(400, { error: 'You must confirm that you have read and agreed to the terms before signing.' });
        }
        if (signerName.length < 2) {
          return json(400, { error: 'Please type your full legal name to sign this agreement.' });
        }

        const ref = adminDb.collection('agreements').doc(agreementId);
        const existingSnap = await ref.get();
        if (!existingSnap.exists) return json(404, { error: 'Agreement not found.' });
        const existing = existingSnap.data() || {};

        if (!canAccessAgreement(existing, actor)) {
          return json(403, { error: 'You are not authorised to sign this agreement.' });
        }

        const nowIso = new Date().toISOString();
        const versions = Array.isArray(existing.versions) ? existing.versions : [];
        const latestVersion = versions.length > 0 ? versions[versions.length - 1] : null;
        const versionNumber = Number(latestVersion?.versionNumber || existing.currentVersion || 1);
        const documentTitle = String(latestVersion?.title || existing.title || 'Agreement').trim();
        const signedContentHtmlSnapshot = String(
          latestVersion?.contentHtml || existing.contentHtml || ''
        ).trim();

        const signatureRef = ref.collection('signatures').doc();
        const immutableSignatureRecord = {
          signatureId: signatureRef.id,
          agreementId: ref.id,
          studentFirebaseUid: actor.uid,
          signerUid: actor.uid,
          signerName,
          signerEmail: actor.email,
          signerRole: actor.role,
          versionNumber,
          documentTitle,
          signedContentHtmlSnapshot,
          termsAccepted: true,
          signedAtIso: nowIso,
          immutable: true,
        };

        await signatureRef.set({
          ...immutableSignatureRecord,
          signedAt: FieldValue.serverTimestamp(),
        });

        const auditEntry = {
          action: 'ELECTRONICALLY_SIGNED',
          actorId: actor.uid,
          actorName: signerName,
          actorRole: actor.role,
          note: `Electronically signed version ${versionNumber} as "${signerName}"`,
          timestamp: nowIso,
        };

        const existingSnapshots = Array.isArray(existing.signedSnapshots) ? existing.signedSnapshots : [];
        const updatePayload: Record<string, any> = {
          status: 'SIGNED',
          acknowledgedAt: nowIso,
          acknowledgedBy: actor.uid,
          acknowledgedByName: signerName,
          signatureRecord: immutableSignatureRecord,
          signedSnapshots: [...existingSnapshots, immutableSignatureRecord],
          updatedAt: nowIso,
          auditLog: [...(Array.isArray(existing.auditLog) ? existing.auditLog : []), auditEntry],
        };

        await ref.set(updatePayload, { merge: true });

        // Synchronise individual student onboarding agreementStatus -> 'signed'
        if (String(existing.recipientType || '').toUpperCase() === 'STUDENT') {
          await syncIndividualStudentOnboardingAcrossDocs({
            firebaseUid: actor.uid,
            patch: {
              agreementStatus: 'signed',
              signedAgreementId: ref.id,
              signedAgreementVersion: versionNumber,
              agreementSignedAt: nowIso,
              agreementSignedByName: signerName,
            },
          });

          // If this agreement is tied to a specific programme application, update its gate & invoice
          const linkedEnrollmentId = String(existing.programmeEnrollmentId || '').trim();
          let linkedAdminActionPath = '/admin/approvals?tab=students';
          if (linkedEnrollmentId) {
            linkedAdminActionPath = `/admin/approvals?tab=programme_apps&appId=${encodeURIComponent(
              linkedEnrollmentId
            )}`;
            const enrRef = adminDb.collection('programme_enrollments').doc(linkedEnrollmentId);
            const enrSnap = await enrRef.get().catch(() => null);
            if (enrSnap?.exists) {
              const enrData = enrSnap.data() || {};
              const isFreeProg = enrData.paymentRequired === false && Number(enrData.approvedFee || 0) === 0;
              const isApproved =
                enrData.enrollmentStatus === 'APPROVED_AWAITING_PAYMENT' ||
                enrData.enrollmentStatus === 'PARTIALLY_PAID' ||
                Boolean(enrData.invoiceId);
              const nextEnrPatch: Record<string, any> = {
                agreementStatus: 'signed',
                agreementId: ref.id,
                agreementSignedAt: nowIso,
                updatedAt: FieldValue.serverTimestamp(),
              };

              if (isFreeProg && isApproved) {
                nextEnrPatch.enrollmentStatus = 'ACTIVE';
                nextEnrPatch.applicationStatus = 'active';
                nextEnrPatch.paymentStatus = 'PAID';
              } else if (isApproved) {
                nextEnrPatch.applicationStatus = 'awaiting_payment';
                nextEnrPatch.invoiceStatus = 'ISSUED';
              }

              await enrRef.set(nextEnrPatch, { merge: true });

              // Unlock invoice from AWAITING_AGREEMENT -> ISSUED
              const invId = String(enrData.invoiceId || `inv_prog_${linkedEnrollmentId}`);
              const invRef = adminDb.collection('invoices').doc(invId);
              const invSnap = await invRef.get().catch(() => null);
              if (
                invSnap?.exists &&
                String(invSnap.data()?.status || '').toUpperCase() === 'AWAITING_AGREEMENT'
              ) {
                await invRef.set(
                  { status: 'ISSUED', updatedAt: FieldValue.serverTimestamp() },
                  { merge: true }
                );
              }

              // Notify student that payment/access is now unlocked
              const targetLink =
                isFreeProg && isApproved
                  ? '/portal/student/courses'
                  : `/portal/student/payments?enrollmentId=${encodeURIComponent(linkedEnrollmentId)}`;
              await adminDb
                .collection('notifications')
                .doc(`prog_agr_signed_${linkedEnrollmentId}`)
                .set(
                  {
                    userId: actor.uid,
                    recipientId: actor.uid,
                    targetUid: actor.uid,
                    recipientType: 'specific_user',
                    type: 'billing',
                    subType: 'PROGRAMME_AGREEMENT_SIGNED',
                    title:
                      isFreeProg && isApproved
                        ? `Programme Activated: ${enrData.programTitle || 'Programme'}`
                        : `Agreement Signed — Payment Ready: ${enrData.programTitle || 'Programme'}`,
                    message:
                      isFreeProg && isApproved
                        ? `Thank you for signing "${documentTitle}". Your programme is now active in Learning Tracks.`
                        : `Thank you for signing "${documentTitle}". Your programme invoice is now unlocked for payment in Billing Center.`,
                    link: targetLink,
                    actionUrl: targetLink,
                    linkText: isFreeProg && isApproved ? 'Open Learning Tracks' : 'Proceed to Payment',
                    actionText: isFreeProg && isApproved ? 'Open Learning Tracks' : 'Proceed to Payment',
                    read: false,
                    readBy: [],
                    timestamp: FieldValue.serverTimestamp(),
                    createdAt: FieldValue.serverTimestamp(),
                  },
                  { merge: true }
                )
                .catch(() => undefined);
            }
          }

          // Notify platform admins of completed student signature
          const adminsSnap = await adminDb
            .collection('users')
            .where('role', 'in', ['SUPER_ADMIN', 'super_admin', 'SUPERADMIN', 'superadmin', 'ADMIN', 'admin'])
            .limit(30)
            .get()
            .catch(() => null);
          if (adminsSnap) {
            await Promise.all(
              adminsSnap.docs
                .map(d =>
                  adminDb.collection('notifications').add({
                    recipientId: d.id,
                    type: 'agreement_signed',
                    title: `Student Agreement Signed: ${signerName}`,
                    message: `${signerName} (${actor.email}) electronically signed "${documentTitle}" (Version ${versionNumber}).`,
                    actionPath: linkedAdminActionPath,
                    link: linkedAdminActionPath,
                    timestamp: FieldValue.serverTimestamp(),
                    createdAt: FieldValue.serverTimestamp(),
                    read: false,
                  })
                )
            );
          }
        }

        return json(200, {
          agreement: { id: ref.id, ...existing, ...updatePayload },
          signatureRecord: immutableSignatureRecord,
        });
      }

      // Formal decline action (records audit trail and sets student agreementStatus -> 'declined')
      if (action === 'DECLINE_AGREEMENT') {
        const agreementId = String(body.id || '').trim();
        const reason = String(body.note || body.reason || '').trim().slice(0, 2000);
        if (!agreementId) return json(400, { error: 'Agreement ID is required.' });

        const ref = adminDb.collection('agreements').doc(agreementId);
        const existingSnap = await ref.get();
        if (!existingSnap.exists) return json(404, { error: 'Agreement not found.' });
        const existing = existingSnap.data() || {};

        if (!canAccessAgreement(existing, actor)) {
          return json(403, { error: 'You are not authorised to respond to this agreement.' });
        }

        const nowIso = new Date().toISOString();
        const auditEntry = {
          action: 'RECIPIENT_DECLINED',
          actorId: actor.uid,
          actorName: actor.name,
          actorRole: actor.role,
          note: reason || 'Recipient declined agreement',
          timestamp: nowIso,
        };

        const updatePayload: Record<string, any> = {
          status: 'DECLINED',
          recipientNotes: reason || existing.recipientNotes || '',
          declinedAt: nowIso,
          declinedBy: actor.uid,
          updatedAt: nowIso,
          auditLog: [...(Array.isArray(existing.auditLog) ? existing.auditLog : []), auditEntry],
        };

        await ref.set(updatePayload, { merge: true });

        if (String(existing.recipientType || '').toUpperCase() === 'STUDENT') {
          await syncIndividualStudentOnboardingAcrossDocs({
            firebaseUid: actor.uid,
            patch: {
              agreementStatus: 'declined',
            },
          });

          const linkedEnrollmentId = String(existing.programmeEnrollmentId || '').trim();
          if (linkedEnrollmentId) {
            await adminDb
              .collection('programme_enrollments')
              .doc(linkedEnrollmentId)
              .set(
                {
                  agreementStatus: 'declined',
                  updatedAt: FieldValue.serverTimestamp(),
                },
                { merge: true }
              )
              .catch(() => undefined);
          }
        }

        return json(200, { agreement: { id: ref.id, ...existing, ...updatePayload } });
      }

      // Recipient acknowledgement or discussion note
      if (action === 'RECIPIENT_RESPONSE') {
        const agreementId = String(body.id || '').trim();
        if (!agreementId) return json(400, { error: 'Agreement ID is required.' });
        const ref = adminDb.collection('agreements').doc(agreementId);
        const existingSnap = await ref.get();
        if (!existingSnap.exists) return json(404, { error: 'Agreement not found.' });
        const existing = existingSnap.data() || {};

        if (!canAccessAgreement(existing, actor)) {
          return json(403, { error: 'You are not authorised to respond to this agreement.' });
        }

        const requestedStatus = String(body.status || '').toUpperCase();
        const allowedRecipientStatuses = ['UNDER_DISCUSSION', 'REVISION_REQUESTED', 'AGREED', 'SIGNED', 'DECLINED'];
        const nextStatus = allowedRecipientStatuses.includes(requestedStatus)
          ? requestedStatus
          : existing.status;

        const nowIso = new Date().toISOString();
        const note = String(body.note || '').trim().slice(0, 2000);
        const auditEntry = {
          action: `RECIPIENT_${nextStatus}`,
          actorId: actor.uid,
          actorName: actor.name,
          actorRole: actor.role,
          note,
          timestamp: nowIso,
        };

        const updatePayload: Record<string, any> = {
          status: nextStatus,
          recipientNotes: note || existing.recipientNotes || '',
          updatedAt: nowIso,
          auditLog: [...(Array.isArray(existing.auditLog) ? existing.auditLog : []), auditEntry],
        };

        if (nextStatus === 'AGREED' || nextStatus === 'SIGNED') {
          updatePayload.acknowledgedAt = nowIso;
          updatePayload.acknowledgedBy = actor.uid;
          updatePayload.acknowledgedByName = actor.name;
        }

        await ref.set(updatePayload, { merge: true });

        if (String(existing.recipientType || '').toUpperCase() === 'STUDENT') {
          if (nextStatus === 'DECLINED') {
            await syncIndividualStudentOnboardingAcrossDocs({
              firebaseUid: actor.uid,
              patch: { agreementStatus: 'declined' },
            });
          } else if (nextStatus === 'SIGNED' || nextStatus === 'AGREED') {
            await syncIndividualStudentOnboardingAcrossDocs({
              firebaseUid: actor.uid,
              patch: { agreementStatus: 'signed' },
            });
          }
        }

        return json(200, { agreement: { id: ref.id, ...existing, ...updatePayload } });
      }

      // Admin authoring & publishing
      if (!isPlatformAdminRole(actor.role)) {
        return json(403, { error: 'Only platform administrators can author or modify agreements.' });
      }

      const title = String(body.title || '').trim();
      if (!title) return json(400, { error: 'Agreement title is required.' });

      const category = (AGREEMENT_CATEGORIES as readonly string[]).includes(
        String(body.category || '').toUpperCase()
      )
        ? String(body.category).toUpperCase()
        : 'PROPOSAL';

      const status = (AGREEMENT_STATUSES as readonly string[]).includes(
        String(body.status || '').toUpperCase()
      )
        ? String(body.status).toUpperCase()
        : 'DRAFT';

      const recipientType = ['SCHOOL', 'TUTOR', 'PARENT', 'STUDENT'].includes(
        String(body.recipientType || '').toUpperCase()
      )
        ? String(body.recipientType).toUpperCase()
        : 'SCHOOL';

      const recipientId = String(body.recipientId || '').trim();
      const recipientSchoolId = String(body.recipientSchoolId || (recipientType === 'SCHOOL' ? recipientId : '')).trim();
      const recipientName = String(body.recipientName || '').trim();

      if (!recipientId && !recipientSchoolId) {
        return json(400, { error: 'Select a valid agreement recipient (school, tutor, parent, or student).' });
      }

      const ref = body.id
        ? adminDb.collection('agreements').doc(String(body.id))
        : adminDb.collection('agreements').doc();

      let existing: Record<string, any> = {};
      if (body.id) {
        const oldSnap = await ref.get();
        if (oldSnap.exists) existing = oldSnap.data() || {};
      }

      const nowIso = new Date().toISOString();
      const draftCandidate = {
        ...existing,
        title,
        category,
        status,
        recipientType,
        recipientId,
        recipientSchoolId,
        recipientName,
        contentHtml: String(body.contentHtml || body.content || '').trim(),
        effectiveDate: String(body.effectiveDate || '').trim(),
        expiryDate: String(body.expiryDate || '').trim(),
        attachmentUrl: String(body.attachmentUrl || '').trim(),
        versionSummary: String(body.versionSummary || '').trim(),
      };

      const existingVersions = Array.isArray(existing.versions) ? existing.versions : [];
      const shouldSnapshot =
        status !== 'DRAFT' || existingVersions.length === 0 || body.createNewVersion === true;

      const nextVersions = shouldSnapshot
        ? [...existingVersions, createAgreementVersionSnapshot(draftCandidate, actor)]
        : existingVersions;

      const auditEntry = {
        action: body.id ? `UPDATED_${status}` : `CREATED_${status}`,
        actorId: actor.uid,
        actorName: actor.name,
        actorRole: actor.role,
        note: String(body.versionSummary || '').trim(),
        timestamp: nowIso,
      };

      // Preserve prior immutable signedSnapshots whenever a new version is published
      const payload = {
        title,
        category,
        status,
        recipientType,
        recipientId,
        recipientSchoolId,
        recipientName,
        contentHtml: draftCandidate.contentHtml,
        effectiveDate: draftCandidate.effectiveDate,
        expiryDate: draftCandidate.expiryDate,
        attachmentUrl: draftCandidate.attachmentUrl,
        versions: nextVersions,
        currentVersion: nextVersions.length,
        signedSnapshots: Array.isArray(existing.signedSnapshots) ? existing.signedSnapshots : [],
        auditLog: [...(Array.isArray(existing.auditLog) ? existing.auditLog : []), auditEntry],
        createdBy: existing.createdBy || actor.uid,
        createdByName: existing.createdByName || actor.name,
        createdAt: existing.createdAt || nowIso,
        updatedBy: actor.uid,
        updatedByName: actor.name,
        updatedAt: nowIso,
      };

      await ref.set(payload, { merge: true });

      if (status !== 'DRAFT' && recipientId) {
        const linkPath =
          recipientType === 'SCHOOL'
            ? '/portal/school/agreements'
            : recipientType === 'PARENT'
            ? '/portal/parent/agreements'
            : recipientType === 'STUDENT'
            ? '/portal/student/agreements'
            : '/portal/staff/agreements';

        if (recipientType === 'STUDENT') {
          // If a fresh/revised non-signed document is sent to a student, update agreementStatus -> 'sent'
          if (status !== 'SIGNED' && status !== 'AGREED' && status !== 'ACTIVE') {
            await syncIndividualStudentOnboardingAcrossDocs({
              firebaseUid: recipientId,
              patch: {
                agreementStatus: 'sent',
                latestAgreementId: ref.id,
                latestAgreementTitle: title,
              },
            });
          }
        }

        await adminDb.collection('notifications').add({
          recipientId,
          type: 'agreement_published',
          title: `New ${category.toLowerCase()}: ${title}`,
          message: `An official ${category.toLowerCase()} has been shared with you in Agreements & Documents.`,
          link: linkPath,
          actionPath: linkPath,
          timestamp: FieldValue.serverTimestamp(),
          createdAt: FieldValue.serverTimestamp(),
          read: false,
        });
      }

      return json(200, { agreement: { id: ref.id, ...payload } });
    }

    return json(405, { error: 'Method Not Allowed' });
  } catch (e) {
    if (e instanceof Error && e.message === 'AUTH') return json(401, { error: 'Authentication required.' });
    if (e instanceof Error && e.message === 'PROFILE') return json(403, { error: 'Portal profile not found.' });
    if (e instanceof Error && e.message === 'INACTIVE') return json(403, { error: 'Your account is not active.' });
    console.warn('Agreements endpoint error:', e);
    return json(500, { error: 'Unable to process agreement request.' });
  }
};
