import React, { useState } from 'react';
import { Check, Copy, KeyRound, Loader2, Mail, ShieldAlert, X } from 'lucide-react';
import {
  issueParentTemporaryPassword,
  sendParentResetLinkEmail,
  type IssuedParentTempCredential,
} from '../../../lib/parentTempAccess';
import { useToast } from '../../../contexts/ToastContext';

interface ParentTempAccessModalProps {
  open: boolean;
  parentId: string;
  parentName: string;
  parentEmail: string;
  onClose: () => void;
}

export const ParentTempAccessModal: React.FC<ParentTempAccessModalProps> = ({
  open,
  parentId,
  parentName,
  parentEmail,
  onClose,
}) => {
  const { toast } = useToast();
  const [issuing, setIssuing] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [credential, setCredential] = useState<IssuedParentTempCredential | null>(null);
  const [copied, setCopied] = useState(false);
  const [resetSentMessage, setResetSentMessage] = useState('');

  if (!open) return null;

  const hasValidEmail = Boolean(parentEmail && parentEmail.includes('@'));

  const handleIssue = async () => {
    if (!hasValidEmail) {
      toast('This parent account has no valid email address on file.', 'error');
      return;
    }
    setIssuing(true);
    setCopied(false);
    try {
      const issued = await issueParentTemporaryPassword({
        parentId,
        email: parentEmail,
        parentName,
      });
      setCredential(issued);
      toast(`Temporary access password issued for ${parentName}.`, 'success');
    } catch (err: any) {
      toast(err?.message || 'Unable to issue temporary access password.', 'error');
    } finally {
      setIssuing(false);
    }
  };

  const handleSendResetLink = async () => {
    if (!hasValidEmail) {
      toast('This parent account has no valid email address on file.', 'error');
      return;
    }
    setSendingReset(true);
    setResetSentMessage('');
    try {
      const msg = await sendParentResetLinkEmail(parentEmail);
      setResetSentMessage(msg);
      toast(msg, 'success');
    } catch (err: any) {
      toast(err?.message || 'Unable to send password reset email.', 'error');
    } finally {
      setSendingReset(false);
    }
  };

  const handleCopy = () => {
    if (!credential?.temporaryPassword) return;
    void navigator.clipboard.writeText(credential.temporaryPassword).then(() => {
      setCopied(true);
      toast('Temporary password copied to clipboard.', 'success');
      window.setTimeout(() => setCopied(false), 2500);
    });
  };

  const handleClose = () => {
    setCredential(null);
    setCopied(false);
    setResetSentMessage('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="parent-temp-access-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0D111A] overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-[#F8FAFC] px-5 py-4 dark:border-slate-800 dark:bg-slate-900/70">
          <div className="min-w-0">
            <h3
              id="parent-temp-access-title"
              className="text-sm font-semibold text-[#1E293B] dark:text-white flex items-center gap-2"
            >
              <KeyRound size={15} className="text-[#B91C1C] shrink-0" />
              Temporary Parent Portal Access
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
              {parentName} · {parentEmail || 'No email on file'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close modal"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs">
          {!hasValidEmail ? (
            <div className="rounded-lg border border-red-200 bg-red-50/70 p-3 text-[#B91C1C] dark:border-red-900/60 dark:bg-red-950/20 dark:text-red-300 flex items-start gap-2">
              <ShieldAlert size={15} className="shrink-0 mt-0.5" />
              <span>
                Add a valid email address to this parent&apos;s profile before issuing temporary access credentials or a password reset link.
              </span>
            </div>
          ) : credential ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3.5 dark:border-slate-800 dark:bg-slate-900/60 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    One-time temporary password
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Expires in 72 hours
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950">
                  <code className="font-mono text-sm font-semibold tracking-wide text-[#1E293B] dark:text-white select-all">
                    {credential.temporaryPassword}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-[#1E293B] hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:hover:bg-slate-700 cursor-pointer shrink-0"
                  >
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  Share this code privately with the parent. They sign in at <span className="font-mono text-slate-700 dark:text-slate-200">/portal</span> using{' '}
                  <span className="font-medium text-slate-700 dark:text-slate-200">{credential.email}</span> and will be prompted to set a new personal password immediately.
                </p>
              </div>

              {!credential.authPasswordUpdated && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-300 space-y-2">
                  <p>
                    The live authentication server was not reachable from this preview, so only the hashed recovery record was saved in Firestore. For an existing parent account, also send a reset email link below so they can set a new password right away.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleSendResetLink()}
                    disabled={sendingReset}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-white cursor-pointer disabled:opacity-60"
                  >
                    {sendingReset ? <Loader2 size={13} className="animate-spin" /> : <Mail size={13} />}
                    Send Password Reset Link Email
                  </button>
                </div>
              )}

              {resetSentMessage && (
                <p className="text-[11px] text-slate-600 dark:text-slate-300">{resetSentMessage}</p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                Issue a 72-hour single-use temporary password so this parent can sign back into their dashboard at <span className="font-mono">/portal</span> if they forgot their password. They will be required to choose a new password upon sign-in.
              </p>
              <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                Only a cryptographic hash is stored in the database. The temporary password is shown once on screen and logged in the admin audit trail.
              </div>
              {resetSentMessage && (
                <p className="text-[11px] font-medium text-[#1E293B] dark:text-slate-200">
                  {resetSentMessage}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-[#F8FAFC] px-5 py-3 dark:border-slate-800 dark:bg-slate-900/60">
          {hasValidEmail && !credential ? (
            <button
              type="button"
              onClick={() => void handleSendResetLink()}
              disabled={sendingReset || issuing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-60"
            >
              {sendingReset ? <Loader2 size={13} className="animate-spin" /> : <Mail size={13} />}
              Email Reset Link
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleClose}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              {credential ? 'Done' : 'Cancel'}
            </button>
            {hasValidEmail && (
              <button
                type="button"
                onClick={() => void handleIssue()}
                disabled={issuing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E293B] hover:bg-slate-800 dark:bg-[#B91C1C] dark:hover:bg-red-700 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {issuing ? <Loader2 size={13} className="animate-spin" /> : <KeyRound size={13} />}
                {credential ? 'Regenerate Password' : 'Issue Temporary Password'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ParentTempAccessModal;
