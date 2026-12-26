'use client';
/**
 * <CnaCoveragePanel /> -- every race group and every year the Atlas publishes for ONE indicator at the geography being assessed
 * (lib/cna-coverage.ts). A summary sentence (focal group against the reference) is always visible; the per-group table of any year and the
 * full race x year matrix open on demand. A group or year with no number says why (suppressed, not reliable, not published, not carried),
 * never a blank and never a guess.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Registry } from '@/lib/indicator-registry';
import { RELIABILITY_LEGEND, STATUS_PRESENTATION, withheldText } from '@/lib/reliability-display';
import type { ReliabilityStatus } from '@/lib/reliability';
import {
  defaultYear,
  focalReading,
  focalSentence,
  formatCellValue,
  overlapNote,
  raceLabel,
  raceTable,
  trendRows,
  vintageLabel,
  yearCoverage,
  type IndicatorCoverage,
  type RaceRow,
} from '@/lib/cna-coverage';

export type CoverageLoad = 'idle' | 'loading' | 'ready' | 'missing' | 'error';

interface Props {
  blocks: IndicatorCoverage[];
  geoName: string;
  focal: string;
  reference: string;
  registry: Registry | null;
  /** state of the geography's shard fetch */
  load: CoverageLoad;
  /** the curated ids this indicator is bound to that the geography's shard does not carry (stated, not hidden) */
  missingIds?: string[];
  idPrefix: string;
  /** the Nebraska series of the same indicator: the estimate offered when a local value is too thin or unreliable to use (standard section 6) */
  fallbackFor?: (cov: IndicatorCoverage) => IndicatorCoverage | null;
}

const th: React.CSSProperties = { textAlign: 'left', fontWeight: 700, padding: '4px 8px', borderBottom: '1px solid #DFE1E2', whiteSpace: 'nowrap', background: '#F8F9FA' };
const td: React.CSSProperties = { padding: '4px 8px', borderBottom: '1px solid #F0F0F0', verticalAlign: 'top' };

function statusText(r: RaceRow): string {
  if (r.value != null) return '';
  if (r.status === 'suppressed') return 'Withheld (suppressed)';
  if (r.status === 'unreliable') return 'Withheld (not reliable)';
  if (r.status === 'not_published') return 'Not published';
  return r.inSource ? 'No value this year' : 'Not carried here';
}

const MARK: Partial<Record<ReliabilityStatus, string>> = { use_with_caution: '*', unknown: '\u2020', modeled: 'm' };

function badgeOf(r: RaceRow): string {
  return r.reliability ? STATUS_PRESENTATION[r.reliability].badge : '';
}

function intervalOf(cov: IndicatorCoverage, ci: [number, number] | null, registry: Registry | null): string {
  return ci ? `95% interval ${formatCellValue(cov, Math.max(0, ci[0]), registry)} to ${formatCellValue(cov, ci[1], registry)}` : '';
}

function verdictText(r: RaceRow, ref: string): string {
  if (r.ratioToReference == null && r.differenceToReference == null && r.ratioNote) return r.ratioNote;
  if (r.ratioToReference != null) {
    const v = r.verdict === 'worse' ? ', fares worse' : r.verdict === 'better' ? ', fares better' : r.verdict === 'about_equal' ? ', about the same' : r.verdict === 'not_different' ? ', not statistically different (90% level)' : '';
    return `${r.ratioStatus === 'use_with_caution' ? 'about ' : ''}${r.ratioToReference.toFixed(2)}\u00d7 ${raceLabel(ref)}${r.ratioCi95 ? ` (95% interval ${r.ratioCi95[0].toFixed(2)} to ${r.ratioCi95[1].toFixed(2)})` : ''}${v}`;
  }
  if (r.differenceToReference != null) {
    const v = r.verdict === 'worse' ? ', fares worse' : r.verdict === 'better' ? ', fares better' : r.verdict === 'not_different' ? ', not statistically different (90% level)' : '';
    return `${r.differenceToReference >= 0 ? '+' : '\u2212'}${Math.abs(r.differenceToReference).toLocaleString('en-US', { maximumFractionDigits: 2 })} vs ${raceLabel(ref)}${v}`;
  }
  return '';
}

