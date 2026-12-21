// B25140 -> housing indicators (see ../_shared-hde/catalog.mjs). Idempotent; raw responses cached.
// Usage: node scripts/data-pull/housing/b25140.mjs [state,county,place,zcta,tract] [year,year]
import { cli } from '../_shared-hde/engine.mjs';
await cli('B25140');
