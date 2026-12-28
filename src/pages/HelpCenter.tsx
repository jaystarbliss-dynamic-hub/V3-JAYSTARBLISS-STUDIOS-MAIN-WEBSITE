import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  Compass,
  CreditCard,
  FileText,
  HelpCircle,
  LifeBuoy,
  Mail,
  Search,
  ShieldCheck,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import MainLayout from '../components/layout/MainLayout';
import SEO from '../components/ui/SEO';
import {
  HELP_CATEGORY_LABELS,
  OFFICIAL_ORGANISATION_INFO,
  buildOfficialFaqs,
  buildOfficialHelpArticles,
} from '../lib/aiKnowledge/officialRegistry';
import { buildStaticSearchIndex, searchStaticDocuments } from '../lib/aiKnowledge/search';
import type { HelpCategoryId, StaticSearchDocument } from '../lib/aiKnowledge/types';

const QUICK_QUERIES = [
  'How to register',
  'Cannot log in',
  'Find my dashboard',
  'Email already exists',
  'Payment confirmation',
  'Available programmes',
];

const CATEGORY_ORDER: Array<{ id: 'all' | HelpCategoryId; label: string }> = [
  { id: 'all', label: 'All Topics' },
  { id: 'navigation', label: HELP_CATEGORY_LABELS.navigation },
  { id: 'registration-accounts', label: HELP_CATEGORY_LABELS['registration-accounts'] },
  { id: 'dashboards', label: HELP_CATEGORY_LABELS.dashboards },
  { id: 'enrolment', label: HELP_CATEGORY_LABELS.enrolment },
  { id: 'features', label: HELP_CATEGORY_LABELS.features },
  { id: 'payments-billing', label: HELP_CATEGORY_LABELS['payments-billing'] },
  { id: 'troubleshooting', label: HELP_CATEGORY_LABELS.troubleshooting },
  { id: 'policies-support', label: HELP_CATEGORY_LABELS['policies-support'] },
];