function Block({ cov, focal, reference, registry, idPrefix, geoName, fallbackFor }: { cov: IndicatorCoverage; focal: string; reference: string; registry: Registry | null; idPrefix: string; geoName: string; fallbackFor?: (cov: IndicatorCoverage) => IndicatorCoverage | null }) {
  const [year, setYear] = useState<string | null>(null);
  const yk = year ?? defaultYear(cov);
  const fallback = fallbackFor ? fallbackFor(cov) : null;
  const table = useMemo(() => (yk ? raceTable(cov, yk, registry, reference, { fallback, areaName: geoName }) : null), [cov, yk, registry, reference, fallback, geoName]);
  const trend = useMemo(() => trendRows(cov, { includeGaps: true }), [cov]);
  const years = useMemo(() => yearCoverage(cov), [cov]);
  const note = overlapNote(cov);
  const reasonCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of cov.races) for (const c of Object.values(cov.byRace[r] ?? {})) if (c.status !== 'published') m.set(c.reason ?? c.status, (m.get(c.reason ?? c.status) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [cov]);
  const sid = `${idPrefix}-${`${cov.id}-${cov.measure}`.replace(/[^a-z0-9]+/gi, '-')}`;
  return (
    <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px dashed #DFE1E2' }} data-testid="cna-coverage-block">
      <div style={{ fontSize: 12, fontWeight: 700, color: '#1B1B1B' }}>
        {cov.title} <span style={{ fontWeight: 400, color: '#71767A' }}>&middot; {cov.years.length} year{cov.years.length === 1 ? '' : 's'}, {cov.races.length} group{cov.races.length === 1 ? '' : 's'}</span>
      </div>
      {!cov.registered && (
        <div style={{ fontSize: 11, color: '#71767A', fontStyle: 'italic' }}>This series has no registry entry, so its values are listed but not compared across groups.</div>
      )}
      {table && yk && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '6px 0', flexWrap: 'wrap' }}>
            <label htmlFor={`${sid}-year`} style={{ fontSize: 12, fontWeight: 600 }}>Year shown</label>
            <select
              id={`${sid}-year`}
              value={yk}
              onChange={(e) => setYear(e.target.value)}
              style={{ minHeight: 44, border: '1px solid #A9AEB1', borderRadius: 4, padding: '4px 8px', fontSize: 13 }}
            >
              {[...cov.years].sort((a, b) => b.sort - a.sort).map((y) => (
                <option key={y.key} value={y.key}>{vintageLabel(cov, y.key)}</option>
              ))}
            </select>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%' }}>
              <caption style={{ textAlign: 'left', fontSize: 11, color: '#71767A', paddingBottom: 4 }}>
                {cov.title}, {table.vintage}: every race group; reference group {raceLabel(reference)}
              </caption>
              <thead>
                <tr>
                  <th scope="col" style={th}>Group</th>
                  <th scope="col" style={th}>Value</th>
                  <th scope="col" style={th}>Compared with {raceLabel(reference)}</th>
                  <th scope="col" style={th}>Rank by estimate (1 = best)</th>
                  <th scope="col" style={th}>Status</th>
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r) => {
                  if (r.kind === 'not_a_race' && r.status === 'absent') return null;
                  const isFocal = r.race === focal;
                  return (
                    <tr key={r.race} style={isFocal ? { background: '#F0F8FF' } : undefined} data-testid={`cna-race-row-${r.race}`}>
                      <th scope="row" style={{ ...td, fontWeight: isFocal ? 700 : 600, textAlign: 'left' }}>{r.label}</th>
                      <td style={td} aria-label={r.value != null ? `${r.display}${badgeOf(r) ? `, ${badgeOf(r)}` : ''}` : undefined}>
                        {r.value != null ? <strong>{r.display}</strong> : <span style={{ color: '#71767A' }}>n/a</span>}
                        {r.value != null && r.moe != null && <span style={{ color: '#71767A' }}> &plusmn;{formatCellValue(cov, r.moe, registry)}</span>}
                        {r.value != null && badgeOf(r) ? (
                          <div style={{ fontSize: 11, color: '#565C65' }} title={r.reliability ? STATUS_PRESENTATION[r.reliability].note : undefined} data-testid="cna-reliability-badge">
                            {badgeOf(r)}{r.reliability === 'use_with_caution' && r.ci95 ? `: ${intervalOf(cov, r.ci95, registry)}` : ''}
                          </div>
                        ) : null}
                      </td>
                      <td style={td}>{verdictText(r, reference)}</td>
                      <td style={td}>
                        {r.rank != null ? `${r.rank} of ${table.rankedCount}` : ''}
                        {r.rank != null && r.rankTies ? <div style={{ fontSize: 11, color: '#565C65' }} data-testid="cna-rank-ties">not statistically different from {r.rankTies} other group{r.rankTies === 1 ? '' : 's'}</div> : null}
                      </td>
                      <td style={{ ...td, color: '#565C65' }}>
                        {statusText(r)}
                        {r.value == null && r.reliability && r.reliability !== 'reliable' && withheldText({ status: r.reliability, reason: r.reason ?? '' }) ? <div style={{ fontSize: 11, fontWeight: 600 }}>{withheldText({ status: r.reliability, reason: r.reason ?? '' })}</div> : null}
                        {r.reason ? <div style={{ fontSize: 11 }}>{r.reason}</div> : null}
                        {r.fallback ? <div style={{ fontSize: 11, color: '#1B1B1B' }} data-testid="cna-fallback">{r.fallback.sentence} Nebraska: <strong>{r.fallback.display}</strong> ({r.fallback.vintage}); not a measurement of {geoName}.</div> : null}
                        {r.earlier ? <div style={{ fontSize: 11 }}>Latest earlier value {r.earlier.display} ({r.earlier.vintage}); not comparable with {table.vintage}</div> : null}
                        {r.kind === 'combined' ? <div style={{ fontSize: 11 }}>Combined group that overlaps the others; not ranked.</div> : null}
                        {r.kind === 'not_a_race' ? <div style={{ fontSize: 11 }}>Not a race group; not compared.</div> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p style={{ fontSize: 11, color: '#565C65', margin: '6px 0 0' }} data-testid="cna-year-coverage"><strong>Years:</strong> {years.note}</p>
      <details style={{ marginTop: 8 }}>
        <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 600, color: '#005EA2', minHeight: 24 }}>All {cov.years.length} year{cov.years.length === 1 ? '' : 's'} by group{years.missing.length ? ` (and ${years.missing.length} not published)` : ''}</summary>
        <div style={{ overflowX: 'auto', marginTop: 6 }}>
          <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%' }}>
            <caption style={{ textAlign: 'left', fontSize: 11, color: '#71767A', paddingBottom: 4 }}>
              {cov.title}: every year the source publishes, newest first. &ldquo;withheld&rdquo; = suppressed or not reliable; &ldquo;&mdash;&rdquo; = the source has no row.
            </caption>
            <thead>
              <tr>
                <th scope="col" style={th}>Year</th>
                {cov.races.map((r) => <th key={r} scope="col" style={th}>{raceLabel(r)}</th>)}
              </tr>
            </thead>
            <tbody>
              {trend.map((row) => row.gap ? (
                <tr key={row.yearKey} data-testid="cna-year-gap">
                  <th scope="row" style={{ ...td, textAlign: 'left', fontWeight: 600, whiteSpace: 'nowrap' }}>{row.vintage}</th>
                  <td style={{ ...td, color: '#71767A', fontStyle: 'italic' }} colSpan={Math.max(1, cov.races.length)}>Not published: {row.gap}</td>
                </tr>
              ) : (
                <tr key={row.yearKey}>
                  <th scope="row" style={{ ...td, textAlign: 'left', fontWeight: 600, whiteSpace: 'nowrap' }}>{row.vintage}</th>
                  {cov.races.map((r) => {
                    const c = row.cells[r];
                    return (
                      <td key={r} style={td} title={c && c.status !== 'published' ? c.reason : undefined}>
                        {!c ? '\u2014' : c.status === 'published' ? <>{formatCellValue(cov, c.value, registry)}{MARK[c.reliability] ? <sup title={STATUS_PRESENTATION[c.reliability].badge}>{MARK[c.reliability]}</sup> : null}</> : <span style={{ color: '#71767A' }}>{c.status === 'not_published' ? 'n/a' : 'withheld'}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {reasonCounts.length > 0 && (
          <p style={{ fontSize: 11, color: '#565C65', margin: '6px 0 0' }}>
            Cells with no number: {reasonCounts.map(([reason, n]) => `${reason} (${n})`).join('; ')}.
          </p>
        )}
      </details>
      <p style={{ fontSize: 11, color: '#565C65', margin: '6px 0 0' }} data-testid="cna-reliability-legend">
        {RELIABILITY_LEGEND} In the year table, * = use with caution, &dagger; = reliability not reported, m = modeled estimate.
      </p>
      {note && <p style={{ fontSize: 11, color: '#565C65', margin: '6px 0 0' }}>{note}</p>}
      <p style={{ fontSize: 11, color: '#565C65', margin: '4px 0 0' }}><strong>Race basis:</strong> {cov.raceBasisCaption}</p>
    </div>
  );
}

export default function CnaCoveragePanel({ blocks, geoName, focal, reference, registry, load, missingIds, idPrefix, fallbackFor }: Props) {
  const [open, setOpen] = useState(false);
  // classifying a series (lib/reliability.ts, exact intervals) takes a moment per card: each card computes its summary in its own task,
  // so a page of cards paints at once and fills in without freezing the page
  const [summary, setSummary] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    setSummary(undefined);
    const id = setTimeout(() => setSummary(computeSummary()), 0);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks, focal, reference, registry, geoName, fallbackFor]);
  function computeSummary(): string | null {
    for (const cov of blocks) {
      const reading = focalReading(cov, focal, reference, registry, null, { fallback: fallbackFor?.(cov) ?? null, areaName: geoName });
      if (reading?.complete) return `${geoName}: ${focalSentence(cov, reading, registry)}`;
    }
    const cov = blocks[0];
    if (!cov) return null;
    const reading = focalReading(cov, focal, reference, registry, null, { fallback: fallbackFor?.(cov) ?? null, areaName: geoName });
    if (reading) return `${geoName}: ${focalSentence(cov, reading, registry)} A comparison needs a published value for both groups in the same year.`;
    return `${geoName}: the Atlas holds no value for ${raceLabel(focal)} or ${raceLabel(reference)} in this series.`;
  }

  if (load === 'loading' || load === 'idle') {
    return <div data-testid="cna-coverage" style={{ fontSize: 11, color: '#71767A', marginTop: 6 }}>Loading {geoName} data for every race group and year&hellip;</div>;
  }
  if (load === 'error') {
    return <div data-testid="cna-coverage" role="alert" style={{ fontSize: 11, color: '#D54309', marginTop: 6 }}>The {geoName} data could not be loaded, so no race-group or year figures are shown here. Reload the page to try again.</div>;
  }
  if (load === 'missing') {
    return <div data-testid="cna-coverage" style={{ fontSize: 11, color: '#71767A', marginTop: 6 }}>The Atlas has no data file for {geoName}; no race-group or year figures can be shown.</div>;
  }
  if (blocks.length === 0) {
    return (
      <div data-testid="cna-coverage" style={{ fontSize: 11, color: '#71767A', marginTop: 6, fontStyle: 'italic' }}>
        The Atlas holds no {geoName} series for this indicator{missingIds && missingIds.length ? ` (${missingIds.length} linked series not published at this geography)` : ''}; only the Nebraska statewide figure above applies.
      </div>
    );
  }
  // counts the source itself gives (no classification needed); the standard may withhold some of the values that are counted here
  const totals = blocks.reduce((a, b) => ({ p: a.p + b.sourceCounts.withValue, w: a.w + b.sourceCounts.withheldBySource }), { p: 0, w: 0 });
  return (
    <div style={{ marginTop: 8 }} data-testid="cna-coverage">
      {summary === undefined ? <div style={{ fontSize: 12, color: '#71767A' }} data-testid="cna-summary-pending">Checking the reliability of the {geoName} figures&hellip;</div> : summary && <div style={{ fontSize: 12, color: '#1B1B1B' }}><strong>{summary}</strong></div>}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        style={{ marginTop: 6, minHeight: 44, background: '#fff', color: '#005EA2', border: '1px solid #005EA2', borderRadius: 4, padding: '6px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
      >
        {open ? 'Hide' : 'Show'} all race groups and years ({totals.p.toLocaleString('en-US')} value{totals.p === 1 ? '' : 's'} from the source, {totals.w.toLocaleString('en-US')} withheld or not published by it)
      </button>
      {open && blocks.map((cov) => <Block key={cov.key} cov={cov} focal={focal} reference={reference} registry={registry} idPrefix={idPrefix} geoName={geoName} fallbackFor={fallbackFor} />)}
    </div>
  );
}
