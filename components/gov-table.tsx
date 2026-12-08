import type { IndicatorRow } from '@/lib/types';

export default function GovTable({ rows }: { rows: IndicatorRow[] }) {
  if (!rows.length) return <p style={{ color: '#71767a' }}>No indicators found.</p>;

  return (
    <div className="gov-table-wrap">
      <table className="gov-table">
        <thead>
          <tr>
            <th>Indicator</th>
            <th>Domain</th>
            <th>Race Group</th>
            <th>Value</th>
            <th>Year</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              <td>{row.indicator_id.replace(/_/g, ' ')}</td>
              <td style={{ textTransform: 'capitalize' }}>{row.domain}</td>
              <td>{row.race_group}</td>
              <td>{row.value?.toLocaleString() ?? '—'}</td>
              <td>{row.year != null && !Number.isNaN(row.year) ? row.year : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