const HelpCenter: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = searchParams.get('q') || '';
  const initialCat = (searchParams.get('category') as 'all' | HelpCategoryId) || 'all';

  const [queryText, setQueryText] = useState(initialQuery);
  const [activeCategory, setActiveCategory] = useState<'all' | HelpCategoryId>(initialCat);
  const [remoteSearchDocs, setRemoteSearchDocs] = useState<StaticSearchDocument[] | null>(null);

  const builtInData = useMemo(() => {
    const iso = '2026-12-28T00:00:00.000Z';
    const articles = buildOfficialHelpArticles(iso);
    const faqs = buildOfficialFaqs(iso);
    const fallbackDocs = buildStaticSearchIndex({
      programmes: [],
      services: [],
      faqs,
      helpArticles: articles,
    });
    return { articles, faqs, fallbackDocs };
  }, []);

  // Load static CDN search index once per visit (0 Netlify Functions, 0 Firestore reads)
  useEffect(() => {
    let active = true;
    fetch('/ai/search-index.json', { cache: 'default' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data || !Array.isArray(data.documents)) return;
        setRemoteSearchDocs(data.documents as StaticSearchDocument[]);
      })
      .catch(() => {
        // Fallback index remains active silently
      });
    return () => {
      active = false;
    };
  }, []);

  const searchDocs = remoteSearchDocs || builtInData.fallbackDocs;

  const trimmedQuery = queryText.trim();
  const isSearching = trimmedQuery.length > 0;

  const searchResults = useMemo(() => {
    if (!isSearching) return [];
    return searchStaticDocuments(searchDocs, trimmedQuery, { limit: 24 });
  }, [isSearching, searchDocs, trimmedQuery]);

  const filteredArticles = useMemo(() => {
    if (activeCategory === 'all') return builtInData.articles;
    return builtInData.articles.filter((a) => a.category === activeCategory);
  }, [activeCategory, builtInData.articles]);

  const guides = useMemo(
    () => filteredArticles.filter((a) => !a.troubleshooting),
    [filteredArticles]
  );

  const playbooks = useMemo(
    () => filteredArticles.filter((a) => Boolean(a.troubleshooting)),
    [filteredArticles]
  );

  const helpStructuredData = useMemo(
    () => ({
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: 'Jaystarbliss Studios Help Centre & Troubleshooting',
      url: 'https://jaystarblissstudios.com/help',
      description:
        'Official documentation, role dashboard guides, enrolment workflows, and step-by-step troubleshooting playbooks for Jaystarbliss Studios.',
      isPartOf: {
        '@type': 'WebSite',
        name: 'Jaystarbliss Studios',
        url: 'https://jaystarblissstudios.com',
      },
    }),
    []
  );

  const handleQueryChange = (val: string) => {
    setQueryText(val);
    const next = new URLSearchParams(searchParams);
    if (val.trim()) next.set('q', val);
    else next.delete('q');
    setSearchParams(next, { replace: true });
  };

  const handleCategoryChange = (cat: 'all' | HelpCategoryId) => {
    setActiveCategory(cat);
    const next = new URLSearchParams(searchParams);
    if (cat !== 'all') next.set('category', cat);
    else next.delete('category');
    setSearchParams(next, { replace: true });
  };

  return (
    <MainLayout>
      <SEO
        title="Help Centre & Documentation"
        description="Search official Jaystarbliss Studios guides, student/parent/school portal help, programme fees, and step-by-step troubleshooting playbooks."
        canonical="https://jaystarblissstudios.com/help"
        structuredData={helpStructuredData}
      />

      {/* Hero Header + Instant Static Search */}
      <section className="bg-brand-slate text-white py-16 lg:py-24 relative overflow-hidden">
        <div className="absolute inset-0 opacity-10 bg-[radial-gradient(#ffffff_1px,transparent_1px)] [background-size:24px_24px] pointer-events-none" />
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-5xl relative z-10 text-center">
          <p className="text-xs font-black uppercase tracking-widest text-brand-red mb-3">
            Official Knowledge &amp; Support Centre
          </p>
          <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight mb-4">
            How can we help you today?
          </h1>
          <p className="text-base sm:text-lg text-white/80 max-w-2xl mx-auto mb-8">
            Guides for navigating programmes, registering accounts, accessing Student, Parent,
            Tutor, and School dashboards, resolving issues, and finding support.
          </p>

          <div className="max-w-2xl mx-auto">
            <div className="relative flex items-center bg-white text-slate-900 rounded-2xl shadow-xl border border-white/20">
              <Search size={20} className="ml-4 text-slate-400 shrink-0" />
              <input
                type="search"
                value={queryText}
                onChange={(e) => handleQueryChange(e.target.value)}
                placeholder="Search programmes, dashboards, login issues, registration, or payments..."
                aria-label="Search Jaystarbliss Studios Help Centre"
                className="w-full bg-transparent px-3.5 py-4 text-sm sm:text-base text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              {queryText && (
                <button
                  type="button"
                  onClick={() => handleQueryChange('')}
                  aria-label="Clear search"
                  className="mr-3 p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                >
                  <X size={16} />
                </button>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-slate-300">
              <span className="font-semibold text-slate-400">Popular searches:</span>
              {QUICK_QUERIES.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => handleQueryChange(q)}
                  className="underline decoration-slate-500 hover:text-white transition-colors cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <div className="digital-canvas py-12 md:py-16 border-t border-slate-200 dark:border-slate-800">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl space-y-12">
          {/* Active Search Results View */}
          {isSearching ? (
            <section aria-live="polite" className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
                    Search results for &ldquo;{trimmedQuery}&rdquo;
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                    {searchResults.length} matching article{searchResults.length === 1 ? '' : 's'},
                    programme{searchResults.length === 1 ? '' : 's'}, or playbook
                    {searchResults.length === 1 ? '' : 's'}.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleQueryChange('')}
                  className="text-sm font-bold text-brand-red hover:underline cursor-pointer"
                >
                  Browse all Help topics
                </button>
              </div>

              {searchResults.length === 0 ? (
                <div className="pro-surface rounded-2xl p-8 text-center">
                  <p className="text-base font-bold text-slate-900 dark:text-white mb-2">
                    No direct matches found for &ldquo;{trimmedQuery}&rdquo;.
                  </p>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mb-6">
                    Try simpler terms like login, register, parent, python, payment, or contact our
                    official support desk directly.
                  </p>
                  <Link
                    to="/contact"
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand-red text-white font-bold text-sm hover:bg-red-700 transition-colors"
                  >
                    Contact Support <ArrowRight size={15} />
                  </Link>
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 pro-surface rounded-2xl px-5 sm:px-8">
                  {searchResults.map(({ doc }) => (
                    <Link
                      key={doc.id}
                      to={doc.url}
                      className="block py-5 group focus:outline-none"
                    >
                      <p className="text-xs font-bold uppercase tracking-wider text-brand-red mb-1">
                        {doc.kind} · {doc.category}
                        {doc.availabilityStatus ? ` · ${doc.availabilityStatus}` : ''}
                      </p>
                      <h3 className="text-lg font-extrabold text-slate-900 dark:text-white group-hover:text-brand-red transition-colors">
                        {doc.title}
                      </h3>
                      <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                        {doc.summary}
                      </p>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          ) : (
            <>
              {/* Category Filter Strip */}
              <nav aria-label="Help Centre Categories" className="flex flex-wrap gap-2">
                {CATEGORY_ORDER.map((cat) => {
                  const selected = activeCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => handleCategoryChange(cat.id)}
                      className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold transition-colors cursor-pointer ${
                        selected
                          ? 'bg-brand-red text-white'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:border-brand-red'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </nav>

              {/* Core Guides */}
              {guides.length > 0 && (
                <section className="space-y-5">
                  <div className="flex items-center gap-2.5">
                    <Compass size={20} className="text-brand-red" />
                    <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white">
                      Official Guides &amp; Documentation
                    </h2>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-5">
                    {guides.map((guide) => (
                      <Link
                        key={guide.id}
                        to={`/help/${guide.slug}`}
                        className="pro-surface rounded-2xl p-6 flex flex-col justify-between group hover:border-brand-red/50 transition-colors"
                      >
                        <div>
                          <p className="text-xs font-bold uppercase tracking-wider text-brand-red mb-2">
                            {guide.categoryLabel}
                          </p>
                          <h3 className="text-lg font-extrabold text-slate-900 dark:text-white group-hover:text-brand-red transition-colors">
                            {guide.title}
                          </h3>
                          <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
                            {guide.summary}
                          </p>
                        </div>
                        <div className="mt-5 pt-4 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
                          <span>Roles: {guide.applicableRoles.slice(0, 3).join(', ')}</span>
                          <span className="inline-flex items-center gap-1 text-brand-red">
                            Read guide <ArrowRight size={14} />
                          </span>
                        </div>
                      </Link>
                    ))}
                  </div>
                </section>
              )}

              {/* Troubleshooting Playbooks */}
              {playbooks.length > 0 && (
                <section className="space-y-5">
                  <div className="flex items-center gap-2.5">
                    <Wrench size={20} className="text-brand-red" />
                    <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white">
                      Troubleshooting Playbooks ({playbooks.length})
                    </h2>
                  </div>

                  <div className="pro-surface rounded-2xl divide-y divide-slate-200 dark:divide-slate-800 px-5 sm:px-7">
                    {playbooks.map((item) => (
                      <Link
                        key={item.id}
                        to={`/help/${item.slug}`}
                        className="py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 group"
                      >
                        <div className="max-w-3xl">
                          <p className="text-xs font-bold text-slate-500 dark:text-slate-400 mb-1">
                            {item.categoryLabel} · Roles: {item.applicableRoles.join(', ')}
                          </p>
                          <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white group-hover:text-brand-red transition-colors">
                            {item.troubleshooting?.problemTitle || item.title}
                          </h3>
                          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                            {item.summary}
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-red shrink-0">
                          View steps <ArrowRight size={14} />
                        </span>
                      </Link>
                    ))}
                  </div>
                </section>
              )}

              {/* Quick Portal & Account Entry Shortcuts */}
              <section className="grid md:grid-cols-4 gap-4">
                <Link
                  to="/register"
                  className="pro-surface rounded-2xl p-5 hover:border-brand-red/50 transition-colors"
                >
                  <UserPlus size={20} className="text-brand-red mb-3" />
                  <h3 className="font-extrabold text-slate-900 dark:text-white text-sm">
                    Create Account
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                    Register as Parent, Student, or Tutor.
                  </p>
                </Link>
                <Link
                  to="/portal"
                  className="pro-surface rounded-2xl p-5 hover:border-brand-red/50 transition-colors"
                >
                  <ShieldCheck size={20} className="text-brand-red mb-3" />
                  <h3 className="font-extrabold text-slate-900 dark:text-white text-sm">
                    Unified Portal Login
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                    Access Student, Parent, Tutor, or School dashboard.
                  </p>
                </Link>
                <Link
                  to="/programs?tab=catalog#catalog-section"
                  className="pro-surface rounded-2xl p-5 hover:border-brand-red/50 transition-colors"
                >
                  <BookOpen size={20} className="text-brand-red mb-3" />
                  <h3 className="font-extrabold text-slate-900 dark:text-white text-sm">
                    Programmes Catalogue
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                    Explore tracks, schedules, and tuition details.
                  </p>
                </Link>
                <Link
                  to="/help/payments-and-billing"
                  className="pro-surface rounded-2xl p-5 hover:border-brand-red/50 transition-colors"
                >
                  <CreditCard size={20} className="text-brand-red mb-3" />
                  <h3 className="font-extrabold text-slate-900 dark:text-white text-sm">
                    Billing &amp; Agreements
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                    Understand Paystack checkout &amp; invoices.
                  </p>
                </Link>
              </section>

              {/* Official FAQs */}
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <HelpCircle size={20} className="text-brand-red" />
                    <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white">
                      Frequently Asked Questions
                    </h2>
                  </div>
                  <Link to="/faq" className="text-sm font-bold text-brand-red hover:underline">
                    Open FAQ Accordion →
                  </Link>
                </div>
                <div className="grid md:grid-cols-2 gap-4">
                  {builtInData.faqs.slice(0, 6).map((faq) => (
                    <Link
                      key={faq.id}
                      to={`/help/${faq.slug}`}
                      className="pro-surface rounded-2xl p-5 hover:border-brand-red/50 transition-colors"
                    >
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                        {faq.category}
                      </p>
                      <h3 className="font-extrabold text-slate-900 dark:text-white text-base">
                        {faq.question}
                      </h3>
                      <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 line-clamp-3">
                        {faq.answer}
                      </p>
                    </Link>
                  ))}
                </div>
              </section>
            </>
          )}

          {/* Support Escalation + Machine-Readable Static AI Directory Footer */}
          <section className="grid lg:grid-cols-2 gap-6 pt-4">
            <div className="pro-surface rounded-2xl p-6 sm:p-7 space-y-4">
              <div className="flex items-center gap-2.5">
                <LifeBuoy size={20} className="text-brand-red" />
                <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  Human Support &amp; Escalation
                </h2>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Public documentation and AI tools cannot view personal student grades, invoices, or
                account locks. When you need account-specific help, reach our official support team:
              </p>
              <ul className="space-y-2 text-sm text-slate-700 dark:text-slate-300">
                {OFFICIAL_ORGANISATION_INFO.contactChannels.slice(0, 4).map((ch) => (
                  <li key={ch.label} className="flex items-start gap-2">
                    <Mail size={15} className="text-brand-red shrink-0 mt-1" />
                    <span>
                      <strong className="font-bold">{ch.label}:</strong>{' '}
                      <a href={ch.href} className="underline hover:text-brand-red">
                        {ch.value}
                      </a>
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="pro-surface rounded-2xl p-6 sm:p-7 space-y-4">
              <div className="flex items-center gap-2.5">
                <FileText size={20} className="text-brand-red" />
                <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  Machine-Readable AI Documentation
                </h2>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                AI assistants and automated search crawlers can read our pre-generated static CDN
                files directly without running JavaScript or database queries:
              </p>
              <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-bold text-brand-red">
                <a href="/llms.txt" className="hover:underline">
                  /llms.txt
                </a>
                <a href="/llms-full.txt" className="hover:underline">
                  /llms-full.txt
                </a>
                <a href="/ai/" className="hover:underline">
                  /ai/
                </a>
                <a href="/ai/programmes.json" className="hover:underline">
                  /ai/programmes.json
                </a>
                <a href="/ai/faq.json" className="hover:underline">
                  /ai/faq.json
                </a>
                <a href="/ai/openapi.json" className="hover:underline">
                  /ai/openapi.json
                </a>
              </div>
            </div>
          </section>
        </div>
      </div>
    </MainLayout>
  );
};

export default HelpCenter;
