// B14007 -> education indicators (see ../_shared-hde/catalog.mjs). Idempotent; raw responses cached.
// Usage: node scripts/data-pull/education/b14007.mjs [state,county,place,zcta,tract] [year,year]
import { cli } from '../_shared-hde/engine.mjs';
await cli('B14007');
