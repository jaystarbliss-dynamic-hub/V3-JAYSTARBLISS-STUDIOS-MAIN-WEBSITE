import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Mail, Phone, MapPin, ExternalLink, Globe, ShieldCheck, Loader2 } from 'lucide-react';
import { fetchCachedPublicSetting } from '../../lib/publicSettingsClient';
import { JaystarblissIcon } from '../common/JaystarblissLogo';
import { useToast } from '../../contexts/ToastContext';
import { useCookieConsent } from '../../contexts/CookieConsentContext';
import { submitNewsletterSubscription } from '../../lib/legalConsent';
import { CANONICAL_LEGAL_IDENTITY } from '../../lib/legalDocuments';

const Footer: React.FC = () => {
  const { toast } = useToast();
  const { openPreferences } = useCookieConsent();
  const [email, setEmail] = useState('');
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [subscribing, setSubscribing] = useState(false);
  const [settings, setSettings] = useState({
    companyName: CANONICAL_LEGAL_IDENTITY.brandName,
    contactEmail: CANONICAL_LEGAL_IDENTITY.supportEmail,
    privacyEmail: CANONICAL_LEGAL_IDENTITY.privacyEmail,
    contactPhone: CANONICAL_LEGAL_IDENTITY.phonePrimary,
    secondaryPhone: CANONICAL_LEGAL_IDENTITY.phoneSecondary,
    googleBusinessUrl: 'https://share.google/mqVU8pAgKEDjOfGHe',
    address: CANONICAL_LEGAL_IDENTITY.address,
    twitter: '#',
    linkedin: '#',
    instagram: '#'
  });

  useEffect(() => {
    let isMounted = true;
    const fetchSettings = async () => {
      try {
        const data = await fetchCachedPublicSetting('global');
        if (data && isMounted) {
          setSettings(prev => ({ ...prev, ...data }));
        }
      } catch (error) {
        console.warn("Notice: Using default settings configuration:", error);
      }
    };
    fetchSettings();
    return () => { isMounted = false; };
  }, []);

  const handleSubscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    if (!marketingOptIn) {
      toast.error('Please tick the box to confirm you want to receive newsletter updates.');
      return;
    }
    setSubscribing(true);
    try {
      const result = await submitNewsletterSubscription({
        email,
        marketingOptInAccepted: true,
        source: 'footer_newsletter',
      });
      setEmail('');
      setMarketingOptIn(false);
      toast.success(result.message);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Could not complete your newsletter subscription right now. Please try again.'
      );
    } finally {
      setSubscribing(false);
    }
  };

  return (
    <footer className="bg-brand-slate pt-20 pb-10 border-t border-slate-800 relative z-50">
      <div className="container mx-auto px-4 md:px-8 max-w-7xl">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-12 lg:gap-8 mb-16">
          
          {/* Column 1: Brand & Socials (Span 4) */}
          <div className="lg:col-span-4 pr-0 lg:pr-8">
            <Link to="/" className="inline-block mb-6">
              <span className="text-2xl font-black text-white tracking-tight flex items-center gap-2.5">
                <JaystarblissIcon className="w-8 h-8" />
                JAYSTARBLISS STUDIOS
              </span>
            </Link>
            <p className="text-gray-400 mb-8 font-medium leading-relaxed">
              Digital Literacy for all ages—building a lasting digital foundation for kids and adults worldwide, specializing in young learners. Headquartered in Lagos, Nigeria.
            </p>
            <div className="flex items-center gap-3">
              <a href={settings.twitter || '#'} target="_blank" rel="noopener noreferrer" className="w-10 h-10 rounded-full bg-slate-800 flex items-center justify-center text-gray-400 hover:bg-brand-red hover:text-white transition-all">
                <span className="text-xs font-bold">X</span>
              </a>
              <a href={settings.instagram || '#'} target="_blank" rel="noopener noreferrer" className="w-10 h-10 rounded-full bg-slate-800 flex items-center justify-center text-gray-400 hover:bg-brand-red hover:text-white transition-all">
                <span className="text-xs font-bold">IG</span>
              </a>
              <a href={settings.linkedin || '#'} target="_blank" rel="noopener noreferrer" className="w-10 h-10 rounded-full bg-slate-800 flex items-center justify-center text-gray-400 hover:bg-brand-red hover:text-white transition-all">
                <span className="text-xs font-bold">IN</span>
              </a>
              <a 
                href={settings.googleBusinessUrl || 'https://share.google/mqVU8pAgKEDjOfGHe'} 
                target="_blank" 
                rel="noopener noreferrer" 
                className="px-3 h-10 rounded-full bg-slate-800 flex items-center gap-1.5 text-gray-300 hover:bg-brand-red hover:text-white transition-all text-xs font-bold"
                title="View Google Business Profile"
              >
                <Globe size={14} />
                <span>Google</span>
              </a>
            </div>
          </div>

          {/* Column 2: Quick Links (Span 2) */}
          <div className="lg:col-span-2">
            <h3 className="text-white font-bold mb-6 tracking-wide uppercase text-sm">Navigation</h3>
            <ul className="space-y-4">
              <li><Link to="/about" className="text-gray-400 hover:text-brand-red transition-colors font-medium">About Us</Link></li>
              <li><Link to="/programs" className="text-gray-400 hover:text-brand-red transition-colors font-medium">Programs</Link></li>
              <li><Link to="/services" className="text-gray-400 hover:text-brand-red transition-colors font-medium">Services</Link></li>
              <li><Link to="/portfolio" className="text-gray-400 hover:text-brand-red transition-colors font-medium">Our Projects</Link></li>
              <li><Link to="/coding-game" className="text-gray-400 hover:text-brand-red transition-colors font-medium">Coding Game</Link></li>
              <li><Link to="/school-partnership" className="text-gray-400 hover:text-brand-red transition-colors font-medium">School Partnerships</Link></li>
            </ul>
          </div>

          {/* Column 3: Resources & Legal (Span 2) */}
          <div className="lg:col-span-2">
            <h3 className="text-white font-bold mb-6 tracking-wide uppercase text-sm">Resources</h3>
            <ul className="space-y-4">
              <li><Link to="/tutors" className="text-gray-400 hover:text-brand-red transition-colors font-medium">Find a Mentor</Link></li>
              <li><Link to="/help" className="text-gray-400 hover:text-brand-red transition-colors font-medium">Help Centre</Link></li>
              <li><Link to="/resources" className="text-gray-400 hover:text-brand-red transition-colors font-medium">Resource Center</Link></li>
              <li><Link to="/blog" className="text-gray-400 hover:text-brand-red transition-colors font-medium">Blog</Link></li>
              <li><Link to="/faq" className="text-gray-400 hover:text-brand-red transition-colors font-medium">FAQ</Link></li>
              <li><Link to="/contact" className="text-gray-400 hover:text-brand-red transition-colors font-medium">Contact</Link></li>
              <li><Link to="/privacy-request" className="text-gray-400 hover:text-brand-red transition-colors font-medium">Privacy Request</Link></li>
            </ul>
          </div>

          {/* Column 4: Newsletter & Contact (Span 4) */}
          <div className="lg:col-span-4">
            <h3 className="text-white font-bold mb-6 tracking-wide uppercase text-sm">Stay Updated</h3>
            <p className="text-gray-400 mb-4 font-medium text-sm">
              Subscribe to our newsletter for programme openings and technology learning insights.
            </p>
            <form onSubmit={handleSubscribe} className="mb-8 space-y-3">
              <div className="flex gap-2">
                <input 
                  type="email" 
                  placeholder="Enter your email" 
                  className="bg-slate-800 text-white px-4 py-3 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-red flex-grow border border-slate-700 text-sm"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
                <button
                  type="submit"
                  disabled={subscribing}
                  className="bg-brand-red hover:bg-red-700 disabled:opacity-60 text-white px-5 py-3 rounded-lg font-bold transition-colors text-sm inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {subscribing ? <Loader2 size={15} className="animate-spin" /> : 'Join'}
                </button>
              </div>
              <label className="flex items-start gap-2.5 text-xs text-gray-400 leading-relaxed cursor-pointer">
                <input
                  type="checkbox"
                  checked={marketingOptIn}
                  onChange={(e) => setMarketingOptIn(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-600 accent-[#B91C1C] shrink-0 cursor-pointer"
                />
                <span>
                  I opt in to receive Jaystarbliss Studios newsletters under the{' '}
                  <Link to="/privacy-policy" className="text-gray-200 underline hover:text-white">
                    Privacy Policy
                  </Link>
                  .{' '}
                  <Link to="/unsubscribe" className="text-gray-300 underline hover:text-white">
                    Unsubscribe anytime
                  </Link>
                  .
                </span>
              </label>
            </form>
            
            <div className="space-y-3">
              <a href={`mailto:${settings.contactEmail}`} className="flex items-center gap-3 text-gray-400 hover:text-white transition-colors">
                <Mail size={16} className="text-brand-red shrink-0" />
                <span className="font-medium text-sm break-all">{settings.contactEmail}</span>
              </a>
              <a href={`mailto:${settings.privacyEmail || CANONICAL_LEGAL_IDENTITY.privacyEmail}`} className="flex items-center gap-3 text-gray-400 hover:text-white transition-colors">
                <ShieldCheck size={16} className="text-brand-red shrink-0" />
                <span className="font-medium text-sm break-all">
                  Privacy Desk: {settings.privacyEmail || CANONICAL_LEGAL_IDENTITY.privacyEmail}
                </span>
              </a>
              <div className="flex flex-col gap-1.5">
                <a href="tel:+2349136518194" className="flex items-center gap-3 text-gray-400 hover:text-white transition-colors">
                  <Phone size={16} className="text-brand-red shrink-0" />
                  <span className="font-medium text-sm">{settings.contactPhone}</span>
                </a>
                <a href="tel:+2349130529010" className="flex items-center gap-3 text-gray-400 hover:text-white transition-colors pl-7">
                  <span className="font-medium text-sm">{settings.secondaryPhone}</span>
                </a>
              </div>
              <div className="flex items-center gap-3 text-gray-400">
                <MapPin size={16} className="text-brand-red shrink-0" />
                <span className="font-medium text-sm">{settings.address}</span>
              </div>
              <a 
                href={settings.googleBusinessUrl || 'https://share.google/mqVU8pAgKEDjOfGHe'}
                target="_blank" 
                rel="noopener noreferrer" 
                className="flex items-center gap-2 text-xs font-semibold text-cyan-400 hover:text-cyan-300 transition-colors pt-1"
              >
                <span>Google Business Profile Details</span>
                <ExternalLink size={13} />
              </a>
            </div>
          </div>
        </div>

        <div className="pt-8 border-t border-slate-800 flex flex-col lg:flex-row justify-between items-center gap-4">
          <p className="text-gray-400 font-medium text-sm text-center lg:text-left">
            &copy; {new Date().getFullYear()} {settings.companyName}. All rights reserved.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm font-medium">
            <Link to="/privacy-policy" className="text-gray-400 hover:text-white transition-colors">
              Privacy Policy
            </Link>
            <Link to="/terms-of-service" className="text-gray-400 hover:text-white transition-colors">
              Terms of Service
            </Link>
            <Link to="/cookie-policy" className="text-gray-400 hover:text-white transition-colors">
              Cookie Policy
            </Link>
            <Link to="/refund-policy" className="text-gray-400 hover:text-white transition-colors">
              Refund Policy
            </Link>
            <Link to="/privacy-request" className="text-gray-400 hover:text-white transition-colors">
              Privacy Request
            </Link>
            <button
              type="button"
              onClick={openPreferences}
              className="text-gray-400 hover:text-white transition-colors cursor-pointer"
            >
              Cookie Preferences
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;

