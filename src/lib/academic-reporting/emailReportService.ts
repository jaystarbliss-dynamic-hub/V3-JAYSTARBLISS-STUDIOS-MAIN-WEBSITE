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
  totalRecipients: number;
  attachedPdf: boolean;
  message: string;
}

/**
 * Emails an officially ISSUED academic performance report via Resend
 * (`/.netlify/functions/send-academic-report-email`), optionally attaching
 * the verified official PDF when within safe email attachment size limits.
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
  if (options.includePdfAttachment !== false) {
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
    totalRecipients: Number(data.totalRecipients || 0),
    attachedPdf: Boolean(data.attachedPdf),
    message: data.message || 'Official report email accepted by Resend.',
  };
}
