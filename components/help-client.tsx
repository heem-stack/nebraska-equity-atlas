'use client';

import React, { useState } from 'react';
import { Search, BarChart2, TrendingUp, FileText, Shield, Database, Eye, AlertCircle } from 'lucide-react';
import type { HomeStats } from '@/lib/types';
import { GLOSSARY, getGlossaryEntry } from '@/lib/glossary';

interface FAQ {
  q: string;
  a: string;
  category: string;
}

const FAQS: FAQ[] = [
  {
    category: 'search',
    q: 'How do I search for a specific county or ZIP code?',
    a: 'Use the Search page and enter a Nebraska ZIP code or county name in the search bar. The map and results panel will update to show equity indicators for that geography. You can also use the sidebar filters to narrow results by domain (economics, education, health, etc.).',
  },
  {
    category: 'search',
    q: 'What does the REI (Racial Equity Index) score mean?',
    a: 'The REI (Racial Equity Index) score measures parity between a focal racial or ethnic group and a selected reference population (White/non-Hispanic by convention) across all indicators in a domain. Higher scores indicate less disparity — scores closer to 100 mean the group\'s outcomes align more closely with the reference population benchmark. A score of 100 represents perfect parity; a score of 0 represents the maximum observed disparity. Scores are capped at 100. REI is a composite built from each indicator\'s individual Equity Gap Score — see the Glossary for that per-indicator measure.',
  },
  {
    category: 'search',
    q: 'Can I filter results by race or ethnicity group?',
    a: 'Yes. On the Results page, use the race/ethnicity filter in the sidebar to compare outcomes for Black or African American, Hispanic or Latino, American Indian and Alaska Native, Asian, and other groups. You can select any group as the focal or reference population for comparison.',
  },
  {
    category: 'search',
    q: 'Why do some indicators show "N/A" for certain groups?',
    a: 'Some indicators have suppressed values for small population groups due to Census disclosure avoidance rules. When a cell would reveal information about fewer than a certain threshold of respondents, the data are suppressed to protect privacy. We display "N/A" in these cases rather than showing potentially unreliable estimates.',
  },
  {
    category: 'data',
    q: 'Where does the data come from?',
    a: 'Nebraska Equity Atlas draws on the American Community Survey (ACS) 5-year estimates from the U.S. Census Bureau; Nebraska Department of Education (NDE) school performance data; Nebraska Department of Health and Human Services (DHHS) vital statistics; Home Mortgage Disclosure Act (HMDA) data; Bureau of Labor Statistics (BLS) employment data; and additional federal and state sources. Each indicator includes a source citation.',
  },
  {
    category: 'data',
    q: 'How current is the data?',
    a: 'Most indicators use the most recently available public release. ACS 5-year estimates are typically published 12–18 months after the survey period ends. The dataset year is shown with every indicator. We update the dataset annually, typically in the fall when new ACS releases are available.',
  },
  {
    category: 'data',
    q: 'How do I download data for my own analysis?',
    a: 'Go to the Downloads page. You can filter by domain and download the full dataset or a subset in CSV, JSON, or Excel (XLS) format. The CSV is compatible with Excel, Google Sheets, R, Python, and other tools. All downloads include indicator IDs, race/ethnicity groups, values, years, and source citations.',
  },
  {
    category: 'data',
    q: 'Can I use this data in my reports or grant applications?',
    a: 'Yes. The data is freely available for public use. When citing Nebraska Equity Atlas, please use: "Nebraska Equity Atlas (neequityatlas.com), State of Black Nebraska / PPRP Innovations, [year of access]." The Grant Builder page can help you automatically format data citations for common federal grant programs.',
  },
  {
    category: 'analyze',
    q: 'What is the Analyze page for?',
    a: 'The Analyze page lets you select any indicator and see a side-by-side bar chart comparing outcomes for all racial and ethnic groups in Nebraska. It is designed for researchers, advocates, and policymakers who want to quickly visualize equity gaps without downloading data.',
  },
  {
    category: 'analyze',
    q: 'How does the Grant Builder work?',
    a: "Select a federal or state grant program and your organization name. The Grant Builder automatically pulls the most relevant equity indicators for that program's domain (health, housing, education, etc.) and generates a draft needs statement you can copy or download. You should review and edit the draft before including it in an application.",
  },
  {
    category: 'analyze',
    q: 'How is the REI composite score calculated?',
    a: 'The REI composite score averages the absolute percentage-point gaps (each indicator\'s Equity Gap Score) between a focal population and the White (non-Hispanic) reference population across all available indicators in a domain. For example, if Black or African American residents have a poverty rate 10 points above the White (non-Hispanic) rate and a graduation rate 8 points below, the composite gap for those two indicators is 9 points. The White (non-Hispanic) population is used as the reference group by methodological convention — it is not a normative judgment. The score is intended as a summary signal, not a precise index.',
  },
  {
    category: 'analyze',
    q: 'What is the Legislation page?',
    a: 'The Legislation page tracks Nebraska state and federal bills relevant to racial and ethnic equity. Bills are tagged by equity domain and include status, sponsor, and summary information. For official legislative text and status, follow the links to nebraskalegislature.gov or congress.gov.',
  },
];

