'use strict';
/** Shared helpers for the stat-apidata-fixdata generators. Keys are never handled here (lib/http.cjs does that). */
const fs = require('fs');
const path = require('path');
const http = require('../lib/http.cjs');
const served = require('../lib/served.cjs');

const OUT_ROOT = 'C:\\Users\\meeha\\AppData\\Roaming\\Claude\\side-session-notes\\local_777af78e-3253-4c02-b056-6f412ff4e574\\fix-reports\\stat-apidata-fixdata';
const PULLED_BY = 'stat-apidata-fixdata';
const round = (v, d) => (v === null || v === undefined || Number.isNaN(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

const LABELS = {
  all: 'All', white: 'White', black: 'Black', hispanic: 'Latino', asian: 'Asian American', aian: 'Native American',
  nhpi: 'Pacific Islander', multiracial: 'Mixed/other', other: 'Other',
};

/** Pipeline row (public/data/geo_indicators_*.json schema) with every field the brief lists. */
function row(o) {
  const r = {
    indicator_id: o.indicator_id, indicator: o.indicator, domain: o.domain,
    geography_level: o.geography_level, geography_id: o.geography_id, geography_name: o.geography_name,
    race_group: o.race_group, raceth_label: o.raceth_label ?? LABELS[o.race_group] ?? o.race_group,
    year: o.year, period: o.period ?? String(o.year),
    value: o.suppressed ? null : o.value, unit: o.unit,
    numerator: o.numerator ?? null, denominator: o.denominator ?? null, moe: o.moe ?? null,
    suppressed: !!o.suppressed, suppression_reason: o.suppressed ? (o.suppression_reason || 'low_n') : null,
    quality_flag: o.quality_flag ?? null, source: o.source, vintage: String(o.vintage ?? o.year), pulled_by: PULLED_BY,
  };
  return r;
}

function writePackage(name, files) {
  const dir = path.join(OUT_ROOT, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [fn, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, fn), typeof content === 'string' ? content : JSON.stringify(content, null, 1));
  }
  return dir;
}

/** served value for (level,id,indicator,race,year) or undefined */
function servedValue(level, id, indicator, race, year) {
  const r = served.rowsFor(level, id, indicator).find((x) => x.race === race && Number(x.year) === Number(year));
  return r ? { value: r.value, suppressed: r.suppressed, why: r.why } : undefined;
}

module.exports = { http, served, OUT_ROOT, PULLED_BY, round, LABELS, row, writePackage, servedValue };

/** County names from geo_crosswalk.json (read only), 'Adams County, Nebraska' style used by the pipeline rows. */
function countyNames() {
  const p = path.join(http.ROOT, 'public', 'data', 'geo_crosswalk.json');
  const j = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
  const m = {};
  for (const r of j) if (r.geography_type === 'county') m[r.geography_id] = String(r.name).replace(/, NE$/, ', Nebraska');
  return m;
}
module.exports.countyNames = countyNames;
