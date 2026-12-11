/**
 * SCHEMA-BUG-3: Append all 93 Nebraska counties to geo_crosswalk.json
 *
 * Run from the project root:
 *   node scripts/patch_geo_crosswalk_counties.mjs
 *
 * Idempotent — skips counties already present by geography_id.
 */

import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CROSSWALK_PATH = join(__dirname, '..', 'public', 'data', 'geo_crosswalk.json');

// FIPS 31001–31185 (odd numbers only) = 93 Nebraska counties
// Source: Census Bureau, ANSI/FIPS 6-4
const NE_COUNTIES = [
  { fips: '31001', name: 'Adams County',       cbsa: '' },
  { fips: '31003', name: 'Antelope County',    cbsa: '' },
  { fips: '31005', name: 'Arthur County',      cbsa: '' },
  { fips: '31007', name: 'Banner County',      cbsa: '' },
  { fips: '31009', name: 'Blaine County',      cbsa: '' },
  { fips: '31011', name: 'Boone County',       cbsa: '' },
  { fips: '31013', name: 'Box Butte County',   cbsa: '' },
  { fips: '31015', name: 'Boyd County',        cbsa: '' },
  { fips: '31017', name: 'Brown County',       cbsa: '' },
  { fips: '31019', name: 'Buffalo County',     cbsa: 'Kearney, NE' },
  { fips: '31021', name: 'Burt County',        cbsa: '' },
  { fips: '31023', name: 'Butler County',      cbsa: '' },
  { fips: '31025', name: 'Cass County',        cbsa: 'Omaha-Council Bluffs, NE-IA' },
  { fips: '31027', name: 'Cedar County',       cbsa: '' },
  { fips: '31029', name: 'Chase County',       cbsa: '' },
  { fips: '31031', name: 'Cherry County',      cbsa: '' },
  { fips: '31033', name: 'Cheyenne County',    cbsa: '' },
  { fips: '31035', name: 'Clay County',        cbsa: '' },
  { fips: '31037', name: 'Colfax County',      cbsa: '' },
  { fips: '31039', name: 'Cuming County',      cbsa: '' },
  { fips: '31041', name: 'Custer County',      cbsa: '' },
  { fips: '31043', name: 'Dakota County',      cbsa: 'Sioux City, IA-NE-SD' },
  { fips: '31045', name: 'Dawes County',       cbsa: '' },
  { fips: '31047', name: 'Dawson County',      cbsa: '' },
  { fips: '31049', name: 'Deuel County',       cbsa: '' },
  { fips: '31051', name: 'Dixon County',       cbsa: '' },
  { fips: '31053', name: 'Dodge County',       cbsa: '' },
  { fips: '31055', name: 'Douglas County',     cbsa: 'Omaha-Council Bluffs, NE-IA' },
  { fips: '31057', name: 'Dundy County',       cbsa: '' },
  { fips: '31059', name: 'Fillmore County',    cbsa: '' },
  { fips: '31061', name: 'Franklin County',    cbsa: '' },
  { fips: '31063', name: 'Frontier County',    cbsa: '' },
  { fips: '31065', name: 'Furnas County',      cbsa: '' },
  { fips: '31067', name: 'Gage County',        cbsa: '' },
  { fips: '31069', name: 'Garden County',      cbsa: '' },
  { fips: '31071', name: 'Garfield County',    cbsa: '' },
  { fips: '31073', name: 'Gosper County',      cbsa: '' },
  { fips: '31075', name: 'Grant County',       cbsa: '' },
  { fips: '31077', name: 'Greeley County',     cbsa: '' },
  { fips: '31079', name: 'Hall County',        cbsa: 'Grand Island, NE' },
  { fips: '31081', name: 'Hamilton County',    cbsa: '' },
  { fips: '31083', name: 'Harlan County',      cbsa: '' },
  { fips: '31085', name: 'Hayes County',       cbsa: '' },
  { fips: '31087', name: 'Hitchcock County',   cbsa: '' },
  { fips: '31089', name: 'Holt County',        cbsa: '' },
  { fips: '31091', name: 'Hooker County',      cbsa: '' },
  { fips: '31093', name: 'Howard County',      cbsa: '' },
  { fips: '31095', name: 'Jefferson County',   cbsa: '' },
  { fips: '31097', name: 'Johnson County',     cbsa: '' },
  { fips: '31099', name: 'Kearney County',     cbsa: '' },
  { fips: '31101', name: 'Keith County',       cbsa: '' },
  { fips: '31103', name: 'Keya Paha County',   cbsa: '' },
  { fips: '31105', name: 'Kimball County',     cbsa: '' },
  { fips: '31107', name: 'Knox County',        cbsa: '' },
  { fips: '31109', name: 'Lancaster County',   cbsa: 'Lincoln, NE' },
  { fips: '31111', name: 'Lincoln County',     cbsa: '' },
  { fips: '31113', name: 'Logan County',       cbsa: '' },
  { fips: '31115', name: 'Loup County',        cbsa: '' },
  { fips: '31117', name: 'McPherson County',   cbsa: '' },
  { fips: '31119', name: 'Madison County',     cbsa: 'Norfolk, NE' },
  { fips: '31121', name: 'Merrick County',     cbsa: '' },
  { fips: '31123', name: 'Morrill County',     cbsa: '' },
  { fips: '31125', name: 'Nance County',       cbsa: '' },
  { fips: '31127', name: 'Nemaha County',      cbsa: '' },
  { fips: '31129', name: 'Nuckolls County',    cbsa: '' },
  { fips: '31131', name: 'Otoe County',        cbsa: '' },
  { fips: '31133', name: 'Pawnee County',      cbsa: '' },
  { fips: '31135', name: 'Perkins County',     cbsa: '' },
  { fips: '31137', name: 'Phelps County',      cbsa: '' },
  { fips: '31139', name: 'Pierce County',      cbsa: '' },
  { fips: '31141', name: 'Platte County',      cbsa: 'Columbus, NE' },
  { fips: '31143', name: 'Polk County',        cbsa: '' },
  { fips: '31145', name: 'Red Willow County',  cbsa: '' },
  { fips: '31147', name: 'Richardson County',  cbsa: '' },
  { fips: '31149', name: 'Rock County',        cbsa: '' },
  { fips: '31151', name: 'Saline County',      cbsa: '' },
  { fips: '31153', name: 'Sarpy County',       cbsa: 'Omaha-Council Bluffs, NE-IA' },
  { fips: '31155', name: 'Saunders County',    cbsa: 'Omaha-Council Bluffs, NE-IA' },
  { fips: '31157', name: 'Scotts Bluff County', cbsa: 'Scottsbluff, NE' },
  { fips: '31159', name: 'Seward County',      cbsa: '' },
  { fips: '31161', name: 'Sheridan County',    cbsa: '' },
  { fips: '31163', name: 'Sherman County',     cbsa: '' },
  { fips: '31165', name: 'Sioux County',       cbsa: '' },
  { fips: '31167', name: 'Stanton County',     cbsa: '' },
  { fips: '31169', name: 'Thayer County',      cbsa: '' },
  { fips: '31171', name: 'Thomas County',      cbsa: '' },
  { fips: '31173', name: 'Thurston County',    cbsa: '' },
  { fips: '31175', name: 'Valley County',      cbsa: '' },
  { fips: '31177', name: 'Washington County',  cbsa: 'Omaha-Council Bluffs, NE-IA' },
  { fips: '31179', name: 'Wayne County',       cbsa: '' },
  { fips: '31181', name: 'Webster County',     cbsa: '' },
  { fips: '31183', name: 'Wheeler County',     cbsa: '' },
  { fips: '31185', name: 'York County',        cbsa: '' },
];

const existing = JSON.parse(readFileSync(CROSSWALK_PATH, 'utf8'));
const existingIds = new Set(existing.map((e) => e.geography_id));

const newEntries = NE_COUNTIES
  .filter((c) => !existingIds.has(c.fips))
  .map((c) => ({
    geography_id:   c.fips,
    geography_type: 'county',
    name:           c.name,
    parent_county:  '',
    parent_cbsa:    c.cbsa,
  }));

if (newEntries.length === 0) {
  console.log('All 93 Nebraska counties already present — nothing to do.');
  process.exit(0);
}

const updated = [...existing, ...newEntries];
writeFileSync(CROSSWALK_PATH, JSON.stringify(updated, null, 2), 'utf8');
console.log(`Added ${newEntries.length} county entries. Total: ${updated.length}.`);