const CATEGORIES = [
  { id: 'search', label: 'Search & Filter', desc: 'Using the search, map, and results filters' },
  { id: 'data', label: 'Data & Downloads', desc: 'Data sources, freshness, and exporting' },
  { id: 'analyze', label: 'Analyze & Reports', desc: 'Visualizing equity gaps and generating reports' },
];

function CatIcon({ id }: { id: string }) {
  const icons: Record<string, React.ReactNode> = {
    search: <Search size={22} strokeWidth={1.5} />,
    data: <BarChart2 size={22} strokeWidth={1.5} />,
    analyze: <TrendingUp size={22} strokeWidth={1.5} />,
  };
  return <>{icons[id] ?? null}</>;
}

interface GlossaryItem {
  key?: string;
  term: string;
  definition: string;
  related?: string[];
}

const GLOSSARY_TERMS: GlossaryItem[] = [
  {
    term: 'AIAN',
    definition:
      'American Indian and Alaska Native — a U.S. Census Bureau race category encompassing people who have origins in any of the original peoples of North and South America (including Central America), and who maintain tribal affiliation or community attachment. In Nebraska Equity Atlas, AIAN is a focal population option for all rate-ratio and REI calculations. The largest AIAN concentrations in Nebraska are in Thurston County (Omaha Nation) and Douglas County.',
  },
  {
    term: 'NHPI',
    definition:
      'Native Hawaiian and Other Pacific Islander — a U.S. Census Bureau race category for people who have origins in Hawaii, Guam, Samoa, or other Pacific Islands. In Nebraska Equity Atlas, NHPI is included as a focal population where sample sizes permit reliable estimation. Due to small population counts, many NHPI estimates are suppressed or carry wide margins of error at the county level.',
  },
  {
    term: 'Disparity Ratio',
    definition:
      'A measure of relative inequality between two population groups, calculated as the ratio of a group\'s rate or outcome to the selected reference population\'s rate (White/non-Hispanic by default). A Disparity Ratio of 2.0 means the focal group experiences the outcome at twice the rate of the reference population; a ratio of 0.5 means half the rate. Also referred to as the Rate Ratio (RR) in this Atlas. Disparity Ratios above 1.0 indicate a group is worse off for negative outcomes (e.g., poverty, mortality), or better off for positive outcomes (e.g., graduation rates, median income).',
  },
  {
    term: 'ACS',
    definition:
      'American Community Survey — an ongoing U.S. Census Bureau survey that collects detailed demographic, social, economic, and housing data from a sample of the U.S. population every year. Nebraska Equity Atlas uses ACS 5-year estimates for most socioeconomic indicators.',
  },
  {
    term: 'ALICE',
    definition:
      'Asset Limited, Income Constrained, Employed — a framework developed by United Way to identify households that earn above the federal poverty line but still cannot afford basic needs. ALICE households are financially fragile and often invisible in poverty statistics.',
  },
  {
    term: 'CHR',
    definition:
      'County Health Rankings — an annual ranking of counties by health outcomes and health factors, produced by the University of Wisconsin Population Health Institute and the Robert Wood Johnson Foundation. Rankings draw on dozens of measures including clinical care, social and economic factors, and physical environment.',
  },
  {
    term: 'HMDA',
    definition:
      'Home Mortgage Disclosure Act — a 1975 federal law requiring lenders to publicly disclose data on mortgage applications, approvals, and denials by race, ethnicity, income, and geography. HMDA data are used to identify discriminatory lending patterns.',
  },
  {
    term: 'NEOC',
    definition:
      'Nebraska Equal Opportunity Commission — the state agency that enforces civil rights laws prohibiting discrimination in employment, housing, and public accommodations based on race, color, sex, religion, national origin, disability, age, marital status, pregnancy, and other protected classes.',
  },
  {
    term: 'REI',
    definition:
      "Racial Equity Index — a composite score used in this atlas to summarize the magnitude of racial disparities across a domain. Higher REI scores indicate closer alignment with the selected reference population (White/non-Hispanic by default) — less disparity. A score of 100 represents perfect parity; a score of zero represents the maximum observed disparity. Scores are capped at 100 — when a group's outcomes exceed the reference population benchmark for a given indicator, that indicator's parity contribution is treated as 100.",
  },
  {
    term: 'RR (Rate Ratio)',
    definition:
      "Rate Ratio — a measure of disparity calculated by dividing a group's rate by the selected reference population's rate (White/non-Hispanic by convention). An RR of 2.0 means the group experiences the outcome at twice the rate of the reference population. RRs above 1.0 indicate the group is worse off; below 1.0 means better off.",
  },
  {
    term: 'YPLL',
    definition:
      'Years of Potential Life Lost — a public health measure of premature mortality that weights deaths by how many years before age 75 they occurred. YPLL is higher when deaths happen at younger ages, making it sensitive to disparities in injury, violence, and preventable disease.',
  },
  {
    term: 'Equity Gap Score',
    definition:
      'A per-indicator disparity measure, expressed as an absolute percentage-point or rate-unit difference between a race/ethnicity group and the selected reference population (White/non-Hispanic by default). Larger equity gap scores indicate greater disparity. The Atlas aggregates these scores into a composite REI (Racial Equity Index) for each domain.',
  },
  {
    term: 'HP2030 Benchmark',
    definition:
      'Healthy People 2030 Benchmark — a national health objective target set by the U.S. Department of Health and Human Services (HHS) for the decade 2020–2030. The Grant Builder uses HP2030 benchmarks to show how Nebraska racial equity indicators compare with national improvement targets, providing evidence of unmet need for grant applications.',
  },
  {
    term: 'Canonical Indicator',
    definition:
      'A standardized equity indicator tracked consistently across geographies and race/ethnicity groups in the Nebraska Equity Atlas. Canonical indicators are drawn from authoritative federal and state data sources (ACS, BLS, NDE, BJS) and are used as the primary evidence base for equity analysis, grant writing, and legislative reporting.',
  },
  // Appended from the shared glossary module (lib/glossary.ts) — every entry
  // except the ones already hand-written above under their own wording
  // (REI, RR, and HP2030 Benchmark). This used to be an allowlist of specific
  // keys to include, which meant every new lib/glossary.ts entry (added across
  // many later rounds of work — equity-gap-ratio, contracting-disparity,
  // least-served-county, mbe, qct/lihtc/sdoh/cdbg/lmi/voca/wioa, bprs/pearl,
  // equity-flagged/equity-keyword, par-chart, mapd, analyze-parity-score,
  // evidence-based-estimate, linguistic-isolation, and whatever comes after
  // this comment) silently never appeared here, even though every inline
  // GlossaryTerm popover site-wide links its "Full glossary →" button to this
  // page promising the term is covered. Switched to an exclude-list of the
  // only keys genuinely duplicated by hand above, so a future addition to
  // lib/glossary.ts shows up automatically instead of needing this file
  // updated in lockstep.
  ...GLOSSARY.filter((e) => !['rei', 'rr', 'hp2030'].includes(e.key)).map((e) => ({
    key: e.key, term: e.term, definition: e.definition, related: e.related,
  })),
];

