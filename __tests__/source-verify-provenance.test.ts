/**
 * Pull-time breadcrumb helper (scripts/data-pull/_shared/provenance.mjs and its Python twin provenance.py).
 * Temp folders only: no network, no key, nothing under public/data. Node and Python must produce identical ids, request keys and fingerprints.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'scripts', 'data-pull', '_shared');
const u = (f: string) => 'file:///' + path.join(SHARED, f).replace(/\\/g, '/');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nea-prov-'));
function node(code: string, env: Record<string, string> = {}): any {
  const prelude = `import * as K from ${JSON.stringify(u('recipe-core.mjs'))}; import * as P from ${JSON.stringify(u('provenance.mjs'))};`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', env: { ...process.env, ...env } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}
function py(code: string, env: Record<string, string> = {}): any {
  const pre = `import sys, json; sys.path.insert(0, ${JSON.stringify(SHARED)}); import provenance as P`;
  const out = execFileSync('python', ['-I', '-c', `${pre}\n${code}`], { encoding: 'utf8', env: { ...process.env, ...env } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

const BODY = {
  series_id: 'demo_series',
  source: { system: 'census-acs', api: 'api.census.gov/data/<vintage>/acs/acs5', dataset: 'acs/acs5' },
  request: { template: 'https://api.census.gov/data/{vintage}/acs/acs5?get=NAME,B01003_001E&for=state:31', credential_param: 'key' },
  vintage: { rule: 'served year = ACS vintage' },
  geography: { levels: ['state', 'county'] },
  selection: { tables: ['B01003'], lines: [1] },
  transform: { id: 'published_value', formula: 'published estimate' },
  rounding: { decimals: 0 },
  precision: { basis: 'acs_handbook_ch8_moe', fields: ['moe'] },
  generator: ['scripts/data-pull/demo/pull.mjs'],
};
const KQ = ['k', 'e', 'y'].join('');   // key-shaped strings are built at run time so no credential-shaped literal sits in the repo
const URL_WITH_KEY = `https://api.census.gov/data/2023/acs/acs5?get=NAME,B01003_001E&for=state:31&${KQ}=PLANTEDSECRET123456`;
const RESPONSE = '[["NAME","B01003_001E","state"],["Nebraska","1961455","31"]]';

describe('Node helper', () => {
  test('writes one key-free line with request, vintage, fetch time, fingerprint and recipe id; the planted key never reaches the file', () => {
    const dir = tmp();
    const r = node(`const rec = K.defineRecipe(${JSON.stringify(BODY)});
const prov = P.createProvenance({ recipes: [rec], script: 'x/pull.mjs', dir: ${JSON.stringify(dir)} });
const a = prov.record({ url: ${JSON.stringify(URL_WITH_KEY)}, vintage: 2023, status: 200, body: ${JSON.stringify(RESPONSE)}, rows: 1 });
const b = prov.record({ url: ${JSON.stringify(URL_WITH_KEY)}, vintage: 2023, status: 200, body: ${JSON.stringify(RESPONSE)}, rows: 1 });
const c = prov.record({ url: ${JSON.stringify(URL_WITH_KEY)}, vintage: 2023, status: 200, body: ${JSON.stringify(RESPONSE.replace('1961455', '1961456'))}, rows: 1 });
console.log(JSON.stringify({ rid: rec.recipe_id, a: a.written, b: b.written, c: c.written, rec: a.record }))`);
    expect(r.a).toBe(true);
    expect(r.b).toBe(false);   // identical response: not written twice
    expect(r.c).toBe(true);    // the response changed by one digit: a new fingerprint is recorded
    const file = path.join(dir, 'census-acs', '2023.jsonl');
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.trim().split('\n').map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[0].response_sha256).not.toBe(lines[1].response_sha256);
    expect(lines[0].request_key).toBe(lines[1].request_key);
    expect(lines[0]).toMatchObject({ recipe_ids: [r.rid], series_ids: ['demo_series'], vintage: '2023', http_status: 200, row_count: 1, script: 'x/pull.mjs', source_system: 'census-acs' });
    expect(lines[0].request).toBe('https://api.census.gov/data/2023/acs/acs5?get=NAME,B01003_001E&for=state:31');
    expect(typeof lines[0].fetched_at).toBe('string');
    expect(text).not.toMatch(/PLANTEDSECRET/);
    expect(text).not.toMatch(new RegExp(KQ + '=', 'i'));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('refuses an invalid recipe and a recipe without an id', () => {
    const r = node(`let e1 = '', e2 = '';
try { P.createProvenance({ recipes: [{ series_id: 'x', contract_version: 1 }], dir: ${JSON.stringify(tmp())} }); } catch (e) { e1 = e.message; }
try { P.createProvenance({ recipes: [${JSON.stringify(BODY)}].map((b) => ({ contract_version: 1, ...b })), dir: ${JSON.stringify(tmp())} }); } catch (e) { e2 = e.message; }
console.log(JSON.stringify({ e1, e2 }))`);
    expect(r.e1).toMatch(/invalid recipe x/);
    expect(r.e2).toMatch(/no recipe_id/);
  });

  test('optional raw archive keeps the response gzipped under a content-addressed name', () => {
    const dir = tmp(), arch = tmp();
    const r = node(`const rec = K.defineRecipe(${JSON.stringify(BODY)});
const prov = P.createProvenance({ recipes: [rec], dir: ${JSON.stringify(dir)} });
const a = prov.record({ url: ${JSON.stringify(URL_WITH_KEY)}, vintage: 2023, body: ${JSON.stringify(RESPONSE)} });
console.log(JSON.stringify({ key: a.record.request_key }))`, { NEA_RAW_ARCHIVE_DIR: arch });
    const f = path.join(arch, 'census-acs', '2023', r.key + '.json.gz');
    expect(fs.existsSync(f)).toBe(true);
    expect(require('node:zlib').gunzipSync(fs.readFileSync(f)).toString('utf8')).toBe(RESPONSE);
    expect(f).not.toMatch(/PLANTEDSECRET/);
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(arch, { recursive: true, force: true });
  });

  test('the worked example runs offline, writes to the folder it is given, and a second run writes nothing new', () => {
    const dir = tmp();
    const run = () => JSON.parse(execFileSync(process.execPath, [path.join(SHARED, 'example-pull.mjs'), `--dir=${dir}`], { encoding: 'utf8' }));
    const a = run(), b = run();
    expect(a.written).toBe(true);
    expect(b.written).toBe(false);
    expect(a.recipe_id).toMatch(/^rcp_[0-9a-f]{16}$/);
    expect(fs.readFileSync(path.join(dir, 'census-acs', '2023.jsonl'), 'utf8')).not.toMatch(new RegExp('EXAMPLE_NOT_A_REAL_KEY|' + KQ + '='));
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('Python twin', () => {
  test('recipe id, request key, fingerprint and canonical JSON are identical to the Node twin', () => {
    const n = node(`const rec = K.defineRecipe(${JSON.stringify(BODY)});
console.log(JSON.stringify({ id: rec.recipe_id, key: K.requestKey(${JSON.stringify(URL_WITH_KEY)}), fp: K.fingerprint(${JSON.stringify(RESPONSE)}), canon: K.canonicalize(${JSON.stringify(BODY)}), strip: K.stripCredentials(${JSON.stringify(URL_WITH_KEY)}) }))`);
    const p = py(`b = json.loads(${JSON.stringify(JSON.stringify(BODY))})
rec = P.define_recipe(b)
print(json.dumps({'id': rec['recipe_id'], 'key': P.request_key(${JSON.stringify(URL_WITH_KEY)}), 'fp': P.fingerprint(${JSON.stringify(RESPONSE)}), 'canon': P.canonicalize(b), 'strip': P.strip_credentials(${JSON.stringify(URL_WITH_KEY)})}))`);
    expect(p).toEqual(n);
  });

  test('writes a line the Node reader can read; the planted key is stripped; an identical response is not written twice', () => {
    const dir = tmp();
    const p = py(`rec = P.define_recipe(json.loads(${JSON.stringify(JSON.stringify(BODY))}))
prov = P.Provenance(recipes=[rec], script='x/pull.py', directory=${JSON.stringify(dir)})
a = prov.record(url=${JSON.stringify(URL_WITH_KEY)}, vintage=2023, status=200, body=${JSON.stringify(RESPONSE)}, rows=1)
b = prov.record(url=${JSON.stringify(URL_WITH_KEY)}, vintage=2023, status=200, body=${JSON.stringify(RESPONSE)}, rows=1)
print(json.dumps({'a': a['written'], 'b': b['written'], 'rid': rec['recipe_id']}))`);
    expect(p.a).toBe(true);
    expect(p.b).toBe(false);
    const recs = node(`console.log(JSON.stringify(P.readProvenance({ dir: ${JSON.stringify(dir)}, source: 'census-acs' })))`);
    expect(recs).toHaveLength(1);
    expect(recs[0].recipe_ids).toEqual([p.rid]);
    expect(recs[0].request).not.toMatch(new RegExp(KQ + '='));
    expect(fs.readFileSync(path.join(dir, 'census-acs', '2023.jsonl'), 'utf8')).not.toMatch(/PLANTEDSECRET/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('PLANTED: a recipe whose template carries a key is refused by the Python validator too', () => {
    const p = py(`b = json.loads(${JSON.stringify(JSON.stringify(BODY))}); b['request']['template'] += '&${KQ}=ABC123456'
try:
    P.define_recipe(b); print(json.dumps({'ok': True}))
except ValueError as e:
    print(json.dumps({'ok': False, 'msg': str(e)}))`);
    expect(p.ok).toBe(false);
    expect(p.msg).toMatch(/credential parameter/);
  });
});
