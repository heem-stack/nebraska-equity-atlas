'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { loadIndicatorRegistry, type Registry } from '@/lib/indicator-registry';
import { topicsForDomain, topicSeriesOf, type AnalyzeTopic } from '@/lib/analyze-topics';
import { loadTopicRows } from '@/lib/analyze-topic-data';
import { headlineFigure, type TopicFigure } from '@/lib/analyze-topic-figures';
import { geoShardTarget } from '@/lib/analyze-geo-shard';
import { canonicalUnit } from '@/lib/data-guards';
import { inferSourceFamily } from '@/lib/reliability';
import { cellReliabilityMarked } from '@/lib/cell-precision';
import type { DecodedRow } from '@/lib/geo-shard';
import RaceBasisNote from '@/components/race-basis-note';

/**
 * The Phase 2 and 3 topics of an Analyze page (R-2 a10). Analyze's tool cards read a fixed list of series; each topic below has many more, all served
 * from the registry and the shards. A topic opens on request (nothing is fetched before), then shows its one or two headline measures for the selected
 * geography (one year, one row per published race group, with the reliability mark) and every measure of the topic once, with links to the pages that chart,
 * map and download them.
 */
const RACE_LABEL: Record<string, string> = { black: 'Black', white: 'White', hispanic: 'Hispanic', asian: 'Asian', aian: 'American Indian and Alaska Native', nhpi: 'Native Hawaiian and Pacific Islander', multiracial: 'Two or more races' };
const btn: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: '0.5rem', width: '100%', minHeight: '44px', padding: '8px 12px', textAlign: 'left', background: '#fff', border: '1px solid var(--g-border, #dfe1e2)', borderRadius: '6px', cursor: 'pointer', fontSize: '0.9375rem', fontWeight: 700 };
const linkBox: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', minHeight: '44px', padding: '0 4px' };

type Loaded = { registry: Registry; rows: DecodedRow[] };

