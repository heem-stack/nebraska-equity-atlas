'use client';

import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell,
  ResponsiveContainer, ReferenceLine,
} from 'recharts';

export interface AnalyzeBarRow { race_group: string; rate: number }

function fmtDollar(n: number): string {
  return (n < 0 ? '-' : '') + '$' + Math.abs(Number(n)).toLocaleString('en-US', { maximumFractionDigits: 0 });
}

export default function AnalyzeBarChart({ rows, unit, label, hp2030Target, targetLabel = 'HP2030', colors }: { rows: AnalyzeBarRow[]; unit: string; label: string; hp2030Target: number | null; /** what the reference line is: 'HP2030' for a Healthy People 2030 objective, else 'White non-Hispanic' (parity value) or 'U.S. comparison' */ targetLabel?: string; colors: Record<string, string> }) {
  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={rows} margin={{ top: 4, right: 8, left: 8, bottom: 55 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
        <XAxis dataKey="race_group" tick={{ fontSize: 9 }} interval={0} angle={-35} textAnchor="end" height={70} />
        <YAxis tick={{ fontSize: 10 }} tickFormatter={(v: number) => (unit === '$' ? fmtDollar(v) : Number(v).toLocaleString('en-US'))} />
        <Tooltip formatter={(v: number) => [unit === '$' ? fmtDollar(v) : v.toFixed(unit === '%' ? 1 : 2) + unit, label] as [string, string]} />
        <Bar dataKey="rate" radius={[3, 3, 0, 0]}>
          {rows.map((entry) => (
            <Cell key={entry.race_group} fill={colors[entry.race_group] ?? '#9CA3AF'} />
          ))}
        </Bar>
        {hp2030Target != null && (
          <ReferenceLine
            y={hp2030Target}
            stroke="#059669"
            strokeDasharray="6 3"
            strokeWidth={2}
            label={{ value: targetLabel + ': ' + (unit === '$' ? fmtDollar(Number(hp2030Target)) : '') + (unit === '$' ? '' : Number(hp2030Target).toLocaleString('en-US', { maximumFractionDigits: 2 }) + unit), position: 'insideTopRight', fontSize: 10, fill: '#059669', fontWeight: 600 }}
          />
        )}
      </BarChart>
    </ResponsiveContainer>
  );
}
