export default function ResultsToolbar({ geo }: { geo: string }) {
  return (
    <div className="results-toolbar">
      <span className="results-toolbar__geo">
        {geo ? `Results for: ${geo}` : 'Nebraska — Statewide'}
      </span>
      <div className="results-toolbar__actions">
        <button className="btn btn--outline">Download CSV</button>
        <button className="btn btn--primary">Share</button>
      </div>
    </div>
  );
}
