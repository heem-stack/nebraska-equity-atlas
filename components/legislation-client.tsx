'use client';

import { useState, useMemo, useEffect } from 'react';

export interface Bill {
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
  Passed: '#2e8540',
  'Dead/Failed': '#d83933',
};

const ALL_DOMAINS = ['economics', 'education', 'health', 'housing', 'social_justice', 'population', 'civic'];
const ALL_CHAMBERS = ['Nebraska Unicameral', 'U.S. House', 'U.S. Senate'];
const STATUS_TABS = [
  { id: '', label: 'All' },
  { id: 'Introduced', label: 'Introduced' },
  { id: 'Passed', label: 'Passed' },
  { id: 'Dead/Failed', label: 'Failed' },
];
const PAGE_SIZE = 50;

export default function LegislationClient({ bills }: { bills: Bill[] }) {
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
    return bills.filter((b) => {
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
      const matchesStatus = statusTab === '' || b.status === statusTab;
      return matchesSearch && matchesDomain && matchesChamber && matchesStatus;
    });
  }, [bills, search, domainFilter, chamberFilter, statusTab]);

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
                        {bill.sponsor && (
                          <>
                            <dt>Sponsor</dt>
                            <dd>{bill.sponsor}</dd>
                          </>
                        )}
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
                      {bill.domains.length > 0 && (
                        <a
                          href={`/results?domain=${bill.domains[0]}`}
                          className="legislation-related-link"
                          onClick={(e) => e.stopPropagation()}
                        >
                          View related indicators →
                        </a>
                      )}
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
            {(() => {
              const pages: (number | 'ellipsis-start' | 'ellipsis-end')[] = [];
              if (totalPages <= 7) {
                for (let i = 0; i < totalPages; i++) pages.push(i);
              } else {
                pages.push(0);
                if (page > 2) pages.push('ellipsis-start');
                for (let i = Math.max(1, page - 1); i <= Math.min(totalPages - 2, page + 1); i++) pages.push(i);
                if (page < totalPages - 3) pages.push('ellipsis-end');
                pages.push(totalPages - 1);
              }
              return pages.map((p) =>
                p === 'ellipsis-start' || p === 'ellipsis-end' ? (
                  <span key={p} className="legislation-page-ellipsis">…</span>
                ) : (
                  <button
                    key={p}
                    className={`legislation-page-btn${page === p ? ' legislation-page-btn--active' : ''}`}
                    onClick={() => setPage(p)}
                    aria-current={page === p ? 'page' : undefined}
                    aria-label={`Page ${p + 1}`}
                  >
                    {p + 1}
                  </button>
                )
              );
            })()}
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
