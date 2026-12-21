// B01002 -> demographics indicators (see ../_shared-hde/catalog.mjs). Idempotent; raw responses cached.
// Usage: node scripts/data-pull/demographics/b01002.mjs [state,county,place,zcta,tract] [year,year]
import { cli } from '../_shared-hde/engine.mjs';
await cli('B01002');
