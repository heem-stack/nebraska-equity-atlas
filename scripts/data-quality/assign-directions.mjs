#!/usr/bin/env node
/**
 * assign-directions.mjs -- gives every comparable-but-neutral registry id an explicit decision, by rule, with a written rationale.
 *
 * Every comparable (rate/share/median/mean/per-capita) id must be either directional (higher_better | lower_better) or declared
 * measureType:'descriptive' (a population description with no better/worse end: housing stock, age mix, nativity, vacancy...).
 * Decisions are written into registry-overrides.json (`why` carries the rule id + rationale) and win over derivation. Re-runnable:
 * it only touches ids that are still (comparable && neutral && no override), so a hand decision is never overwritten.
 *
 *   node scripts/data-quality/assign-directions.mjs [--dry]
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, __dirname } from './lib.mjs';

const REG = path.join(ROOT, 'public', 'data', 'indicator_registry.json');
const OV = path.join(__dirname, 'registry-overrides.json');
const dry = process.argv.includes('--dry');
const reg = JSON.parse(fs.readFileSync(REG, 'utf8')).indicators;
const ov = JSON.parse(fs.readFileSync(OV, 'utf8'));

/** [rule id, regex over `${id} ${label}` (lower case), decision, rationale] -- first match wins */
const RULES = [
  ['D01', /^nea_test\b/, { hide: true }, 'stray test indicator (id nea_test): hidden, not a published measure'],
  ['D02', /\b(blind|deaf|hearing|vision|serious difficulty|difficulty (doing|dressing)|could not pay|could not see a doctor|health care cost|cost barrier|lack(ing)? (of )?reliable|rarely or never|isolated|dissatisfied|insufficient sleep|poor sleep|sleeping fewer)\b/, { direction: 'lower_better' }, 'a hardship, barrier or functional limitation: a higher share is worse for the group'],
  ['D03', /\b(smok(e|er|ing)|cigarette|binge|heavy drinking|drink heavily|physical inactivity|no (leisure|physical)|no_leisure)/, { direction: 'lower_better' }, 'a health-risk behaviour (CDC risk factor): a higher share is worse'],
  ['D04', /\b(ever told|arthritis|cardiovascular|copd|depress|disability|hypertension|high blood pressure|high cholesterol|kidney|teeth removed|obes|overweight|heart attack|coronary|angina|chd|poor mental health|fair or poor|14\+? ?(or more )?(poor|days)|14_)/, { direction: 'lower_better' }, 'prevalence of a chronic condition or poor health status (CDC BRFSS): a higher share is worse'],
  ['D05', /\b(no dental visit|no routine checkup|no flu vaccin|no_flu_vaccin|out of work|unable to work|did not graduate|no health insurance|uninsured|under 65 coverage|received snap|food stamps|snap participation)/, { direction: 'lower_better' }, 'a lack of access, coverage or economic security (or SNAP need): a higher share is worse; consistent with the existing "Households receiving SNAP" and uninsured rules'],
  ['D06', /\b(health care coverage|flu vaccin|flu_vaccin|pneumonia vaccin|mammogram|pap test|dental visit|hiv test|seatbelt|internet|with internet subscription)/, { direction: 'higher_better' }, 'preventive care, coverage, safety behaviour or connectivity: a higher share is better'],
  ['D07', /\b(displacement risk|eviction risk|joblessness|restraint|seclusion|school arrest|disciplined|harassment)\b/, { direction: 'lower_better' }, 'an adverse housing, work, school-discipline or safety outcome: higher is worse'],
  ['D08', /(percentile rank|health.*rank_zcta|_rank_)/, { unit: 'percentile', measureType: 'index', comparableAcrossRaces: false, direction: 'neutral' }, 'COI percentile ranks are ranks (0-100), not rates: a rank difference between race groups is not a rate gap, never compared'],
  ['D09', /(?:\b|_)(vacancy|renter|units.in.structure|median gross rent|foreign|nativity|median age|65 and older|under age 18|housing built before|pre1940|renter share|occupational representation|renter-occupied)\b/, { measureType: 'descriptive' }, 'a description of the housing stock, age or nativity mix, rent level or occupation mix: no better/worse end, so never ranked as a gap'],
  ['D10', /\b(elected officials|representation among|gifted|alcohol in the past 30|any alcohol|alcohol consumption|veteran status|health & housing)\b/, { measureType: 'descriptive' }, 'participation / representation shares, alcohol use of any amount or veteran status have no unambiguous better/worse end in the data as filed (semantics not verified): held out of gap ranking until a provider states a direction'],
];

const targets = Object.entries(reg).filter(([id, e]) => e.comparableAcrossRaces && e.direction === 'neutral' && !e.hidden && !ov.indicators[id]);
const done = [], left = [];
for (const [id, e] of targets) {
  const t = `${id} ${e.label}`.toLowerCase();
  const r = RULES.find(([, re]) => re.test(t));
  if (!r) { left.push(`${id} | ${e.label}`); continue; }
  const [rid, , d, why] = r;
  const entry = { why: `rule ${rid}: ${why}` };
  if (d.hide) entry.hidden = true;
  if (d.direction) entry.direction = d.direction;
  if (d.unit) entry.unit = d.unit;
  if (d.measureType) { entry.measureType = d.measureType; if (d.measureType === 'descriptive' || d.comparableAcrossRaces === false) { entry.comparableAcrossRaces = false; entry.direction = 'neutral'; } }
  if (d.comparableAcrossRaces === false) entry.comparableAcrossRaces = false;
  if (d.direction && !d.measureType) { entry.measureType = ['usd'].includes(e.unit) ? 'median' : (e.unit.startsWith('rate') ? 'rate' : 'share'); entry.comparableAcrossRaces = true; }
  done.push([id, entry]);
}
console.log(`comparable+neutral ids: ${targets.length}; decided by rule: ${done.length}; still undecided: ${left.length}`);
if (left.length) console.log('UNDECIDED (needs a rule or a provider statement):\n' + left.join('\n'));
const byRule = {}; for (const [, e] of done) byRule[e.why.slice(0, 8)] = (byRule[e.why.slice(0, 8)] ?? 0) + 1;
console.log(byRule);
if (!dry) { for (const [id, e] of done) ov.indicators[id] = e; fs.writeFileSync(OV, JSON.stringify(ov, null, 1) + '\n'); console.log('registry-overrides.json updated'); }
