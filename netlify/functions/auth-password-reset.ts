import type { Handler } from '@netlify/functions';
import { applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import { requestBrandedPasswordReset } from '../../api/_lib/password-reset-service';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    ...corsHeaders,
  },
  body: JSON.stringify(body),
});

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: corsHeaders,
      body: '',
    };
  }

  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method Not Allowed' });
  }

  try {
    const body = JSON.parse(event.body || '{}');
    const rawEmail = String(body.email || body.identifier || '').trim().toLowerCase();
    const requesterIp =
      String(
        event.headers['x-nf-client-connection-ip'] ||
          event.headers['x-forwarded-for'] ||
          event.headers['client-ip'] ||
          ''
      ).trim() || null;

    const result = await requestBrandedPasswordReset({
      email: rawEmail,
      requesterIp,
    });

    return json(result.httpStatus, {
      success: result.ok,
      accepted: result.accepted,
      fallback: result.fallback,
      rateLimited: result.rateLimited || false,
      retryAfterSeconds: result.retryAfterSeconds,
      message: result.message,
      ...(result.ok ? {} : { error: result.message }),
    });
  } catch (error: any) {
    console.error('[Password Reset] Unexpected error:', error?.message || error);
    return json(503, {
      success: false,
      fallback: true,
      error: 'Unable to process password reset right now. Please try again shortly.',
    });
  }
};