function TopicBody({ topic, geoId, geoName }: { topic: AnalyzeTopic; geoId: string; geoName: string | null }) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'failed' } | ({ status: 'ready' } & Loaded)>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const where = geoName ?? 'Nebraska';
  useEffect(() => {
    let live = true;
    setState({ status: 'loading' });
    Promise.all([loadIndicatorRegistry(), loadTopicRows(geoId)]).then(
      ([registry, rows]) => { if (live) setState({ status: 'ready', registry, rows }); },
      () => { if (live) setState({ status: 'failed' }); },
    );
    return () => { live = false; };
  }, [geoId, attempt]);

  const labels = useMemo(() => {
    if (state.status !== 'ready') return [] as string[];
    return Array.from(new Set(topicSeriesOf(topic.id, state.registry).map((id) => state.registry.label(id)))).sort((a, b) => a.localeCompare(b));
  }, [state, topic.id]);

  if (state.status === 'loading') return <p data-topic-body="loading" role="status" style={{ margin: '0.5rem 0' }}>Loading {topic.label.toLowerCase()}…</p>;
  if (state.status === 'failed') {
    return (
      <div data-topic-body="failed" role="alert" style={{ margin: '0.5rem 0' }}>
        <p style={{ margin: '0 0 0.5rem' }}>The figures for {where} could not be loaded. This is a loading problem, not a finding that there are no data.</p>
        <button type="button" data-retry onClick={() => setAttempt((a) => a + 1)} style={{ ...btn, width: 'auto', fontWeight: 600 }}>Try again</button>
      </div>
    );
  }
  const { registry, rows } = state;
  const level = geoId === 'NE' ? 'state' : geoShardTarget(geoId)?.level ?? 'state';
  const figures: TopicFigure[] = topic.headline.map((id) => headlineFigure(rows, id));
  return (
    <div data-topic-body="ready" style={{ margin: '0.5rem 0' }}>
      {topic.headline.length === 0 ? (
        <p style={{ margin: '0 0 0.75rem' }}>This topic describes who lives where: counts and shares of who lives where, not gaps between groups, so it has no headline comparison. Every measure is listed below.</p>
      ) : (
        <>
          <p style={{ margin: '0 0 0.5rem', fontSize: '0.875rem' }}>Headline measures for {where}. One year per measure; a group is listed only when the source publishes its figure for that year.</p>
          {figures.map((f) => {
            const meta = registry.get(f.id);
            const title = registry.label(f.id);
            return (
              <div key={f.id} data-headline={f.id} style={{ margin: '0 0 1rem' }}>
                <table style={{ borderCollapse: 'collapse', width: '100%', maxWidth: '36rem', fontSize: '0.875rem' }}>
                  <caption style={{ textAlign: 'left', fontWeight: 700, padding: '0 0 4px' }}>
                    {title}{f.yearLabel ? <span data-year style={{ fontWeight: 400 }}> ({f.yearLabel})</span> : null}
                  </caption>
                  <tbody>
                    {f.groups.map((g) => {
                      const shown = registry.format(f.id, undefined, g.value);
                      const rc = cellReliabilityMarked({
                        value: g.value, moe: g.moe ?? null, se: g.se ?? null, unit: canonicalUnit(meta?.unit) ?? null, source_family: inferSourceFamily(meta?.source),
                        geography_level: level, race: g.race, year: f.yearLabel, precision_basis: meta?.precision_basis ?? null, n_numerator: g.numerator ?? null, n_denominator: g.denominator ?? null, quality_flag: g.qualityFlag ?? null,
                      }, shown);
                      return (
                        <tr key={g.race} style={{ borderTop: '1px solid #dfe1e2' }}>
                          <th scope="row" style={{ textAlign: 'left', fontWeight: 400, padding: '6px 8px 6px 0' }}>{RACE_LABEL[g.race] ?? g.race}</th>
                          <td style={{ padding: '6px 0' }} title={rc.title || undefined}>
                            {rc.text}{rc.badge ? <span data-reliability={rc.status} style={{ marginLeft: '0.5rem', fontSize: '0.75rem', color: '#565C65' }}>{rc.badge}</span> : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {f.groups.length === 0 ? <p style={{ margin: '0.25rem 0 0' }}>Not published for {where}.</p> : null}
              </div>
            );
          })}
          <RaceBasisNote ids={topic.headline as string[]} registry={registry} />
        </>
      )}
      <p style={{ margin: '0.75rem 0 0.25rem' }}>
        <button type="button" data-all-toggle aria-expanded={showAll} onClick={() => setShowAll((v) => !v)} style={{ ...btn, width: 'auto', fontWeight: 600 }}>
          {showAll ? 'Hide' : 'Show'} all {labels.length} measures in this topic
        </button>
      </p>
      {showAll ? (
        <ul data-all-list style={{ maxHeight: '22rem', overflowY: 'auto', margin: '0.25rem 0 0.75rem', paddingLeft: '1.25rem', fontSize: '0.875rem' }}>
          {labels.map((l) => <li key={l}>{l}</li>)}
        </ul>
      ) : null}
      <p style={{ margin: '0.25rem 0 0', fontSize: '0.875rem' }}>
        <a href="/results" style={linkBox}>See a place in Results</a>{' · '}
        <a href="/analyze/compare" style={linkBox}>Chart any measure in Compare</a>{' · '}
        <a href="/downloads" style={linkBox}>Download the data</a>
      </p>
    </div>
  );
}

export default function AnalyzeTopicPanel({ domain, geoId, geoName }: { domain: string; geoId: string; geoName: string | null }) {
  const topics = topicsForDomain(domain);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const flip = useCallback((id: string) => setOpen((o) => ({ ...o, [id]: !o[id] })), []);
  if (topics.length === 0) return null;
  return (
    <section data-testid="topic-panel" aria-labelledby="az-topic-heading" style={{ margin: 'var(--space-6, 1.5rem) 0' }}>
      <h2 id="az-topic-heading" style={{ fontSize: '1.125rem', margin: '0 0 0.25rem' }}>More measures on these topics</h2>
      <p style={{ margin: '0 0 0.75rem', fontSize: '0.875rem', color: 'var(--g-ink-light)' }}>
        The tools above read a fixed list of series. Each topic here holds many more, all in the atlas. Open a topic for its headline figures and every measure it has.
      </p>
      {topics.map((t) => {
        const isOpen = !!open[t.id];
        return (
          <div key={t.id} data-topic={t.id} style={{ margin: '0 0 0.5rem' }}>
            <button type="button" data-topic-toggle aria-expanded={isOpen} aria-controls={`az-topic-${t.id}`} onClick={() => flip(t.id)} style={{ ...btn, minHeight: '44px' }}>
              <span>{t.label}</span>
              <span style={{ fontWeight: 400, fontSize: '0.8125rem', color: 'var(--g-ink-light)' }}>{t.blurb}</span>
            </button>
            {isOpen ? <div id={`az-topic-${t.id}`}><TopicBody topic={t} geoId={geoId} geoName={geoName} /></div> : null}
          </div>
        );
      })}
    </section>
  );
}
