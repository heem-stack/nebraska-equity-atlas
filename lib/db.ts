'use client'

import * as duckdb from '@duckdb/duckdb-wasm';

const MANUAL_BUNDLES: duckdb.DuckDBBundles = {
  mvp: {
    mainModule: '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm',
    mainWorker: '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js',
  },
  eh: {
    mainModule: '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm',
    mainWorker: '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js',
  },
};

let _conn: duckdb.AsyncDuckDBConnection | null = null;

export async function getDb(): Promise<duckdb.AsyncDuckDBConnection> {
  if (_conn) return _conn;

  const bundle = await duckdb.selectBundle(MANUAL_BUNDLES);
  const logger = new duckdb.ConsoleLogger();
  const worker = new Worker(bundle.mainWorker!);
  const db = new duckdb.AsyncDuckDB(logger, worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  const r2Url = process.env.NEXT_PUBLIC_R2_URL;
  if (!r2Url) throw new Error('NEXT_PUBLIC_R2_URL is not set');
  await db.registerFileURL(
    'iter.duckdb',
    r2Url + '/iter.duckdb',
    duckdb.DuckDBDataProtocol.HTTP,
    false
  );
  await db.open({ path: 'iter.duckdb' });
  _conn = await db.connect();
  return _conn;
}
