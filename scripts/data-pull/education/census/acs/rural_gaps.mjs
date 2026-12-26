// Which counties never have a published (non-suppressed) race-specific value, per key id; split by rural_nonmetro pool membership. Output: scratch json.
import fs from 'node:fs'; import readline from 'node:readline'; import path from 'node:path';
import { ROOT } from '../census_client.mjs';
const SCR = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/census';
const cls = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_rural_classification.json'), 'utf8'));
const rural = new Set(cls.pools.rural_nonmetro.members); const frontier = new Set(cls.pools.frontier.members);
const names = Object.fromEntries(Object.entries(cls.counties).map(([k, v]) => [k, v.name.replace(/, NE$/, '')]));
const KEY = ['nea_edu_acs_c15002_hs_diploma_only_rate', 'nea_edu_acs_c15002_some_college_or_associates_rate', 'nea_edu_acs_b14007_grades_9_12_students'];
const seen = {}; // id|race -> Map county -> {ok, any}
const rl = readline.createInterface({ input: fs.createReadStream(`${SCR}/build_tmp/acs5_statecounty_2010_2024.ndjson`) });
for await (const ln of rl) {
  const m = ln.match(/^\{"indicator_id":"([^"]+)".*?"geography_id":"(31\d{3})","geography_level":"county".*?"race_group":"([a-z]+)".*?"suppressed":(true|false)/); if (!m) continue;
  if (!KEY.includes(m[1])) continue; const k = `${m[1]}|${m[3]}`; const c = ((seen[k] ??= new Map()).get(m[2]) ?? seen[k].set(m[2], { ok: 0, rows: 0 }).get(m[2])); c.rows++; if (m[4] === 'false') c.ok++;
}
const out = {};
for (const [k, mp] of Object.entries(seen)) {
  const never = [...Object.keys(names)].filter((c) => !(mp.get(c)?.ok > 0));
  out[k] = { counties_with_a_value: [...mp].filter(([c, v]) => v.ok > 0).length, counties_never_published: never.length, never_rural_nonmetro: never.filter((c) => rural.has(c)).length, never_frontier: never.filter((c) => frontier.has(c)).length, never_names_sample: never.slice(0, 40).map((c) => names[c]) };
}
fs.writeFileSync(`${SCR}/rural_gaps.json`, JSON.stringify(out, null, 1));
console.log(Object.entries(out).map(([k, v]) => `${k}: with value ${v.counties_with_a_value}, never ${v.counties_never_published} (rural nonmetro ${v.never_rural_nonmetro}, frontier ${v.never_frontier})`).join('\n'));
