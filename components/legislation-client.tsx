'use client';

import { useState, useMemo, useEffect } from 'react';

interface Bill {
  id: string;
  number: string;
  title: string;
  session: string;
  status: string;
  domains: string[];
  summary: string;
  introduced: string;
  sponsor: string;
  chamber: string;
  lastAction: string;
}

const BILLS: Bill[] = [
  {
    id: 'ne-lb1',
    number: 'LB 1',
    title: 'Provide equity in public school funding based on student need',
    session: '109th NE Legislature',
    status: 'In Committee',
    domains: ['education'],
    summary:
      'Modifies the Tax Equity and Educational Opportunities Support Act to increase per-student funding weights for low-income, English language learner, and special education students in Nebraska public schools.',
    introduced: '2026-01-08',
    sponsor: 'Sen. Machaela Cavanaugh',
    chamber: 'Nebraska Unicameral',
    lastAction: 'Referred to Education Committee',
  },
  {
    id: 'ne-lb47',
    number: 'LB 47',
    title: 'Require collection of race and ethnicity data in state health programs',
    session: '109th NE Legislature',
    status: 'Advanced',
    domains: ['health'],
    summary:
      'Requires all state-funded health programs to collect and annually report disaggregated race and ethnicity data to identify disparities and inform resource allocation.',
    introduced: '2026-01-10',
    sponsor: 'Sen. John Cavanaugh',
    chamber: 'Nebraska Unicameral',
    lastAction: 'Advanced to Select File',
  },
  {
    id: 'ne-lb112',
    number: 'LB 112',
    title: 'Establish a Nebraska Fair Housing Enforcement Fund',
    session: '109th NE Legislature',
    status: 'In Committee',
    domains: ['housing'],
    summary:
      'Creates a dedicated fund within the Nebraska Equal Opportunity Commission to investigate and enforce Fair Housing Act violations, with particular focus on discriminatory lending and rental practices.',
    introduced: '2026-01-15',
    sponsor: 'Sen. Justin Wayne',
    chamber: 'Nebraska Unicameral',
    lastAction: 'Hearing held in Judiciary Committee',
  },
  {
    id: 'ne-lb203',
    number: 'LB 203',
    title: 'Create the Nebraska Workforce Equity Act',
    session: '109th NE Legislature',
    status: 'Signed',
    domains: ['economics'],
    summary:
      'Establishes the Nebraska Workforce Equity Program to provide wage subsidies and job training grants to employers who demonstrate meaningful progress in closing racial wage gaps among their workforce.',
    introduced: '2025-11-20',
    sponsor: 'Sen. Tom Brandt',
    chamber: 'Nebraska Unicameral',
    lastAction: 'Signed by Governor',
  },
  {
    id: 'ne-lb318',
    number: 'LB 318',
    title: 'Prohibit discriminatory algorithms in hiring and credit decisions',
    session: '109th NE Legislature',
    status: 'Introduced',
    domains: ['economics', 'social_justice'],
    summary:
      'Prohibits the use of automated decision systems in employment and consumer credit that produce disparate outcomes along racial or ethnic lines without demonstrated business necessity.',
    introduced: '2026-02-03',
    sponsor: 'Sen. Terrell McKinney',
    chamber: 'Nebraska Unicameral',
    lastAction: 'Introduced; referred to Business and Labor Committee',
  },
  {
    id: 'us-hr1234',
    number: 'H.R. 1234',
    title: 'Maternal Health Equity Act of 2026',
    session: '119th Congress',
    status: 'In Committee',
    domains: ['health'],
    summary:
      'Authorizes $500 million over five years to reduce racial disparities in maternal mortality and morbidity, including funding for community health workers and implicit bias training in obstetric care.',
    introduced: '2026-01-20',
    sponsor: 'Rep. Lauren Underwood (IL)',
    chamber: 'U.S. House',
    lastAction: 'Referred to House Energy and Commerce',
  },
  {
    id: 'us-s567',
    number: 'S. 567',
    title: 'Community Reinvestment Modernization Act',
    session: '119th Congress',
    status: 'Advanced',
    domains: ['economics', 'housing'],
    summary:
      'Updates Community Reinvestment Act requirements to include non-bank mortgage lenders, fintech firms, and other financial institutions that have expanded lending in lower-income and minority communities.',
    introduced: '2026-01-28',
    sponsor: 'Sen. Raphael Warnock (GA)',
    chamber: 'U.S. Senate',
    lastAction: 'Passed Banking Committee',
  },
  {
    id: 'us-hr2891',
    number: 'H.R. 2891',
    title: 'Affordable Housing Development and Equity Act',
    session: '119th Congress',
    status: 'Introduced',
    domains: ['housing'],
    summary:
      'Provides $3 billion in new Low-Income Housing Tax Credits targeting communities with documented racial disparities in housing cost burden, overcrowding, and homeownership rates.',
    introduced: '2026-03-01',
    sponsor: 'Rep. Emanuel Cleaver (MO)',
    chamber: 'U.S. House',
    lastAction: 'Introduced',
  },
  {
    id: 'ne-lb451',
    number: 'LB 451',
    title: 'Expand Medicaid coverage for behavioral health services',
    session: '109th NE Legislature',
    status: 'Signed',
    domains: ['health', 'social_justice'],
    summary:
      'Expands Nebraska Medicaid to cover community-based behavioral health services, with enhanced reimbursement rates for providers serving high-disparity ZIP codes in Douglas, Lancaster, and Dakota counties.',
    introduced: '2025-12-10',
    sponsor: 'Sen. Carol Blood',
    chamber: 'Nebraska Unicameral',
    lastAction: 'Signed by Governor',
  },
  {
    id: 'ne-lb589',
    number: 'LB 589',
    title: 'Require implicit bias training in K-12 teacher licensure',
    session: '109th NE Legislature',
    status: 'In Committee',
    domains: ['education'],
    summary:
      'Adds implicit bias awareness and culturally responsive teaching to Nebraska teacher licensure requirements, with professional development credits for currently licensed teachers.',
    introduced: '2026-02-15',
    sponsor: 'Sen. Sara Howard',
    chamber: 'Nebraska Unicameral',
    lastAction: 'Hearing scheduled in Education Committee',
  },
];

