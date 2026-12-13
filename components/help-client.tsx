'use client';

import { useState } from 'react';
import type { HomeStats } from '@/lib/types';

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
    q: 'What does the equity gap score mean?',
    a: 'The REI (Racial Equity Index) score measures parity between a specific racial or ethnic group and the White (non-Hispanic) population across all indicators in a domain. Higher scores indicate less disparity — scores closer to 100 mean the group\'s outcomes align more closely with the White non-Hispanic benchmark. A score of 100 represents perfect parity; a score of 0 represents the maximum observed disparity. Scores are capped at 100.',
  },
  {
    category: 'search',
    q: 'Can I filter results by race or ethnicity group?',
    a: 'Yes. On the Results page, use the race/ethnicity filter in the sidebar to compare outcomes for Black or African American, Hispanic or Latino, American Indian and Alaska Native, Asian, and other groups. All comparisons are shown against the White non-Hispanic population rate.',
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
    q: 'How is the composite equity gap score calculated?',
    a: 'The composite score averages the absolute percentage-point gaps between a target population and the White (non-Hispanic) population across all available indicators in a domain. For example, if Black residents have a poverty rate 10 points above the White rate and a graduation rate 8 points below the White rate, the composite gap for those two indicators is 9 points. The score is intended as a summary signal, not a precise index.',
  },
  {
    category: 'analyze',
    q: 'What is the Legislation page?',
    a: 'The Legislation page tracks Nebraska state and federal bills relevant to racial and ethnic equity. Bills are tagged by equity domain and include status, sponsor, and summary information. For official legislative text and status, follow the links to nebraskalegislature.gov or congress.gov.',
  },
];

const CATEGORIES = [
  { id: 'search', label: 'Search & Filter', icon: '🔍', desc: 'Using the search, map, and results filters' },
  { id: 'data', label: 'Data & Downloads', icon: '📊', desc: 'Data sources, freshness, and exporting' },
  { id: 'analyze', label: 'Analyze & Reports', icon: '📈', desc: 'Visualizing equity gaps and generating reports' },
];

const GLOSSARY_TERMS = [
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
      "Racial Equity Index — a composite score used in this atlas to summarize the magnitude of racial disparities across a domain. Higher REI scores indicate closer alignment with the White (non-Hispanic) population benchmark — less disparity. A score of 100 represents perfect parity; a score of zero represents the maximum observed disparity. Scores are capped at 100 — when a group's outcomes exceed the White non-Hispanic benchmark for a given indicator, that indicator's parity contribution is treated as 100.",
  },
  {
    term: 'RR (Rate Ratio)',
    definition:
      "Rate Ratio — a measure of disparity calculated by dividing a group's rate by the White (non-Hispanic) population's rate. An RR of 2.0 means the group experiences the outcome at twice the rate of White (non-Hispanic) residents. RRs above 1.0 indicate the group is worse off; below 1.0 means better off.",
  },
  {
    term: 'YPLL',
    definition:
      'Years of Potential Life Lost — a public health measure of premature mortality that weights deaths by how many years before age 75 they occurred. YPLL is higher when deaths happen at younger ages, making it sensitive to disparities in injury, violence, and preventable disease.',
  },
  {
    term: 'Equity Gap Score',
    definition:
      'A per-indicator disparity measure, expressed as an absolute percentage-point or rate-unit difference between a race/ethnicity group and the White (non-Hispanic) reference population. Larger equity gap scores indicate greater disparity. The Atlas aggregates these scores into a composite REI (Racial Equity Index) for each domain.',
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
            <span className="help-category-icon">{cat.icon}</span>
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
      <section className="help-faq-section" style={{ marginTop: '3rem' }}>
        <h2 className="help-faq-heading">Glossary</h2>
        <ul className="usa-accordion">
          {GLOSSARY_TERMS.map((entry) => {
            const id = `gloss-${entry.term.replace(/\s+/g, '-')}`;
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
              Demographic and economic indicators from the U.S. Census Bureau American Community Survey,
              2024 vintage (2019–2023 reference period). Race/ethnicity categories follow OMB standards.
            </p>
          </div>
          <div className="help-method-card">
            <h3>Nebraska State Data</h3>
            <p>
              Education data from the Nebraska Department of Education (NDE) State Report Cards and NAEP.
              Health data from DHHS vital statistics and Behavioral Risk Factor Surveillance System (BRFSS).
            </p>
          </div>
          <div className="help-method-card">
            <h3>Federal Economic Data</h3>
            <p>
              Employment data from EPI/BLS Current Population Survey. Home mortgage data from HMDA
              (Consumer Financial Protection Bureau). Business ownership data from Census ABS.
            </p>
          </div>
          <div className="help-method-card">
            <h3>Equity Index Methodology</h3>
            <p>
              Composite equity gap scores are calculated as the mean absolute deviation of a group&apos;s
              indicator values from the White (non-Hispanic) population across a domain. Rate Ratios divide
              a group&apos;s rate by the White (non-Hispanic) rate. Indicators are not normalized or
              weighted — each contributes equally to the domain composite.
            </p>
          </div>
          <div className="help-method-card">
            <h3>HUD / CHAS Housing Data</h3>
            <p>
              Housing affordability and cost-burden indicators from the U.S. Department of Housing and Urban
              Development (HUD) Comprehensive Housing Affordability Strategy (CHAS) dataset, derived from ACS
              microdata. Covers renter cost-burden, owner cost-burden, and overcrowding by race and income.
              QCT (Qualified Census Tract) eligibility is determined from HUD&apos;s annual QCT list.
            </p>
          </div>
        </div>
        <p className="help-methodology-contact">
          Questions about methodology or data?{' '}
          <a href="mailto:info@pprpinnovations.com">Contact PPRP Innovations</a>.
        </p>
      </section>

      {/* Feedback section */}
      <section style={{ background: 'var(--g-bg-light, #f8f9fa)', borderRadius: 'var(--radius-md, 8px)', padding: '1.5rem 2rem', marginTop: '2rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: '1rem', marginBottom: '0.25rem' }}>Have feedback or found an issue?</div>
          <div style={{ fontSize: '0.88rem', color: 'var(--g-ink-light, #555)' }}>Report missing data, incorrect values, or feature requests to the PPRP Innovations team.</div>
        </div>
        <a href="mailto:info@pprpinnovations.com?subject=Nebraska Equity Atlas Feedback" style={{ background: 'var(--g-blue-dark, #1a4480)', color: '#fff', fontWeight: 600, fontSize: '0.9rem', padding: '0.6rem 1.25rem', borderRadius: 4, textDecoration: 'none', whiteSpace: 'nowrap' }}>Send Feedback</a>
      </section>
    </div>
  );
}
