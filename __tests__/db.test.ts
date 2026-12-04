import { readFileSync } from 'fs';
test('test_db_is_client_only', () => {
  const src = readFileSync('lib/db.ts', 'utf8');
  expect(src.startsWith("'use client'")).toBe(true);
});
test('test_db_exports_getDb', () => {
  const src = readFileSync('lib/db.ts', 'utf8');
  expect(src).toContain('export async function getDb');
});
