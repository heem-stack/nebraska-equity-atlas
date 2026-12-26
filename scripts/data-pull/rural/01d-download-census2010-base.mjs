#!/usr/bin/env node
// 2010 Census base for 2010-boundary tract pools (ACS 5-year vintages 2011-2021 are published on 2010 tracts) and the decennial 2010 series:
// SF1 P001 (total), P002 (urban/rural), P003 (race alone), P005 (Hispanic origin by race) for NE counties and tracts; 2010 Gazetteer tracts (land area).
import fs from 'node:fs';
import path from 'node:path';
import { census, get, CACHE } from './lib/fetch.mjs';
const vars = ['P001001', 'P002002', 'P002005', 'P003001', 'P003003', 'P003004', 'P003005', 'P003006', 'P003007', 'P003008', 'P005003', 'P005010'];
for (const [lvl, geo] of [['county', 'for=county:*&in=state:31'], ['tract', 'for=tract:*&in=state:31&in=county:*'], ['state', 'for=state:31']]) {
  const j = await census(`2010/dec/sf1?get=NAME,${vars.join(',')}&${geo}`, { cacheName: `sf1_2010_${lvl}.json` });
  console.log('sf1 2010', lvl, j.length - 1);
}
