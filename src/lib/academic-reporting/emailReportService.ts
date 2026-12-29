import { auth } from '../firebase';
import type { AcademicPerformanceReportSnapshot } from './types';
import { createOfficialPerformanceReportPdfBytes } from './officialPerformancePdfGenerator';

const MAX_INLINE_PDF_BYTES = 4.5 * 1024 * 1024; // stay safely under 5 MB Resend limit

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export interface AcademicReportEmailResult {
  success: boolean;
  acceptedCount: number;
  deferredCount?: number;
  totalRecipients: number;
  attachedPdf: boolean;
  skippedNoEmail?: boolean;
  message: string;
}

/**
 * Emails an officially ISSUED academic performance report via Resend
 * (`/.netlify/functions/send-academic-report-email`).
 *
 * Link-first delivery is the default (no inline PDF attachment unless explicitly opted in),
 * conserving Resend bandwidth and ensuring fast, reliable inbox delivery.
 */
export async function emailOfficialAcademicReport(
  snapshot: AcademicPerformanceReportSnapshot,
  options: {
    recipientMode?: 'auto' | 'parent' | 'student' | 'school' | 'all';
    includePdfAttachment?: boolean;
  } = {}
): Promise<AcademicReportEmailResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in again before emailing an academic performance report.');
  }
  if (snapshot.status !== 'ISSUED') {
    throw new Error('Only officially ISSUED reports may be emailed.');
  }

  let pdfAttachment: { filename: string; content: string; contentType: string } | undefined;
  if (options.includePdfAttachment === true) {
    try {
      const pdfBytes = await createOfficialPerformanceReportPdfBytes(snapshot);
      if (pdfBytes.byteLength > 0 && pdfBytes.byteLength <= MAX_INLINE_PDF_BYTES) {
        const safeRef = String(snapshot.reportRef || snapshot.id).replace(/[^a-zA-Z0-9_-]/g, '_');
        const safeStudent = String(snapshot.studentName || 'Learner')
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .replace(/_+/g, '_')
          .slice(0, 40);
        pdfAttachment = {
          filename: `${safeRef}_${safeStudent}.pdf`,
          content: uint8ArrayToBase64(pdfBytes),
          contentType: 'application/pdf',
        };
      }
    } catch (pdfErr) {
      // Fall back gracefully to sending the verified portal link without blocking delivery
      console.warn('[emailOfficialAcademicReport] PDF generation skipped, sending portal link:', pdfErr);
    }
  }

  const token = await user.getIdToken();
  const res = await fetch('/.netlify/functions/send-academic-report-email', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      reportId: snapshot.id,
      sourceCollection: 'academicPerformanceReports',
      recipientMode: options.recipientMode || 'auto',
      ...(pdfAttachment ? { pdfAttachment } : {}),
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data?.error || data?.message || 'Could not send academic report email.');
  }

  return {
    success: true,
    acceptedCount: Number(data.acceptedCount || 0),
    deferredCount: Number(data.deferredCount || 0),
    totalRecipients: Number(data.totalRecipients || 0),
    attachedPdf: Boolean(data.attachedPdf),
    message: data.message || 'Official report email accepted by Resend.',
  };
}

/**
 * Automatically dispatches the official branded academic report email on publication
 * (`ISSUED` for `academicPerformanceReports`, `SENT` for `tutorProgressReports`).
 *
 * - Never sends on draft saves or auto-saves (enforced both here and server-side).
 * - Link-first delivery (never attaches inline PDFs by default).
 * - Versioned idempotency prevents duplicate sends for the same report version.
 * - Non-blocking: report publication succeeds even if email is deferred or unavailable.
 */
export async function triggerAutomaticAcademicReportEmail(params: {
  reportId: string;
  sourceCollection?: 'academicPerformanceReports' | 'tutorProgressReports';
  recipientMode?: 'auto' | 'parent' | 'student' | 'school' | 'all';
  recipientScope?: string;
}): Promise<AcademicReportEmailResult | null> {
  try {
    const user = auth.currentUser;
    if (!user || !params.reportId) return null;
    const token = await user.getIdToken();
    const res = await fetch('/.netlify/functions/send-academic-report-email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        reportId: params.reportId,
        sourceCollection: params.sourceCollection || 'academicPerformanceReports',
        recipientMode: params.recipientMode || 'auto',
        recipientScope: params.recipientScope || undefined,
        automatic: true,
      }),
    });

    const data = await res.json().catch(() => ({}));
    return {
      success: Boolean(res.ok && data.success),
      acceptedCount: Number(data.acceptedCount || 0),
      deferredCount: Number(data.deferredCount || 0),
      totalRecipients: Number(data.totalRecipients || 0),
      attachedPdf: false,
      skippedNoEmail: Boolean(data.skippedNoEmail),
      message: data.message || data.error || '',
    };
  } catch (err) {
    console.warn('[triggerAutomaticAcademicReportEmail] Non-blocking email dispatch failed:', err);
    return null;
  }
}
