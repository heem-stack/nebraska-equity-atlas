// Must be imported FIRST: points the shared census-verify client at this session's own cache (key-free raw responses only) and records time + peak RSS at exit (machine-efficiency protocol rule 6).
process.env.CENSUS_VERIFY_SCRATCH = process.env.CENSUS_VERIFY_SCRATCH || 'C:/Users/meeha/gate-scratch/stat-verify/topic-race-counts';
process.env.CENSUS_VERIFY_GAP_MS = process.env.CENSUS_VERIFY_GAP_MS || '300';
export const SCRATCH = process.env.CENSUS_VERIFY_SCRATCH;
const t0 = Date.now();
process.on('exit', () => {
  if (process.env.RC_QUIET_TIMING) return;
  const ru = process.resourceUsage();
  console.error(`[timing] ${process.argv[1].split(/[\\/]/).pop()} wall=${((Date.now() - t0) / 1000).toFixed(1)}s cpu=${((ru.userCPUTime + ru.systemCPUTime) / 1e6).toFixed(1)}s peakRSS=${Math.round(ru.maxRSS / 1024)}MB`);
});
