import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';

export type FormPrivacyNoticeVariant =
  | 'contact'
  | 'project'
  | 'tutor'
  | 'school'
  | 'checkout';

interface FormPrivacyNoticeProps {
  variant: FormPrivacyNoticeVariant;
  className?: string;
}

const COPY: Record<
  FormPrivacyNoticeVariant,
  {
    prefix: string;
    showTerms?: boolean;
    showRefund?: boolean;
    suffix: string;
  }
> = {
  contact: {
    prefix:
      'We use the contact details you submit strictly to respond to your enquiry under the NDPA 2023 and retain general enquiry records for up to 12 months. Review our ',
    suffix: ' or submit a data rights request anytime.',
  },
  project: {
    prefix:
      'Project briefs and contact information are used solely to scope your request and prepare a proposal under our ',
    showTerms: true,
    suffix: ' We never sell client brief details.',
  },
  tutor: {
    prefix:
      'Applicant credentials and CVs are processed strictly for tutor recruitment and safeguarding checks, and unsuccessful applications are deleted or anonymised within 12 months unless you opt in to our talent pool. See our ',
    suffix: ' for details.',
  },
  school: {
    prefix:
      'Institutional administrator details are processed to verify your school partnership account and prepare your School Data Processing & Partnership terms under our ',
    showTerms: true,
    suffix: ' Partner schools act as co-controllers/controllers for their enrolled learner rosters.',
  },
  checkout: {
    prefix:
      'Payments are processed securely via Paystack and verified server-side. Eligible tuition payments qualify for a 100% refund up to 7 days before programme start under our ',
    showTerms: true,
    showRefund: true,
    suffix: '',
  },
};

const FormPrivacyNotice: React.FC<FormPrivacyNoticeProps> = ({ variant, className = '' }) => {
  const config = COPY[variant];
  return (
    <div
      className={`rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/90 dark:bg-zinc-900/70 px-4 py-3 text-xs leading-relaxed text-slate-600 dark:text-zinc-400 flex items-start gap-2.5 ${className}`}
    >
      <ShieldCheck className="w-4 h-4 text-brand-red shrink-0 mt-0.5" />
      <p>
        {config.prefix}
        {config.showRefund && (
          <>
            <Link
              to="/refund-policy"
              target="_blank"
              rel="noopener noreferrer"
              className="text-brand-red font-semibold hover:underline"
            >
              Refund &amp; Cancellation Policy
            </Link>
            {', '}
          </>
        )}
        {config.showTerms && (
          <>
            <Link
              to="/terms-of-service"
              target="_blank"
              rel="noopener noreferrer"
              className="text-brand-red font-semibold hover:underline"
            >
              Terms of Service
            </Link>
            {' and '}
          </>
        )}
        <Link
          to="/privacy-policy"
          target="_blank"
          rel="noopener noreferrer"
          className="text-brand-red font-semibold hover:underline"
        >
          Privacy Policy
        </Link>
        {config.suffix}
      </p>
    </div>
  );
};

export default FormPrivacyNotice;
