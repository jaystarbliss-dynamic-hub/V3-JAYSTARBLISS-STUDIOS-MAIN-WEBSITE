import type { Handler } from '@netlify/functions';
import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, adminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import {
  createAgreementVersionSnapshot,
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

async function requireAdmin(event: any) {
  const raw = bearer(event);
  if (!raw) throw new Error('AUTH');
  const decoded = await adminAuth.verifyIdToken(raw);
  const snap = await adminDb.collection('users').doc(decoded.uid).get();
  if (!snap.exists) throw new Error('FORBIDDEN');
  const user = snap.data() || {};
  const role = String(user.role || '').trim().toUpperCase();
  if (!isPlatformAdminRole(role)) throw new Error('FORBIDDEN');
  return {
    uid: decoded.uid,
    role,
    email: String(decoded.email || user.email || '').trim().toLowerCase(),
    name: String(user.fullName || user.name || user.displayName || 'Administrator').trim(),
  };
}

function buildDefaultStudentAgreementHtml(params: {
  studentName: string;
  studentEmail: string;
  programTitle: string;
  programDescription?: string;
  approvedFee: number;
  paymentTerms: string;
  invoiceDueDate?: string;
}) {
  const formattedFee = `₦${Math.max(0, Number(params.approvedFee || 0)).toLocaleString('en-NG')}`;
  return `
    <h1>Jaystarbliss Studios — Individual Student Learning Programme Agreement</h1>
    <p>This Programme Enrolment Agreement is issued by <strong>Jaystarbliss Studios</strong> to <strong>${params.studentName}</strong> (${params.studentEmail}).</p>
    <h2>1. Approved Programme</h2>
    <p><strong>Programme Title:</strong> ${params.programTitle}</p>
    ${params.programDescription ? `<p>${params.programDescription}</p>` : ''}
    <h2>2. Approved Fee &amp; Payment Terms</h2>
    <p><strong>Approved Programme Fee:</strong> ${formattedFee}</p>
    <p><strong>Payment Terms:</strong> ${params.paymentTerms}</p>
    ${params.invoiceDueDate ? `<p><strong>Invoice Due Date:</strong> ${params.invoiceDueDate}</p>` : ''}
    <h2>3. Portal Activation &amp; Learning Conduct</h2>
    <ul>
      <li>Full student portal learning facilities (courses, lesson resources, assessments, live classrooms, and assigned labs) unlock upon electronic signature of this agreement and verified settlement of the approved programme fee.</li>
      <li>Students agree to uphold academic integrity and respect Jaystarbliss Studios instructors, peers, and intellectual property.</li>
    </ul>
    <h2>4. Electronic Acceptance</h2>
    <p>By checking the confirmation box and typing your full legal name in the Agreements &amp; Documents section of your Student Portal, you electronically sign and accept this agreement.</p>
  `.trim();
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  try {
    if (event.httpMethod !== 'POST') {
      return json(405, { error: 'Method Not Allowed' });
    }
    const admin = await requireAdmin(event);
    const body = JSON.parse(event.body || '{}');
    const action = String(body.action || '').trim().toUpperCase();
    const studentRequestId = String(body.studentRequestId || '').trim();

    if (!studentRequestId) {
      return json(400, { error: 'studentRequestId is required.' });
    }

    const reqRef = adminDb.collection('student_requests').doc(studentRequestId);
    const reqSnap = await reqRef.get();
    if (!reqSnap.exists) {
      return json(404, { error: 'Student application record not found.' });
    }
    const reqData = reqSnap.data() || {};
    const firebaseUid = String(
      body.firebaseUid || reqData.firebaseUid || reqData.uid || reqData.studentId || ''
    ).trim();

    if (!firebaseUid) {
      return json(400, {
        error: 'This request is not linked to a self-registered individual student account.',
      });
    }

    const studentDocId = String(reqData.studentDocId || firebaseUid).trim();
    const studentName = String(reqData.fullName || reqData.name || 'Student').trim();
    const studentEmail = String(reqData.email || '').trim().toLowerCase();
    const nowIso = new Date().toISOString();

    if (action === 'MARK_UNDER_REVIEW') {
      await syncIndividualStudentOnboardingAcrossDocs({
        firebaseUid,
        studentDocId,
        studentRequestId,
        patch: {
          applicationStatus: 'under_review',
          reviewedByUid: admin.uid,
          reviewedByName: admin.name,
          reviewedAt: nowIso,
        },
        requestStatus: 'pending',
      });

      await adminDb.collection('notifications').add({
        recipientId: firebaseUid,
        type: 'application_under_review',
        title: 'Application Under Review',
        message: 'Jaystarbliss Studios admissions is currently reviewing your student application.',
        actionPath: '/portal/student',
        link: '/portal/student',
        createdAt: FieldValue.serverTimestamp(),
        timestamp: FieldValue.serverTimestamp(),
        read: false,
      });

      return json(200, { ok: true, applicationStatus: 'under_review' });
    }

    if (action === 'REQUEST_CHANGES') {
      const note = String(body.note || body.changesRequestedNote || '').trim();
      if (!note) {
        return json(400, { error: 'Please specify what additional information or change is requested.' });
      }

      await syncIndividualStudentOnboardingAcrossDocs({
        firebaseUid,
        studentDocId,
        studentRequestId,
        patch: {
          applicationStatus: 'changes_requested',
          changesRequestedNote: note,
          adminNotes: note,
          reviewedByUid: admin.uid,
          reviewedByName: admin.name,
          reviewedAt: nowIso,
        },
        requestStatus: 'pending',
      });

      await adminDb.collection('notifications').add({
        recipientId: firebaseUid,
        type: 'application_changes_requested',
        title: 'Additional Information Requested',
        message: note,
        actionPath: '/portal/student',
        link: '/portal/student',
        createdAt: FieldValue.serverTimestamp(),
        timestamp: FieldValue.serverTimestamp(),
        read: false,
      });

      return json(200, { ok: true, applicationStatus: 'changes_requested' });
    }

    if (action === 'REJECT') {
      const reason = String(body.reason || body.rejectionReason || 'Application was not approved at this time.').trim();
      await syncIndividualStudentOnboardingAcrossDocs({
        firebaseUid,
        studentDocId,
        studentRequestId,
        patch: {
          applicationStatus: 'rejected',
          rejectionReason: reason,
          adminNotes: reason,
          portalAccessStatus: 'restricted',
          reviewedByUid: admin.uid,
          reviewedByName: admin.name,
          reviewedAt: nowIso,
        },
        requestStatus: 'rejected',
      });

      await adminDb.collection('notifications').add({
        recipientId: firebaseUid,
        type: 'application_rejected',
        title: 'Application Update',
        message: reason,
        actionPath: '/portal/student',
        link: '/portal/student',
        createdAt: FieldValue.serverTimestamp(),
        timestamp: FieldValue.serverTimestamp(),
        read: false,
      });

      return json(200, { ok: true, applicationStatus: 'rejected' });
    }

    if (action === 'SEND_AGREEMENT') {
      const title = String(body.title || 'Individual Student Learning Programme Agreement').trim();
      const category = ['PROPOSAL', 'COMMUNICATION', 'CONTRACT'].includes(
        String(body.category || 'CONTRACT').toUpperCase()
      )
        ? String(body.category || 'CONTRACT').toUpperCase()
        : 'CONTRACT';
      const contentHtml = String(body.contentHtml || '').trim();
      if (!contentHtml) {
        return json(400, { error: 'Agreement document content is required.' });
      }

      const agreementRef = adminDb.collection('agreements').doc();
      const versionSnap = createAgreementVersionSnapshot(
        {
          title,
          category,
          status: 'SHARED',
          contentHtml,
          effectiveDate: String(body.effectiveDate || nowIso.slice(0, 10)),
          versionSummary: 'Sent to student for review and electronic signature',
        },
        { uid: admin.uid, name: admin.name }
      );

      const agreementPayload = {
        title,
        category,
        status: 'SHARED',
        recipientType: 'STUDENT',
        recipientId: firebaseUid,
        recipientSchoolId: '',
        recipientName: studentName,
        recipientEmail: studentEmail,
        studentRequestId,
        contentHtml,
        effectiveDate: String(body.effectiveDate || nowIso.slice(0, 10)),
        expiryDate: String(body.expiryDate || ''),
        attachmentUrl: '',
        versions: [versionSnap],
        currentVersion: 1,
        signedSnapshots: [],
        auditLog: [
          {
            action: 'CREATED_SHARED',
            actorId: admin.uid,
            actorName: admin.name,
            actorRole: admin.role,
            note: 'Sent from Individual Student Onboarding Review',
            timestamp: nowIso,
          },
        ],
        createdBy: admin.uid,
        createdByName: admin.name,
        createdAt: nowIso,
        updatedBy: admin.uid,
        updatedByName: admin.name,
        updatedAt: nowIso,
      };

      await agreementRef.set(agreementPayload);

      await syncIndividualStudentOnboardingAcrossDocs({
        firebaseUid,
        studentDocId,
        studentRequestId,
        patch: {
          agreementStatus: 'sent',
          latestAgreementId: agreementRef.id,
          latestAgreementTitle: title,
        },
      });

      await adminDb.collection('notifications').add({
        recipientId: firebaseUid,
        type: 'agreement_published',
        title: `New Agreement Ready to Sign: ${title}`,
        message: 'Jaystarbliss Studios has sent an official agreement for your review and electronic signature.',
        actionPath: '/portal/student/agreements',
        link: '/portal/student/agreements',
        createdAt: FieldValue.serverTimestamp(),
        timestamp: FieldValue.serverTimestamp(),
        read: false,
      });

      return json(200, { ok: true, agreementId: agreementRef.id, agreementStatus: 'sent' });
    }

    if (action === 'APPROVE_AND_ASSIGN') {
      const approvedProgramTitle = String(body.approvedProgramTitle || '').trim();
      const approvedProgramId = String(body.approvedProgramId || '').trim() || `prog_${studentRequestId.slice(0, 12)}`;
      const approvedProgramDescription = String(body.approvedProgramDescription || '').trim();
      const approvedFee = Number(body.approvedFee);
      const billingCycle = ['monthly', 'termly', 'cohort', 'one_time'].includes(
        String(body.billingCycle || '').toLowerCase()
      )
        ? String(body.billingCycle).toLowerCase()
        : 'termly';
      const durationWeeks = Math.max(1, Math.min(52, Number(body.durationWeeks || 12)));
      const paymentTerms = String(body.paymentTerms || 'Full payment prior to programme start').trim();
      const invoiceDueDate = String(body.invoiceDueDate || '').trim();
      const allowDepositAccess = body.allowDepositAccess === true;
      const depositAmount = allowDepositAccess ? Math.max(0, Number(body.depositAmount || 0)) : 0;
      const adminNotes = String(body.adminNotes || '').trim();
      const sendAgreementNow = body.sendAgreementNow === true;

      if (!approvedProgramTitle) {
        return json(400, { error: 'Approved programme title is required.' });
      }
      if (!Number.isFinite(approvedFee) || approvedFee < 100) {
        return json(400, { error: 'Enter a valid approved programme fee (minimum ₦100).' });
      }
      if (allowDepositAccess && (depositAmount < 100 || depositAmount >= approvedFee)) {
        return json(400, { error: 'Deposit amount must be at least ₦100 and less than the full approved fee.' });
      }

      // Deterministic single onboarding invoice enrollment — never duplicates enrollments on re-save
      const enrollmentId = `ind_onboard_${studentRequestId}`;
      const enrollmentRef = adminDb.collection('programme_enrollments').doc(enrollmentId);
      const existingEnrSnap = await enrollmentRef.get();
      const existingEnr = existingEnrSnap.exists ? existingEnrSnap.data() || {} : {};
      const existingPaid = Math.max(0, Number(existingEnr.amountPaid || 0));
      const remainingBalance = Math.max(0, approvedFee - existingPaid);
      const alreadyFullyPaid = existingPaid >= approvedFee && approvedFee > 0;
      const invoiceReference =
        String(existingEnr.invoiceReference || '').trim() ||
        `JBS-INV-${studentRequestId.slice(-6).toUpperCase()}`;

      await enrollmentRef.set(
        {
          id: enrollmentId,
          studentUid: firebaseUid,
          studentDocId,
          studentRequestId,
          studentName,
          studentEmail,
          studentRegistrationType: 'individual',
          billingResponsibility: 'STUDENT_SELF_FUNDED',
          onboardingInvoice: true,
          programId: approvedProgramId,
          programSlug: approvedProgramId,
          programTitle: approvedProgramTitle,
          programDescription: approvedProgramDescription,
          approvedFee,
          amountPaid: existingPaid,
          remainingBalance,
          billingCycle,
          durationWeeks,
          paymentTerms,
          invoiceReference,
          invoiceDueDate: invoiceDueDate || null,
          allowDepositAccess,
          depositAmount,
          deliveryOption: String(body.deliveryOption || 'PUBLIC_GROUP'),
          enrollmentStatus: alreadyFullyPaid ? 'ACTIVE' : 'APPROVED_AWAITING_PAYMENT',
          paymentStatus: alreadyFullyPaid ? 'PAID' : existingPaid > 0 ? 'PARTIALLY_PAID' : 'UNPAID',
          adminNotes,
          approvedByUid: admin.uid,
          approvedByName: admin.name,
          approvedAt: existingEnr.approvedAt || nowIso,
          createdAt: existingEnr.createdAt || FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      let sentAgreementId: string | null = null;
      let nextAgreementStatusPatch: Record<string, any> = {};

      if (sendAgreementNow) {
        const agreementTitle =
          String(body.agreementTitle || '').trim() ||
          `${approvedProgramTitle} — Student Enrolment Agreement`;
        const agreementHtml =
          String(body.agreementContentHtml || '').trim() ||
          buildDefaultStudentAgreementHtml({
            studentName,
            studentEmail,
            programTitle: approvedProgramTitle,
            programDescription: approvedProgramDescription,
            approvedFee,
            paymentTerms,
            invoiceDueDate,
          });

        const agreementRef = adminDb.collection('agreements').doc();
        const versionSnap = createAgreementVersionSnapshot(
          {
            title: agreementTitle,
            category: 'CONTRACT',
            status: 'SHARED',
            contentHtml: agreementHtml,
            effectiveDate: nowIso.slice(0, 10),
            versionSummary: 'Issued upon individual student application approval',
          },
          { uid: admin.uid, name: admin.name }
        );

        await agreementRef.set({
          title: agreementTitle,
          category: 'CONTRACT',
          status: 'SHARED',
          recipientType: 'STUDENT',
          recipientId: firebaseUid,
          recipientSchoolId: '',
          recipientName: studentName,
          recipientEmail: studentEmail,
          studentRequestId,
          contentHtml: agreementHtml,
          effectiveDate: nowIso.slice(0, 10),
          expiryDate: invoiceDueDate || '',
          attachmentUrl: '',
          versions: [versionSnap],
          currentVersion: 1,
          signedSnapshots: [],
          auditLog: [
            {
              action: 'CREATED_SHARED',
              actorId: admin.uid,
              actorName: admin.name,
              actorRole: admin.role,
              note: 'Issued alongside programme approval',
              timestamp: nowIso,
            },
          ],
          createdBy: admin.uid,
          createdByName: admin.name,
          createdAt: nowIso,
          updatedBy: admin.uid,
          updatedByName: admin.name,
          updatedAt: nowIso,
        });

        sentAgreementId = agreementRef.id;
        nextAgreementStatusPatch = {
          agreementStatus: 'sent',
          latestAgreementId: agreementRef.id,
          latestAgreementTitle: agreementTitle,
        };
      }

      // Update EXISTING student account records in-place — NEVER duplicate student docs or overwrite password
      await syncIndividualStudentOnboardingAcrossDocs({
        firebaseUid,
        studentDocId,
        studentRequestId,
        patch: {
          applicationStatus: 'approved',
          approvedProgramId,
          approvedProgramTitle,
          approvedProgramDescription,
          approvedFee,
          amountPaid: existingPaid,
          remainingBalance,
          billingCycle,
          paymentTerms,
          invoiceIssued: true,
          invoiceReference,
          invoiceDueDate: invoiceDueDate || null,
          approvedEnrollmentId: enrollmentId,
          paymentStatus: alreadyFullyPaid ? 'paid' : 'due',
          // Portal access remains restricted until payment is verified!
          portalAccessStatus: alreadyFullyPaid ? 'active' : 'restricted',
          adminNotes,
          approvedByUid: admin.uid,
          approvedByName: admin.name,
          approvedAt: nowIso,
          ...nextAgreementStatusPatch,
        },
        requestStatus: 'approved',
      });

      await adminDb.collection('notifications').add({
        recipientId: firebaseUid,
        type: 'application_approved',
        title: `Application Approved — ${approvedProgramTitle}`,
        message: sendAgreementNow
          ? `Your application has been approved for ${approvedProgramTitle} (₦${approvedFee.toLocaleString('en-NG')}). Please sign your agreement in Agreements & Documents, then complete payment in your Billing Center.`
          : `Your application has been approved for ${approvedProgramTitle} (₦${approvedFee.toLocaleString('en-NG')}). Check Agreements & Documents and your Billing Center for next steps.`,
        actionPath: sendAgreementNow ? '/portal/student/agreements' : '/portal/student/payments',
        link: sendAgreementNow ? '/portal/student/agreements' : '/portal/student/payments',
        createdAt: FieldValue.serverTimestamp(),
        timestamp: FieldValue.serverTimestamp(),
        read: false,
      });

      return json(200, {
        ok: true,
        enrollmentId,
        invoiceReference,
        sentAgreementId,
        applicationStatus: 'approved',
      });
    }

    return json(400, { error: `Unsupported action: ${action}` });
  } catch (err: any) {
    if (err instanceof Error && err.message === 'AUTH') {
      return json(401, { error: 'Authentication required.' });
    }
    if (err instanceof Error && err.message === 'FORBIDDEN') {
      return json(403, { error: 'Administrator permission required.' });
    }
    console.error('[individual-student-admin] Error:', err);
    return json(500, { error: err?.message || 'Unable to process individual student onboarding action.' });
  }
};