const DOMAIN_LABELS: Record<string, string> = {
  economics: 'Economics',
  education: 'Education',
  health: 'Health',
  housing: 'Housing',
  social_justice: 'Social Justice',
  population: 'Population',
  civic: 'Civic',
};

const DOMAIN_COLORS: Record<string, string> = {
  economics: '#1a4480',
  education: '#005ea2',
  health: '#2e8540',
  housing: '#d83933',
  social_justice: '#8b4513',
  population: '#4d2c91',
  civic: '#e5a000',
};

const STATUS_COLORS: Record<string, string> = {
  Introduced: '#71767a',
  'In Committee': '#1a4480',
  Advanced: '#005ea2',
  Signed: '#2e8540',
  Failed: '#d83933',
};

const ALL_DOMAINS = ['economics', 'education', 'health', 'housing', 'social_justice', 'population', 'civic'];
const ALL_CHAMBERS = ['Nebraska Unicameral', 'U.S. House', 'U.S. Senate'];
const STATUS_TABS = [
  { id: '', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'Signed', label: 'Signed' },
  { id: 'Failed', label: 'Failed' },
];
const ACTIVE_STATUSES = ['Introduced', 'In Committee', 'Advanced'];
const PAGE_SIZE = 10;

export default function LegislationClient() {
  const [search, setSearch] = useState('');
  const [domainFilter, setDomainFilter] = useState<string[]>([]);
  const [chamberFilter, setChamberFilter] = useState<string[]>([]);
  const [statusTab, setStatusTab] = useState('');
  const [selectedBill, setSelectedBill] = useState<Bill | null>(null);
  const [page, setPage] = useState(0);

  useEffect(() => {
    setPage(0);
  }, [search, domainFilter, chamberFilter, statusTab]);

  const filteredBills = useMemo(() => {
    return BILLS.filter((b) => {
      const q = search.toLowerCase();
      const matchesSearch =
        !q ||
        b.title.toLowerCase().includes(q) ||
        b.number.toLowerCase().includes(q) ||
        b.summary.toLowerCase().includes(q) ||
        b.sponsor.toLowerCase().includes(q);
      const matchesDomain =
        domainFilter.length === 0 || b.domains.some((d) => domainFilter.includes(d));
      const matchesChamber =
        chamberFilter.length === 0 || chamberFilter.includes(b.chamber);
      const matchesStatus =
        statusTab === '' ||
        (statusTab === 'active' ? ACTIVE_STATUSES.includes(b.status) : b.status === statusTab);
      return matchesSearch && matchesDomain && matchesChamber && matchesStatus;
    });
  }, [search, domainFilter, chamberFilter, statusTab]);

  const totalPages = Math.ceil(filteredBills.length / PAGE_SIZE);
  const pagedBills = filteredBills.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  function toggleDomain(d: string) {
    setDomainFilter((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]
    );
  }

  function toggleChamber(c: string) {
    setChamberFilter((prev) =>
      prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]
    );
  }

  return (
    <div className="container legislation-layout">
      {/* Filters sidebar */}
      <aside className="legislation-sidebar">
        <div className="legislation-filter-section">
          <h3 className="legislation-filter-heading">Search Bills</h3>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Title, number, sponsor…"
            className="legislation-search-input"
            aria-label="Search legislation"
          />
        </div>

        <div className="legislation-filter-section">
          <h3 className="legislation-filter-heading">Equity Domain</h3>
          <div className="legislation-filter-chips">
            {ALL_DOMAINS.map((d) => (
              <button
                key={d}
                onClick={() => toggleDomain(d)}
                className={`legislation-chip${domainFilter.includes(d) ? ' legislation-chip--active' : ''}`}
                style={
                  domainFilter.includes(d)
                    ? { background: DOMAIN_COLORS[d], borderColor: DOMAIN_COLORS[d], color: '#fff' }
                    : {}
                }
              >
                {DOMAIN_LABELS[d]}
              </button>
            ))}
          </div>
        </div>

        <div className="legislation-filter-section">
          <h3 className="legislation-filter-heading">Chamber</h3>
          <div className="legislation-filter-chips">
            {ALL_CHAMBERS.map((c) => (
              <button
                key={c}
                onClick={() => toggleChamber(c)}
                className={`legislation-chip${chamberFilter.includes(c) ? ' legislation-chip--active' : ''}`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <button
          onClick={() => {
            setSearch('');
            setDomainFilter([]);
            setChamberFilter([]);
            setStatusTab('');
          }}
          className="legislation-clear-btn"
        >
          Clear filters
        </button>
      </aside>

      {/* Bill list */}
      <main className="legislation-main">
        {/* Status tabs */}
        <div className="legislation-status-tabs" role="tablist" aria-label="Filter by status">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={statusTab === tab.id}
              onClick={() => setStatusTab(tab.id)}
              className={`legislation-status-tab${statusTab === tab.id ? ' legislation-status-tab--active' : ''}`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="legislation-results-header">
          <span className="legislation-count">
            {filteredBills.length} bill{filteredBills.length !== 1 ? 's' : ''}
            {totalPages > 1 && ` · page ${page + 1} of ${totalPages}`}
          </span>
        </div>

        {filteredBills.length === 0 ? (
          <div className="legislation-empty">No bills match your filters.</div>
        ) : (
          <ul className="legislation-list">
            {pagedBills.map((bill) => (
              <li key={bill.id}>
                <button
                  className={`legislation-bill-card${selectedBill?.id === bill.id ? ' legislation-bill-card--selected' : ''}`}
                  onClick={() => setSelectedBill(selectedBill?.id === bill.id ? null : bill)}
                >
                  <div className="legislation-bill-header">
                    <span className="legislation-bill-number">{bill.number}</span>
                    <span
                      className="legislation-status-badge"
                      style={{ background: STATUS_COLORS[bill.status] ?? '#71767a' }}
                    >
                      {bill.status}
                    </span>
                  </div>
                  <div className="legislation-bill-title">{bill.title}</div>
                  <div className="legislation-bill-meta">
                    {bill.session} · {bill.sponsor}
                  </div>
                  <div className="legislation-domain-tags">
                    {bill.domains.map((d) => (
                      <span
                        key={d}
                        className="legislation-domain-tag"
                        style={{ background: DOMAIN_COLORS[d] ?? '#005ea2' }}
                      >
                        {DOMAIN_LABELS[d]}
                      </span>
                    ))}
                  </div>

                  {selectedBill?.id === bill.id && (
                    <div className="legislation-bill-detail">
                      <p className="legislation-bill-summary">{bill.summary}</p>
                      <dl className="legislation-bill-dl">
                        <dt>Introduced</dt>
                        <dd>
                          {new Date(bill.introduced).toLocaleDateString('en-US', {
                            year: 'numeric',
                            month: 'long',
                            day: 'numeric',
                          })}
                        </dd>
                        <dt>Last Action</dt>
                        <dd>{bill.lastAction}</dd>
                        <dt>Chamber</dt>
                        <dd>{bill.chamber}</dd>
                      </dl>
                    </div>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="legislation-pagination" role="navigation" aria-label="Pagination">
            <button
              className="legislation-page-btn"
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0}
              aria-label="Previous page"
            >
              ← Prev
            </button>
            {Array.from({ length: totalPages }, (_, i) => (
              <button
                key={i}
                className={`legislation-page-btn${page === i ? ' legislation-page-btn--active' : ''}`}
                onClick={() => setPage(i)}
                aria-current={page === i ? 'page' : undefined}
                aria-label={`Page ${i + 1}`}
              >
                {i + 1}
              </button>
            ))}
            <button
              className="legislation-page-btn"
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              disabled={page === totalPages - 1}
              aria-label="Next page"
            >
              Next →
            </button>
          </div>
        )}

        <p className="legislation-disclaimer">
          Bill data is updated periodically. For official legislative status, visit{' '}
          <a href="https://nebraskalegislature.gov" target="_blank" rel="noopener noreferrer">
            nebraskalegislature.gov
          </a>{' '}
          or{' '}
          <a href="https://congress.gov" target="_blank" rel="noopener noreferrer">
            congress.gov
          </a>
          .
        </p>
      </main>
    </div>
  );
}
