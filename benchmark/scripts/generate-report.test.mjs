import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parseResults, screenResults, buildModel, reportFilename } from './generate-report.mjs';

const header = 'library,algorithm,operation,threads,total_ops,ops_per_sec,ns_per_op\n';
const line = 'OpenSSL (4.1.0),ML-KEM-768,keygen,1,300,100,10000000';

test('report name follows the example using the test date without run time', () => {
  assert.equal(reportFilename('2026-11-26'), 'PQC Algorithms comparison (update 2026-11-26).xlsx');
});

test('CSV quoting, BOM, CRLF, typed numbers, no final newline', () => {
  const [row] = parseResults('\uFEFF' + header.replace('\n', '\r\n') + '"Library, with comma",ML-KEM-768,keygen,1,300,100,10000000');
  assert.equal(row.library, 'Library, with comma');
  assert.equal(row.ops_per_sec, 100);
});

test('rejects duplicates and invalid/missing measurements', () => {
  assert.throws(() => parseResults(header + line + '\n' + line), /Duplicate/);
  assert.throws(() => parseResults(header + line.replace(',100,', ',NaN,')), /positive/);
  assert.throws(() => parseResults(header + line.replace(',100,', ',,')), /positive/);
  assert.throws(() => parseResults(header + line.replace('keygen', 'sign')), /operation/);
  assert.throws(() => parseResults(header + '"unfinished'), /quote/);
});

test('screens GnuTLS no-op rates per thread, preserving valid parallel throughput', () => {
  const good = parseResults(header + line)[0];
  const gnutls = { ...good, library: 'GnuTLS (3.8.14)', threads: 64, ops_per_sec: 6_400_000 };
  const noop = { ...gnutls, threads: 1 };
  const unsupported = { ...gnutls, algorithm: 'ML-KEM-1024' };
  const result = screenResults([good, gnutls, noop, unsupported]);
  assert.equal(result.included.length, 2);
  assert.equal(result.excluded.length, 2);
  assert.match(result.excluded[0].reason, /Suspected no-op/);
  assert.match(result.excluded[1].reason, /Unsupported/);
  assert.equal(screenResults([good, gnutls], { excludeGnutls: true }).excluded.length, 1);
});

test('uses recorded test timezone/date, handles unknown gaps, reconciles source count', () => {
  const rows = parseResults(header + line);
  const m = buildModel(rows, 'Date: 2026-11-26T23:30:00-05:00\n  Succeeded: 1', '20261127_043000');
  assert.equal(m.date, '2026-11-26');
  assert.equal(m.get('missing', 'ML-KEM-768', 'keygen'), undefined);
  assert.equal(buildModel(rows, '', '20261126_183201').date, '2026-11-26');
  assert.throws(() => buildModel(rows, '', '20260230_183201'), /date/);
  assert.throws(() => buildModel(rows, 'Succeeded: 2', '20261126_183201'), /count/);
});

test('new run retains 616 unique measurements, with no implausible GnuTLS rates', async t => {
  const run = new URL('../results/20261126_183201/', import.meta.url);
  try { await fs.access(new URL('summary.csv', run)); }
  catch (error) { if (error.code === 'ENOENT') { t.skip('Optional benchmark run is not present'); return; } throw error; }
  const rows = parseResults(await fs.readFile(new URL('summary.csv', run), 'utf8'));
  const m = buildModel(rows, await fs.readFile(new URL('run.log', run), 'utf8'), '20261126_183201');
  assert.equal(m.rows.length, 616);
  assert.equal(m.excluded.length, 0);
  assert.equal(m.libraries.length, 6);
  assert.equal(m.stats.Succeeded, '616');
  assert.equal(m.stats.Skipped, '84');
  assert.equal(m.stats.Failed, '0');
  assert.equal(m.get('OpenSSL (4.1.0)', 'ML-DSA-65', 'sign').ops_per_sec, 5322.8);
  assert.equal(m.get('GnuTLS (3.8.14)', 'ML-KEM-768', 'encaps'), undefined);
  const filtered = buildModel(rows, m.log, m.runName, { excludeGnutls: true });
  assert.equal(filtered.rows.length, 546);
  assert.equal(filtered.excluded.length, 70);
  assert.equal(filtered.get('OpenSSL (4.1.0)', 'ML-KEM-512', 'keygen').sourceRow, 8);
});
