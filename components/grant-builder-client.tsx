'use client';

import { useState } from 'react';
import type { IndicatorRow } from '@/lib/types';
import type { GeoCrosswalkEntry } from '@/lib/data';
import { buildGrantDoc } from '@/lib/grant-doc';

interface GrantBuilderClientProps {
  data?: IndicatorRow[];
  geoData?: GeoCrosswalkEntry[];
}

export default function GrantBuilderClient({ data: _data, geoData: _geoData }: GrantBuilderClientProps) {
  const [title, setTitle] = useState('');
  const [organization, setOrganization] = useState('');
  const [amount, setAmount] = useState(0);
  const [narrative, setNarrative] = useState('');
  const [exporting, setExporting] = useState(false);

  async function handleExport() {
    setExporting(true);
    try {
      const blob = await buildGrantDoc({ title, organization, amount, narrative });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'grant-application.docx';
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  }

  return (
    <section style={{ maxWidth: 700, margin: '2rem auto', padding: '0 1.5rem' }}>
      <h2>Grant Builder</h2>
      <label style={{ display: 'block', marginBottom: '1rem' }}>
        <span style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem' }}>Grant Title</span>
        <input
          value={title}
          onChange={e => setTitle(e.target.value)}
          style={{ width: '100%', padding: '0.5rem', border: '1px solid #DFE1E2' }}
        />
      </label>
      <label style={{ display: 'block', marginBottom: '1rem' }}>
        <span style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem' }}>Organization</span>
        <input
          value={organization}
          onChange={e => setOrganization(e.target.value)}
          style={{ width: '100%', padding: '0.5rem', border: '1px solid #DFE1E2' }}
        />
      </label>
      <label style={{ display: 'block', marginBottom: '1rem' }}>
        <span style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem' }}>Amount Requested ($)</span>
        <input
          type="number"
          value={amount}
          onChange={e => setAmount(Number(e.target.value))}
          style={{ width: '100%', padding: '0.5rem', border: '1px solid #DFE1E2' }}
        />
      </label>
      <label style={{ display: 'block', marginBottom: '1rem' }}>
        <span style={{ display: 'block', fontWeight: 600, marginBottom: '0.25rem' }}>Project Narrative</span>
        <textarea
          value={narrative}
          onChange={e => setNarrative(e.target.value)}
          rows={8}
          style={{ width: '100%', padding: '0.5rem', border: '1px solid #DFE1E2' }}
        />
      </label>
      <button
        onClick={handleExport}
        disabled={exporting}
        style={{
          backgroundColor: '#005EA2',
          color: '#fff',
          padding: '0.5rem 1.5rem',
          border: 'none',
          cursor: 'pointer',
        }}
      >
        {exporting ? 'Generating...' : 'Export as .docx'}
      </button>
    </section>
  );
}
