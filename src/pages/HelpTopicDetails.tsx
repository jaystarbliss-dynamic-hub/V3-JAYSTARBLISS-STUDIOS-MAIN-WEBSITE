import React, { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  LifeBuoy,
  ShieldAlert,
} from 'lucide-react';
import MainLayout from '../components/layout/MainLayout';
import SEO from '../components/ui/SEO';
import {
  buildOfficialFaqs,
  buildOfficialHelpArticles,
} from '../lib/aiKnowledge/officialRegistry';

const HelpTopicDetails: React.FC = () => {
  const { slug = '' } = useParams<{ slug: string }>();

  const { article, faqItem, allArticles } = useMemo(() => {
    const iso = '2026-12-28T00:00:00.000Z';
    const articles = buildOfficialHelpArticles(iso);
    const faqs = buildOfficialFaqs(iso);
    const normalized = decodeURIComponent(slug).trim().toLowerCase();
    return {
      article: articles.find((a) => a.slug.toLowerCase() === normalized) || null,
      faqItem: faqs.find((f) => f.slug.toLowerCase() === normalized) || null,
      allArticles: articles,
    };
  }, [slug]);

  const relatedArticles = useMemo(() => {
    if (!article) return [];
    return article.relatedArticleSlugs
      .map((s) => allArticles.find((a) => a.slug === s))
      .filter((a): a is NonNullable<typeof a> => Boolean(a));
  }, [article, allArticles]);

  if (!article && !faqItem) {
    return (
      <MainLayout>
        <SEO
          title="Help Topic Not Found"
          description="The requested help guide was not found. Browse all Jaystarbliss Studios Help Centre documentation."
          noindex={true}
        />
        <div className="digital-canvas py-20">
          <div className="container mx-auto px-4 max-w-2xl text-center pro-surface rounded-2xl p-10">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mb-3">
              Help topic not found
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-6">
              Browse all guides, dashboard walkthroughs, and troubleshooting playbooks in the Help
              Centre.
            </p>
            <Link
              to="/help"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-brand-red text-white font-bold text-sm hover:bg-red-700"
            >
              <ArrowLeft size={16} /> Back to Help Centre
            </Link>
          </div>
        </div>
      </MainLayout>
    );
  }

  const pageTitle = article ? article.title : faqItem!.question;
  const pageDescription = article ? article.summary : faqItem!.answer;
  const canonicalUrl = `https://jaystarblissstudios.com/help/${encodeURIComponent(
    article ? article.slug : faqItem!.slug
  )}`;

  const structuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Home',
            item: 'https://jaystarblissstudios.com/',
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Help Centre',
            item: 'https://jaystarblissstudios.com/help',
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: pageTitle,
            item: canonicalUrl,
          },
        ],
      },
      faqItem
        ? {
            '@type': 'FAQPage',
            mainEntity: [
              {
                '@type': 'Question',
                name: faqItem.question,
                acceptedAnswer: {
                  '@type': 'Answer',
                  text: faqItem.answer,
                },
              },
            ],
          }
        : {
            '@type': 'Article',
            headline: pageTitle,
            description: pageDescription,
            url: canonicalUrl,
            publisher: {
              '@type': 'Organization',
              name: 'Jaystarbliss Studios',
              url: 'https://jaystarblissstudios.com',
            },
          },
    ],
  };

  return (
    <MainLayout>
      <SEO
        title={pageTitle}
        description={pageDescription}
        canonical={canonicalUrl}
        type="article"
        structuredData={structuredData}
      />

      <section className="bg-brand-slate text-white py-12 lg:py-16 border-b border-slate-800">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
          <nav aria-label="Breadcrumb" className="text-xs font-semibold text-slate-300 mb-4 flex flex-wrap gap-2 items-center">
            <Link to="/" className="hover:text-white">
              Home
            </Link>
            <span>/</span>
            <Link to="/help" className="hover:text-white">
              Help Centre
            </Link>
            <span>/</span>
            <span className="text-brand-red">
              {article ? article.categoryLabel : faqItem!.category}
            </span>
          </nav>

          <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight">
            {pageTitle}
          </h1>
          <p className="text-base text-slate-300 mt-4 leading-relaxed">{pageDescription}</p>

          {article && (
            <p className="text-xs font-bold text-slate-400 mt-4">
              Applicable Roles: {article.applicableRoles.join(' · ')}
            </p>
          )}
        </div>
      </section>

      <div className="digital-canvas py-12 md:py-16">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl space-y-8">
          {faqItem && !article ? (
            <article className="pro-surface rounded-2xl p-6 sm:p-8 space-y-6">
              <p className="text-base text-slate-700 dark:text-slate-300 leading-relaxed">
                {faqItem.answer}
              </p>
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">
                  Official Reference Links
                </h2>
                <ul className="space-y-2">
                  {faqItem.relatedUrls.map((url) => (
                    <li key={url}>
                      <a
                        href={url}
                        className="inline-flex items-center gap-1.5 text-sm font-bold text-brand-red hover:underline"
                      >
                        {url} <ExternalLink size={13} />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          ) : article ? (
            <>
              {/* Resolution / Action Steps */}
              <article className="pro-surface rounded-2xl p-6 sm:p-8 space-y-6">
                <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  {article.troubleshooting ? 'Step-by-Step Resolution' : 'Step-by-Step Guide'}
                </h2>
                <ol className="space-y-4">
                  {(article.troubleshooting?.stepByStepResolution || article.steps).map(
                    (step, idx) => (
                      <li key={idx} className="flex items-start gap-3.5">
                        <span className="w-7 h-7 rounded-full bg-brand-red/10 text-brand-red font-extrabold text-xs flex items-center justify-center shrink-0 mt-0.5">
                          {idx + 1}
                        </span>
                        <span className="text-sm sm:text-base text-slate-700 dark:text-slate-300 leading-relaxed">
                          {step}
                        </span>
                      </li>
                    )
                  )}
                </ol>

                {article.bodyParagraphs.length > 0 && (
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    {article.bodyParagraphs.map((para, idx) => (
                      <p
                        key={idx}
                        className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed"
                      >
                        {para}
                      </p>
                    ))}
                  </div>
                )}
              </article>

              {/* Full Structured Playbook Sections */}
              {article.troubleshooting && (
                <section className="pro-surface rounded-2xl p-6 sm:p-8 space-y-6">
                  <div className="grid sm:grid-cols-2 gap-6">
                    <div>
                      <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2 flex items-center gap-1.5">
                        <AlertTriangle size={15} className="text-brand-red" /> Common Symptoms
                      </h3>
                      <ul className="list-disc pl-5 space-y-1.5 text-sm text-slate-700 dark:text-slate-300">
                        {article.troubleshooting.userSymptoms.map((s, i) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                        Possible Causes
                      </h3>
                      <ul className="list-disc pl-5 space-y-1.5 text-sm text-slate-700 dark:text-slate-300">
                        {article.troubleshooting.possibleCauses.map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-6 pt-4 border-t border-slate-200 dark:border-slate-800">
                    <div>
                      <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2 flex items-center gap-1.5">
                        <CheckCircle2 size={15} className="text-emerald-600" /> Expected Outcome
                      </h3>
                      <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                        {article.troubleshooting.expectedOutcome}
                      </p>
                    </div>
                    <div>
                      <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                        Alternative Path
                      </h3>
                      <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                        {article.troubleshooting.alternativeResolution}
                      </p>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid sm:grid-cols-2 gap-6">
                    <div>
                      <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1 flex items-center gap-1.5">
                        <ShieldAlert size={15} className="text-amber-600" /> When Admin Help Is
                        Required
                      </h3>
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        {article.troubleshooting.whenAdminRequired}
                      </p>
                    </div>
                    <div>
                      <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1 flex items-center gap-1.5">
                        <LifeBuoy size={15} className="text-brand-red" /> Official Support Route
                      </h3>
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        {article.troubleshooting.officialSupportRoute}
                      </p>
                    </div>
                  </div>
                </section>
              )}

              {/* Related Links & Articles */}
              <div className="grid sm:grid-cols-2 gap-6">
                <div className="pro-surface rounded-2xl p-6">
                  <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">
                    Direct Actions
                  </h2>
                  <ul className="space-y-2.5">
                    {article.relatedUrls.map((item) => (
                      <li key={item.url}>
                        <a
                          href={item.url}
                          className="inline-flex items-center gap-1.5 text-sm font-bold text-brand-red hover:underline"
                        >
                          {item.label} <ExternalLink size={13} />
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="pro-surface rounded-2xl p-6">
                  <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">
                    Related Help Guides
                  </h2>
                  <ul className="space-y-2.5">
                    {relatedArticles.map((rel) => (
                      <li key={rel.slug}>
                        <Link
                          to={`/help/${rel.slug}`}
                          className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-800 dark:text-slate-200 hover:text-brand-red"
                        >
                          {rel.title} <ArrowRight size={13} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </>
          ) : null}

          <div className="pt-2">
            <Link
              to="/help"
              className="inline-flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-300 hover:text-brand-red"
            >
              <ArrowLeft size={15} /> Back to Help Centre
            </Link>
          </div>
        </div>
      </div>
    </MainLayout>
  );
};

export default HelpTopicDetails;