interface HelpClientProps {
  stats?: HomeStats;
}

export default function HelpClient({ stats }: HelpClientProps) {
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);

  const filtered = FAQS.filter((faq) => {
    const q = search.toLowerCase();
    const matchesSearch = !q || faq.q.toLowerCase().includes(q) || faq.a.toLowerCase().includes(q);
    const matchesCat = !activeCategory || faq.category === activeCategory;
    return matchesSearch && matchesCat;
  });

  return (
    <div className="container help-container">
      {/* Get Started CTA */}
      <div style={{ background: 'var(--g-blue-dark, #1a4480)', borderRadius: 'var(--radius-md, 8px)', padding: '1.5rem 2rem', marginBottom: '2rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <div style={{ color: '#fff', fontWeight: 700, fontSize: '1.1rem', marginBottom: '0.25rem' }}>Ready to explore Nebraska equity data?</div>
          <div style={{ color: 'rgba(255,255,255,0.85)', fontSize: '0.9rem' }}>Search by ZIP code, compare geographies, or build a grant needs statement.</div>
        </div>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <a href="/analyze" className="btn" style={{ background: '#fff', color: '#1a4480', fontWeight: 600, fontSize: '0.9rem', padding: '0.5rem 1.25rem', borderRadius: 4, textDecoration: 'none' }}>Explore Data →</a>
          <a href="/grant-builder" className="btn" style={{ background: 'transparent', color: '#fff', fontWeight: 600, fontSize: '0.9rem', padding: '0.5rem 1.25rem', borderRadius: 4, border: '1px solid rgba(255,255,255,0.6)', textDecoration: 'none' }}>Grant Builder →</a>
        </div>
      </div>

      {/* Search bar */}
      <div className="help-search-wrap">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search help articles…"
          className="help-search-input"
          aria-label="Search help"
        />
      </div>

      {/* Category cards */}
      <div className="help-category-grid">
        {CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            onClick={() => setActiveCategory(activeCategory === cat.id ? null : cat.id)}
            className={`help-category-card${activeCategory === cat.id ? ' help-category-card--active' : ''}`}
          >
            <span className="help-category-icon"><CatIcon id={cat.id} /></span>
            <span className="help-category-label">{cat.label}</span>
            <span className="help-category-desc">{cat.desc}</span>
          </button>
        ))}
      </div>

      {/* FAQ accordion */}
      <section className="help-faq-section">
        <h2 className="help-faq-heading">
          {activeCategory
            ? CATEGORIES.find((c) => c.id === activeCategory)?.label
            : 'Frequently Asked Questions'}
        </h2>

        {filtered.length === 0 ? (
          <p className="help-faq-empty">
            No results found. Try different keywords or{' '}
            <button
              className="help-clear-link"
              onClick={() => {
                setSearch('');
                setActiveCategory(null);
              }}
            >
              clear all filters
            </button>
            .
          </p>
        ) : (
          <ul className="usa-accordion">
            {filtered.map((faq, i) => {
              const id = `faq-${i}`;
              const isOpen = openId === id;
              return (
                <li key={id} style={{ listStyle: 'none' }}>
                  <h3 className="usa-accordion__heading">
                    <button
                      className="usa-accordion__button"
                      aria-expanded={isOpen}
                      aria-controls={`${id}-content`}
                      onClick={() => setOpenId(isOpen ? null : id)}
                    >
                      {faq.q}
                    </button>
                  </h3>
                  <div
                    id={`${id}-content`}
                    className="usa-accordion__content"
                    hidden={!isOpen}
                    role="region"
                  >
                    {faq.a}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Glossary */}
      <section id="glossary" className="help-faq-section" style={{ marginTop: '3rem' }}>
        <h2 className="help-faq-heading">Glossary</h2>
        <ul className="usa-accordion">
          {GLOSSARY_TERMS.map((entry) => {
            const id = `gloss-${entry.term.replace(/\s+/g, '-')}`;
            const isOpen = openId === id;
            return (
              <li key={id} id={id} style={{ listStyle: 'none' }}>
                <h3 className="usa-accordion__heading">
                  <button
                    className="usa-accordion__button"
                    aria-expanded={isOpen}
                    aria-controls={`${id}-content`}
                    onClick={() => setOpenId(isOpen ? null : id)}
                  >
                    {entry.term}
                  </button>
                </h3>
                <div
                  id={`${id}-content`}
                  className="usa-accordion__content"
                  hidden={!isOpen}
                  role="region"
                >
                  {entry.definition}
                  {entry.related && entry.related.length > 0 && (
                    <div style={{ marginTop: '0.75rem', display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.78rem', color: 'var(--g-ink-light, #71767a)' }}>Related:</span>
                      {entry.related.map((relKey) => {
                        const rel = getGlossaryEntry(relKey);
                        if (!rel) return null;
                        const relId = `gloss-${rel.term.replace(/\s+/g, '-')}`;
                        return (
                          <button
                            key={relKey}
                            type="button"
                            onClick={() => {
                              setOpenId(relId);
                              document.getElementById(relId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            }}
                            style={{
                              font: 'inherit',
                              fontSize: '0.78rem',
                              border: '1px solid #c9c9c9',
                              borderRadius: '999px',
                              padding: '0.1rem 0.6rem',
                              background: '#f4f4f4',
                              cursor: 'pointer',
                            }}
                          >
                            {rel.term}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Methodology note */}
      <section className="help-methodology">
        <h2 className="help-methodology-heading">Methodology &amp; Sources</h2>
        <div className="help-methodology-grid">
          <div className="help-method-card">
            <h3>ACS 5-Year Estimates</h3>
            <p>
              Demographic and economic indicators from the{' '}
              <a href="https://www.census.gov/programs-surveys/acs" target="_blank" rel="noopener noreferrer">U.S. Census Bureau American Community Survey</a>,
              2024 vintage (2019–2023 reference period). Race/ethnicity categories follow OMB standards.
            </p>
          </div>
          <div className="help-method-card">
            <h3>Nebraska State Data</h3>
            <p>
              Education data from the{' '}
              <a href="https://www.education.ne.gov/dataservices/nebraska-state-accountability-nesa/" target="_blank" rel="noopener noreferrer">Nebraska Department of Education (NDE) State Report Cards</a>{' '}
              and <a href="https://nces.ed.gov/nationsreportcard/" target="_blank" rel="noopener noreferrer">NAEP</a>.
              Health data from{' '}
              <a href="https://dhhs.ne.gov/pages/vital-statistics.aspx" target="_blank" rel="noopener noreferrer">DHHS vital statistics</a>{' '}
              and <a href="https://www.cdc.gov/brfss/" target="_blank" rel="noopener noreferrer">Behavioral Risk Factor Surveillance System (BRFSS)</a>.
            </p>
          </div>
          <div className="help-method-card">
            <h3>Federal Economic Data</h3>
            <p>
              Employment data from{' '}
              <a href="https://www.bls.gov/cps/" target="_blank" rel="noopener noreferrer">BLS Current Population Survey</a>.
              Home mortgage data from{' '}
              <a href="https://www.consumerfinance.gov/data-research/hmda/" target="_blank" rel="noopener noreferrer">HMDA (Consumer Financial Protection Bureau)</a>.
              Business ownership data from{' '}
              <a href="https://www.census.gov/programs-surveys/abs.html" target="_blank" rel="noopener noreferrer">Census Annual Business Survey (ABS)</a>.
            </p>
          </div>
          <div className="help-method-card">
            <h3>Equity Index Methodology</h3>
            <p>
              Composite equity gap scores are calculated as the mean absolute deviation of a group&apos;s
              indicator values from the selected reference population (White/non-Hispanic by default) across a domain. Rate Ratios divide
              a group&apos;s rate by the reference population&apos;s rate. Indicators are not normalized or
              weighted — each contributes equally to the domain composite.{' '}
              <a href="mailto:info@pprpinnovations.com?subject=Nebraska Equity Atlas - Methodology Question">Questions about methodology?</a>
            </p>
          </div>
          <div className="help-method-card">
            <h3>HUD / CHAS Housing Data</h3>
            <p>
              Housing affordability and cost-burden indicators from the{' '}
              <a href="https://www.huduser.gov/portal/datasets/cp.html" target="_blank" rel="noopener noreferrer">U.S. Department of Housing and Urban Development (HUD) Comprehensive Housing Affordability Strategy (CHAS) dataset</a>,
              derived from ACS microdata. Covers renter cost-burden, owner cost-burden, and overcrowding by race and income.
              QCT eligibility is determined from{' '}
              <a href="https://www.huduser.gov/portal/datasets/qct.html" target="_blank" rel="noopener noreferrer">HUD&apos;s annual QCT list</a>.
            </p>
          </div>
        </div>
        <p className="help-methodology-contact">
          Questions about methodology or data?{' '}
          <a href="mailto:info@pprpinnovations.com">Contact PPRP Innovations</a>.
        </p>
      </section>

      {/* Legal & Policies */}
      <section className="help-faq-section" id="policies" style={{ marginTop: '3rem' }}>
        <h2 className="help-faq-heading" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <Shield size={20} strokeWidth={1.5} style={{ color: 'var(--g-blue-dark, #1a4480)' }} />
          Legal &amp; Policies
        </h2>
        <ul className="usa-accordion">
          {[
            {
              id: 'pol-terms',
              title: 'Terms of Use',
              Icon: FileText,
              body: (
                <>
                  <p><strong>Effective Date:</strong> January 1, 2025 &nbsp;&mdash;&nbsp; <strong>Governing Law:</strong> State of Nebraska &nbsp;&mdash;&nbsp; <strong>Venue:</strong> Douglas County, Nebraska</p>
                  <h4>1. Permitted Uses</h4>
                  <p>The Nebraska Equity Atlas (&ldquo;Site&rdquo;) is provided by PPRP Innovations for non-commercial public-interest purposes including community research, advocacy, journalism, grant writing, policy analysis, and education. You may access, download, and reproduce Site materials for these purposes, provided you include proper attribution (see <em>Data Use &amp; Attribution</em>).</p>
                  <h4>2. Prohibited Uses</h4>
                  <p>You may not: (a)&nbsp;sell, sublicense, or redistribute Site data as a commercial data product; (b)&nbsp;represent statistical outputs as official government statistics; (c)&nbsp;use Site data to discriminate against protected classes; (d)&nbsp;scrape or harvest content through automated means that degrade performance; or (e)&nbsp;remove attribution notices.</p>
                  <h4>3. Disclaimer of Warranties</h4>
                  <p>THE SITE AND ALL DATA ARE PROVIDED &ldquo;AS IS&rdquo; AND &ldquo;AS AVAILABLE&rdquo; WITHOUT ANY WARRANTY, EXPRESS OR IMPLIED, INCLUDING WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, ACCURACY, COMPLETENESS, OR NON-INFRINGEMENT. PPRP INNOVATIONS DOES NOT WARRANT THAT THE SITE WILL BE UNINTERRUPTED OR ERROR-FREE.</p>
                  <h4>4. Limitation of Liability</h4>
                  <p>TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, PPRP INNOVATIONS AND ITS OFFICERS, MEMBERS, CONTRACTORS, AND AFFILIATES SHALL NOT BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES ARISING FROM YOUR USE OF THE SITE. TOTAL LIABILITY FOR ANY CLAIM SHALL NOT EXCEED ONE HUNDRED DOLLARS ($100).</p>
                  <h4>5. Indemnification</h4>
                  <p>You agree to defend, indemnify, and hold harmless PPRP Innovations from claims, damages, costs, or expenses (including reasonable attorneys&rsquo; fees) arising from your violation of these Terms or applicable law.</p>
                  <h4>6. Changes to These Terms</h4>
                  <p>PPRP Innovations may update these Terms at any time. The effective date at the top of this section reflects the most recent revision. Continued use of the Site constitutes acceptance of the revised Terms.</p>
                  <h4>7. Contact</h4>
                  <p>Legal notices may be submitted via the <a href="#feedback">feedback form</a> on this page or by mail to PPRP Innovations, Omaha, Nebraska.</p>
                </>
              ),
            },
            {
              id: 'pol-privacy',
              title: 'Privacy Notice',
              Icon: Shield,
              body: (
                <>
                  <p><strong>Effective Date:</strong> January 1, 2025</p>
                  <h4>1. No Personal Data Collected</h4>
                  <p>The Nebraska Equity Atlas does not register users, require sign-in, or collect names, email addresses, or any personally identifiable information (PII) through the Site itself. No forms, accounts, or user-generated content features are present.</p>
                  <h4>2. Cloudflare Infrastructure Logs</h4>
                  <p>The Site is served through Cloudflare Pages. Cloudflare automatically collects server-side access logs that may include IP addresses, request paths, timestamps, and browser user-agent strings. These logs are retained pursuant to Cloudflare&rsquo;s own data-processing terms and are not shared with PPRP Innovations in personally identifiable form. See cloudflare.com/privacypolicy for Cloudflare&rsquo;s privacy practices.</p>
                  <h4>3. Cookies</h4>
                  <p>The Site uses only strictly necessary cookies required for Cloudflare infrastructure security (e.g., <code>__cf_bm</code> bot-management cookie). No analytics, advertising, or tracking cookies are set.</p>
                  <h4>4. Children&rsquo;s Privacy &mdash; COPPA Compliance</h4>
                  <p>The Site does not knowingly collect personal information from children under 13 and complies with the Children&rsquo;s Online Privacy Protection Act (COPPA), 15 U.S.C. &sect;&sect;&nbsp;6501&ndash;6506. If you believe a child has submitted personal information through a contact mechanism, notify us immediately via the <a href="#feedback">feedback form</a>.</p>
                  <h4>5. California Residents &mdash; CCPA/CPRA Notice</h4>
                  <p>Under the California Consumer Privacy Act (Cal. Civ. Code &sect;&sect;&nbsp;1798.100 et&nbsp;seq.) as amended by the CPRA, California residents have rights to know, delete, and opt out of sale of personal information. Because the Site does not sell personal information and collects no PII directly from visitors, these rights have no practical impact on our operations. For infrastructure data held by Cloudflare, please contact Cloudflare directly.</p>
                  <h4>6. Nebraska Data Privacy Act (NDPA &mdash; LB 1074)</h4>
                  <p>The Nebraska Data Privacy Act, Neb. Rev. Stat. &sect;&sect;&nbsp;87-1301 et&nbsp;seq. (effective January 1, 2025 as LB 1074), grants Nebraska consumers rights to access, correct, delete, and opt out of processing of personal data. We do not process personal data as defined by LB 1074 in connection with the Site.</p>
                  <h4>7. GDPR / International Visitors</h4>
                  <p>The Site is operated in the United States. Visitors from the European Economic Area may have data processed by Cloudflare in the United States. The legal basis for any such incidental processing is legitimate interest under GDPR Art. 6(1)(f) (network security and service delivery). No targeted processing of EEA residents&rsquo; data occurs.</p>
                  <h4>8. Contact</h4>
                  <p>Privacy inquiries: use the <a href="#feedback">feedback form</a> on this page or write to PPRP Innovations, Omaha, Nebraska.</p>
                </>
              ),
            },
            {
              id: 'pol-data',
              title: 'Data Use & Attribution',
              Icon: Database,
              body: (
                <>
                  <h4>1. Federal Data &mdash; Public Domain</h4>
                  <p>Underlying data sourced from U.S. government agencies (Census Bureau ACS, BLS, HUD, CDC, FBI UCR, CFPB HMDA) are works of the federal government in the public domain under 17 U.S.C. &sect;&nbsp;105. No copyright subsists in those source datasets.</p>
                  <h4>2. Compilation Copyright</h4>
                  <p>The selection, arrangement, transformation, scoring methodology (Racial Equity Index, Equity Gap Score, HP2030 benchmark comparisons), supplemental data, and presentation of the Nebraska Equity Atlas constitute an original compilation protected by copyright. &copy; 2024&ndash;2026 PPRP Innovations. All rights reserved in the compilation.</p>
                  <h4>3. Required Attribution</h4>
                  <p>When reproducing or citing data or visualizations from this Site, include attribution in this form:</p>
                  <blockquote style={{ borderLeft: '3px solid var(--g-blue-dark, #1a4480)', paddingLeft: '1rem', margin: '0.75rem 0', color: 'var(--g-ink-light, #555)', fontStyle: 'italic' }}>Nebraska Equity Atlas, PPRP Innovations (neequityatlas.com). Data sourced from U.S. Census Bureau ACS [vintage year], [other agencies as applicable]. Accessed [date].</blockquote>
                  <h4>4. Prohibited Representations</h4>
                  <p>You may not represent Atlas outputs as: (a)&nbsp;official statistics published by any federal or state agency; (b)&nbsp;peer-reviewed research unless independently verified and published; or (c)&nbsp;legal, financial, or professional advice of any kind.</p>
                  <h4>5. AI and Machine Learning</h4>
                  <p>Use of Site data to train commercial AI or machine learning models for resale is prohibited without a separate written license from PPRP Innovations.</p>
                  <h4>6. Licensing Inquiries</h4>
                  <p>For licensing, bulk data use, or partnership inquiries, contact PPRP Innovations via the <a href="#feedback">feedback form</a>.</p>
                </>
              ),
            },
            {
              id: 'pol-a11y',
              title: 'Accessibility Statement',
              Icon: Eye,
              body: (
                <>
                  <h4>1. Commitment</h4>
                  <p>PPRP Innovations is committed to ensuring the Nebraska Equity Atlas is accessible to individuals with disabilities, targeting conformance to WCAG 2.1 Level AA as published by the W3C.</p>
                  <h4>2. Legal Basis</h4>
                  <ul>
                    <li><strong>ADA Title III</strong>, 42 U.S.C. &sect;&sect;&nbsp;12181&ndash;12189 &mdash; prohibits disability discrimination in public accommodations, including websites offering goods or services to the public.</li>
                    <li><strong>Section 508 of the Rehabilitation Act</strong>, 29 U.S.C. &sect;&nbsp;794d &mdash; requires accessible electronic and information technology (applicable where the Site is used in connection with federally funded programs).</li>
                    <li><strong>Nebraska Equal Opportunity Commission</strong> guidance on disability rights in public-facing services.</li>
                  </ul>
                  <h4>3. Accessibility Features</h4>
                  <p>Current features include: semantic HTML landmarks; ARIA labels on interactive controls; keyboard-navigable components; sufficient color-contrast ratios; text alternatives for non-decorative images; and responsive layout supporting browser zoom to 200%.</p>
                  <h4>4. Known Limitations</h4>
                  <p>Some interactive data visualizations (choropleth maps, equity gap charts) may not be fully accessible with all screen readers. Tabular data equivalents are available in the Downloads section.</p>
                  <h4>5. Requesting Accommodations</h4>
                  <p>If you experience a barrier, use the <a href="#feedback">feedback form</a> on this page with the subject &ldquo;Accessibility Request.&rdquo; We will respond within 5 business days and provide content in an accessible format.</p>
                  <h4>6. Formal Complaints</h4>
                  <p>Unresolved concerns may be filed with the U.S. Department of Justice, Civil Rights Division (ada.gov), or the U.S. Access Board (access-board.gov).</p>
                </>
              ),
            },
            {
              id: 'pol-stats',
              title: 'Statistical Data Disclaimer',
              Icon: AlertCircle,
              body: (
                <>
                  <h4>1. Survey Estimates and Margin of Error</h4>
                  <p>Most indicators are derived from survey data, primarily the U.S. Census Bureau&rsquo;s American Community Survey (ACS) 5-year estimates. Survey estimates are subject to sampling error; small-population estimates should be interpreted with caution. Margins of error are available in the underlying ACS datasets at data.census.gov.</p>
                  <h4>2. Differential Privacy (2020 Census)</h4>
                  <p>The 2020 Decennial Census and derivative ACS estimates incorporate the Census Bureau&rsquo;s disclosure avoidance system (&ldquo;differential privacy&rdquo;), which injects statistical noise into small-cell counts to protect respondent confidentiality. This may affect the accuracy of small-geography or small-population estimates.</p>
                  <h4>3. Data Vintage</h4>
                  <p>Indicators display the data vintage (reference year or survey period) alongside each metric. The Site may not reflect the most recent agency release at any given time. Users requiring current data should consult source agencies directly.</p>
                  <h4>4. Race and Ethnicity Categories</h4>
                  <p>Race and ethnicity categories follow OMB Statistical Policy Directive No.&nbsp;15 (revised 2024) and the Census Bureau&rsquo;s implementation thereof. &ldquo;White (non-Hispanic)&rdquo; is used as the reference population for rate-ratio calculations; this is a methodological convention, not a normative judgment.</p>
                  <h4>5. Not Official Government Statistics</h4>
                  <p>The Nebraska Equity Atlas is an independent analysis not affiliated with, endorsed by, or produced by the U.S. Census Bureau, BLS, HUD, DHHS, NDE, or any other agency. Composite scores (REI, Equity Gap Score) are proprietary calculations of PPRP Innovations and do not represent official measures published by those agencies.</p>
                  <h4>6. No Professional Advice</h4>
                  <p>Nothing on this Site constitutes legal, medical, financial, investment, housing, or other professional advice. Users should consult qualified professionals before making decisions based on Site data.</p>
                </>
              ),
            },
          ].map((pol) => {
            const id = pol.id;
            const isOpen = openId === id;
            const PolIcon = pol.Icon;
            return (
              <li key={id} style={{ listStyle: 'none' }}>
                <h3 className="usa-accordion__heading">
                  <button
                    className="usa-accordion__button"
                    aria-expanded={isOpen}
                    aria-controls={`${id}-content`}
                    onClick={() => setOpenId(isOpen ? null : id)}
                    style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}
                  >
                    <PolIcon size={16} strokeWidth={1.5} style={{ flexShrink: 0 }} />
                    {pol.title}
                  </button>
                </h3>
                <div
                  id={`${id}-content`}
                  className="usa-accordion__content"
                  hidden={!isOpen}
                  role="region"
                  style={{ lineHeight: 1.65 }}
                >
                  {pol.body}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Feedback section */}
      <section id="feedback" style={{ background: 'var(--g-bg-light, #f8f9fa)', borderRadius: 'var(--radius-md, 8px)', padding: '1.5rem 2rem', marginTop: '2rem' }}>
        <div style={{ fontWeight: 700, fontSize: '1rem', marginBottom: '0.5rem' }}>Have feedback or found an issue?</div>
        <div style={{ fontSize: '0.88rem', color: 'var(--g-ink-light, #555)', marginBottom: '1rem' }}>Report missing data, incorrect values, or feature requests to the PPRP Innovations team. For accessibility accommodations, include &ldquo;Accessibility Request&rdquo; in your subject line.</div>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <a href="mailto:info@pprpinnovations.com?subject=Nebraska Equity Atlas Feedback" style={{ background: 'var(--g-blue-dark, #1a4480)', color: '#fff', fontWeight: 600, fontSize: '0.9rem', padding: '0.6rem 1.25rem', borderRadius: 4, textDecoration: 'none', whiteSpace: 'nowrap' }}>Email Feedback</a>
          <a href="mailto:info@pprpinnovations.com?subject=Nebraska Equity Atlas - Data Issue" style={{ background: 'transparent', color: 'var(--g-blue-dark, #1a4480)', fontWeight: 600, fontSize: '0.9rem', padding: '0.6rem 1.25rem', borderRadius: 4, border: '1px solid var(--g-blue-dark, #1a4480)', textDecoration: 'none', whiteSpace: 'nowrap' }}>Report Data Issue</a>
          <a href="mailto:info@pprpinnovations.com?subject=Accessibility Request - Nebraska Equity Atlas" style={{ background: 'transparent', color: 'var(--g-blue-dark, #1a4480)', fontWeight: 600, fontSize: '0.9rem', padding: '0.6rem 1.25rem', borderRadius: 4, border: '1px solid var(--g-blue-dark, #1a4480)', textDecoration: 'none', whiteSpace: 'nowrap' }}>Accessibility Request</a>
        </div>
        <p style={{ fontSize: '0.78rem', color: 'var(--g-ink-light, #555)', marginTop: '0.75rem', marginBottom: 0 }}>
          <strong>PPRP Innovations</strong> &middot; Omaha, Nebraska &middot; <a href="mailto:info@pprpinnovations.com">info@pprpinnovations.com</a>
        </p>
      </section>
    </div>
  );
}
