#!/usr/bin/env node
// Rebuild the two-run Excel report from the unchanged benchmark CSVs.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { parseResults, buildModel } from './generate-report.mjs';

const args = process.argv.slice(2);
if (args.length !== 3) {
  console.error('Usage: generate-ipp-rng-report.mjs BASELINE_DIR DRBG_DIR OUTPUT.xlsx');
  process.exit(2);
}
const [baselineDir, drbgDir, output] = args.map(p => path.resolve(p));
const modules = process.env.ARTIFACT_TOOL_NODE_MODULES ?? path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
const require = createRequire(path.join(modules, '__ipp_report_loader.cjs'));
const { Workbook, SpreadsheetFile } = await import(pathToFileURL(require.resolve('@oai/artifact-tool')).href);
const load = async dir => buildModel(parseResults(await fs.readFile(path.join(dir, 'summary.csv'), 'utf8')),
  await fs.readFile(path.join(dir, 'run.log'), 'utf8'), path.basename(dir));
const baseline = await load(baselineDir), drbg = await load(drbgDir);
// This comparison documents these two recorded experiments and their metadata.
assert.equal(baseline.runName, '20261126_183201');
assert.equal(drbg.runName, '20261128_202440');
const oldLabel = baseline.libraries.find(l => l === 'IPP Crypto (2.4.0)' || l.startsWith('IPP Crypto [RDSEED]'));
const newLabel = drbg.libraries.find(l => l.startsWith('IPP Crypto [DRBG]'));
assert.ok(oldLabel && newLabel, 'Expected a default-RDSEED baseline and an explicitly labelled DRBG run');
assert.equal(drbg.libraries.length, 1, 'Follow-up must contain only IPP DRBG measurements');
for (const field of ['cpu', 'kernel', 'cpus', 'cores', 'affinity']) assert.equal(baseline[field], drbg[field], `Environment mismatch: ${field}`);
assert.deepEqual(baseline.threads, drbg.threads);
const pairs = drbg.families.flatMap(f => drbg.pairs(f));
const threads = drbg.threads;
for (const [a, o] of pairs) for (const t of threads) {
  assert.ok(baseline.get(oldLabel, a, o, t) && drbg.get(newLabel, a, o, t), `Missing comparison: ${a}/${o}/${t}`);
}
assert.ok(threads.includes(1) && threads.includes(64));

const wb = Workbook.create();
const names = ['IPP findings', 'RNG scaling charts', 'IPP scaling', 'ML-KEM library table', 'ML-DSA library table', 'Baseline data', 'DRBG data'];
const sheets = Object.fromEntries(names.map(name => [name, wb.worksheets.add(name)]));
const navy = '#263D55', ink = '#202F43', blue = '#245E8B', orange = '#B46934', grey = '#9EA7B3';
const col = n => { let s = ''; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
function style(s, range, title) {
  s.showGridLines = false;
  s.getRange(range).format.font = { name: 'Arial', size: 10, color: ink };
  s.getRange(range).format.rowHeightPx = 24;
  s.getRange(range).format.verticalAlignment = 'center';
  s.getRange('A2').values = [[title]];
  s.getRange('A2').format.font = { size: 14, bold: true, color: ink };
}
function header(s, range) {
  s.getRange(range).format = { fill: navy, font: { name: 'Arial', size: 10, color: '#FFFFFF', bold: true },
    horizontalAlignment: 'center', verticalAlignment: 'center', wrapText: true, rowHeightPx: 44 };
}
function note(s, row, text, last = 'I', height = 32) {
  s.getRange(`A${row}:${last}${row}`).merge();
  s.getRange(`A${row}`).values = [[text]];
  s.getRange(`A${row}:${last}${row}`).format.wrapText = true;
  s.getRange(`A${row}:${last}${row}`).format.rowHeightPx = height;
}
const rawColumns = ['library', 'algorithm', 'operation', 'threads', 'total_ops', 'ops_per_sec', 'ns_per_op'];
function raw(name, model, directory, label) {
  const s = sheets[name];
  style(s, `A1:G${model.rows.length + 8}`, `${label} source measurements`);
  s.getRange('A1:A8').format.columnWidthPx = 260;
  s.getRange(`B1:C${model.rows.length + 8}`).format.columnWidthPx = 145;
  s.getRange(`D1:G${model.rows.length + 8}`).format.columnWidthPx = 130;
  note(s, 3, `Source: results/${path.basename(directory)}/summary.csv and run.log`, 'G', 26);
  note(s, 4, `Timestamp: ${model.timestamp}. Host: ${model.host}.`, 'G', 26);
  note(s, 5, `${model.rows.length} measurements; ${model.stats.Skipped} skips; ${model.stats.Failed} failures. CPU: ${model.cpu}.`, 'G', 26);
  note(s, 6, name === 'Baseline data' ? 'IPP Crypto (2.4.0) used null RNG callbacks (RDSEED). Other libraries remain November 26 measurements.' : 'IPP Crypto [DRBG] uses independently seeded per-worker AES-256 CTR-DRBGs with automatic reseeding and checked return statuses.', 'G', 32);
  s.getRange(`A7:G${model.rows.length + 7}`).values = [rawColumns, ...model.rows.map(r => rawColumns.map(c => r[c]))];
  header(s, 'A7:G7');
  s.getRange(`D8:E${model.rows.length + 7}`).setNumberFormat('#,##0');
  s.getRange(`F8:G${model.rows.length + 7}`).setNumberFormat('#,##0.0');
  s.tables.add(`A7:G${model.rows.length + 7}`, true, name === 'Baseline data' ? 'BaselineMeasurements' : 'DrbgMeasurements');
  s.freezePanes.freezeRows(7);
}
raw('Baseline data', baseline, baselineDir, 'November 26 baseline');
raw('DRBG data', drbg, drbgDir, 'November 28 DRBG');

// Retrieve by measurement identity, so source row order is irrelevant.
function lookup(sheet, model, library, algorithm, operation, thread) {
  const end = model.rows.length + 7;
  const criteria = `'${sheet}'!$A$8:$A$${end},${JSON.stringify(library)},'${sheet}'!$B$8:$B$${end},${algorithm},'${sheet}'!$C$8:$C$${end},${operation},'${sheet}'!$D$8:$D$${end},${thread}`;
  return `=IF(COUNTIFS(${criteria})=1,SUMIFS('${sheet}'!$F$8:$F$${end},${criteria}),"n.a.")`;
}
const scaling = sheets['IPP scaling'];
style(scaling, 'A1:H140', 'IPP throughput and scaling by RNG mode');
scaling.getRange('A1:A140').format.columnWidthPx = 150;
scaling.getRange('B1:C140').format.columnWidthPx = 100;
scaling.getRange('D1:H140').format.columnWidthPx = 160;
note(scaling, 3, 'RDSEED: 2026-11-26. DRBG: 2026-11-28. Speedup = aggregate ops/s divided by the same mode at one thread.', 'H');
note(scaling, 4, 'Each row is one algorithm / operation / worker-count pair. The source tabs retain the original CSV measurements.', 'H');
scaling.getRange('A7:H7').values = [['Algorithm', 'Operation', 'Workers', 'RDSEED ops/s', 'DRBG ops/s', 'RDSEED speedup', 'DRBG speedup', 'DRBG / RDSEED']];
header(scaling, 'A7:H7');
const pairStarts = new Map();
let row = 8;
for (const [a, o] of pairs) {
  const first = row;
  pairStarts.set(`${a}/${o}`, first);
  for (const t of threads) {
    scaling.getRange(`A${row}:C${row}`).values = [[a, o, t]];
    scaling.getRange(`D${row}:H${row}`).formulas = [[
      lookup('Baseline data', baseline, oldLabel, `$A${row}`, `$B${row}`, `$C${row}`),
      lookup('DRBG data', drbg, newLabel, `$A${row}`, `$B${row}`, `$C${row}`),
      `=D${row}/$D$${first}`, `=E${row}/$E$${first}`, `=E${row}/D${row}`,
    ]];
    row++;
  }
}
scaling.getRange(`D8:E${row - 1}`).setNumberFormat('#,##0.0');
scaling.getRange(`F8:H${row - 1}`).setNumberFormat('0.00"x"');
scaling.tables.add(`A7:H${row - 1}`, true, 'IppRngScaling');
scaling.freezePanes.freezeRows(7);

const findings = sheets['IPP findings'];
style(findings, 'A1:I44', 'PQC benchmark comparison updated November 28, 2026');
findings.tabColor = navy;
findings.getRange('A1:A44').format.columnWidthPx = 150;
findings.getRange('B1:B44').format.columnWidthPx = 105;
findings.getRange('C1:I44').format.columnWidthPx = 145;
note(findings, 4, 'Per-thread DRBGs remove the ML-DSA-65 key-generation plateau. The old 16x ceiling rises to 44.24x at 64 workers.', 'I', 30);
note(findings, 5, 'At 64 workers: 296,283.1 to 824,640.8 key generations/s (2.78x). Verification and decapsulation change by less than 0.30%.', 'I', 30);
note(findings, 7, 'Rates are aggregate operations/second. Speedup divides each mode by its own one-worker rate; gain compares modes at 64 workers.', 'I', 30);
findings.getRange('A9:I9').values = [['Algorithm', 'Operation', 'RDSEED 1 worker ops/s', 'DRBG 1 worker ops/s', 'RDSEED 64 workers ops/s', 'DRBG 64 workers ops/s', '64-worker gain', 'RDSEED speedup at 64', 'DRBG speedup at 64']];
header(findings, 'A9:I9');
for (let i = 0; i < pairs.length; i++) {
  const [a, o] = pairs[i], r = i + 10, first = pairStarts.get(`${a}/${o}`), last = first + threads.indexOf(64);
  findings.getRange(`A${r}:B${r}`).values = [[a, o]];
  findings.getRange(`C${r}:I${r}`).formulas = [[`='IPP scaling'!D${first}`, `='IPP scaling'!E${first}`, `='IPP scaling'!D${last}`, `='IPP scaling'!E${last}`, `='IPP scaling'!H${last}`, `='IPP scaling'!F${last}`, `='IPP scaling'!G${last}`]];
}
findings.getRange('C10:F27').setNumberFormat('#,##0.0');
findings.getRange('G10:I27').setNumberFormat('0.00"x"');
findings.tables.add('A9:I27', true, 'IppRngFindings');
note(findings, 30, 'Mechanism: null callbacks request 32 RDSEED bytes per ML-DSA keygen/sign or ML-KEM encaps, and 64 per ML-KEM keygen.', 'I', 30);
note(findings, 31, 'Old ceilings of ~296–297k ops/s (32 bytes) and ~151–152k ops/s (64 bytes) imply ~9.5–9.7 MB/s of entropy demand.', 'I', 30);
note(findings, 32, 'Replacing that entropy path removes the common ceilings; controls remain stable. All 18 DRBG combinations scale ~42–44x at 64 workers.', 'I', 30);
note(findings, 34, `${baseline.cpu}. ${baseline.cpus} logical CPUs, ${baseline.cores} physical cores/socket. ${baseline.affinity}.`, 'I', 30);
note(findings, 35, `Both logs: kernel ${baseline.kernel}. November 28: 126 successes, zero skips, zero failures under checked return statuses.`, 'I', 30);
note(findings, 37, 'Strong experimental confirmation of the entropy-path diagnosis. Different hostnames, no paired repeats or RDSEED retry counters.', 'I', 30);
note(findings, 38, 'The old backend counted calls without checking errors. New DRBG/status checks changed together. Remaining sublinear scaling is not profiled.', 'I', 30);
note(findings, 40, 'Other libraries were measured only on November 26. Baseline library tables retain those dates and do not imply a November 28 retest.', 'I', 30);

for (const family of ['ML-KEM', 'ML-DSA']) {
  const s = sheets[`${family} library table`], familyPairs = baseline.pairs(family), last = col(baseline.libraries.length + 1);
  style(s, `A1:${last}20`, `${family} cross-library baseline, November 26, 2026`);
  s.getRange('A1:A20').format.columnWidthPx = 145;
  s.getRange('B1:B20').format.columnWidthPx = 95;
  s.getRange(`C1:${last}20`).format.columnWidthPx = 175;
  note(s, 3, 'Single-worker throughput (ops/s). Original cross-library run; IPP here uses default RDSEED. New IPP results appear on IPP findings.', last, 30);
  s.getRange(`A5:${last}5`).values = [['Algorithm', 'Operation', ...baseline.libraries]];
  header(s, `A5:${last}5`);
  familyPairs.forEach(([a, o], i) => {
    const r = i + 6;
    s.getRange(`A${r}:B${r}`).values = [[a, o]];
    s.getRange(`C${r}:${last}${r}`).formulas = [baseline.libraries.map(l => lookup('Baseline data', baseline, l, `$A${r}`, `$B${r}`, '1'))];
  });
  s.getRange(`C6:${last}${familyPairs.length + 5}`).setNumberFormat('#,##0.0');
  s.getRange(`C6:${last}${familyPairs.length + 5}`).format.horizontalAlignment = 'right';
}

const charts = sheets['RNG scaling charts'];
style(charts, 'A1:P80', 'RDSEED and DRBG scaling comparison');
charts.tabColor = navy;
charts.getRange('A1:P80').format.columnWidthPx = 95;
note(charts, 3, 'RDSEED: November 26, 2026. DRBG: November 28, 2026. Linear reference = one-worker throughput multiplied by worker count.', 'P', 28);
note(charts, 4, 'Speedup is relative to each mode at one worker. Numeric worker axes preserve spacing between 1, 2, 4, 8, 16, 32 and 64.', 'P', 28);
const chartSpecs = [
  ['ML-DSA-65', 'keygen', 'speedup'], ['ML-DSA-65', 'keygen', 'throughput'],
  ['ML-KEM-768', 'keygen', 'speedup'], ['ML-KEM-768', 'encaps', 'speedup'],
  ['ML-DSA-44', 'sign', 'speedup'], ['ML-DSA-65', 'verify', 'speedup'],
];
const chartRegions = [];
for (let i = 0; i < chartSpecs.length; i++) {
  const [a, o, metric] = chartSpecs[i], start = pairStarts.get(`${a}/${o}`), end = start + threads.length - 1;
  const columns = metric === 'speedup' ? ['F', 'G', 'C'] : ['D', 'E'];
  const chart = charts.charts.add('scatter', [scaling.getRange(`C${start}:C${end}`), ...columns.map(c => scaling.getRange(`${c}${start}:${c}${end}`))]);
  chart.title = `${a} ${o}: ${metric === 'speedup' ? 'speedup' : 'throughput'}`;
  chart.hasLegend = true;
  chart.apply({ scatterOptions: { style: 'lineWithMarkers' } });
  const labels = ['RDSEED (Nov 26)', 'DRBG (Nov 28)', 'Linear reference'];
  columns.forEach((c, j) => {
    const series = chart.series.items[j];
    series.name = labels[j];
    series.xValuesSource = `'IPP scaling'!$C$${start}:$C$${end}`;
    series.valuesSource = `'IPP scaling'!$${c}$${start}:$${c}$${end}`;
    series.line = { fill: [orange, blue, grey][j], width: j === 2 ? 1 : 2, style: j === 2 ? 'dashed' : 'solid' };
    series.fill = [orange, blue, grey][j];
  });
  chart.titleTextStyle.fontSize = 13;
  chart.titleTextStyle.typeface = 'Arial';
  chart.legend = { position: 'top', textStyle: { typeface: 'Arial', fontSize: 10 } };
  chart.xAxis = { numberFormatCode: '0', numberFormatSourceLinked: false, textStyle: { typeface: 'Arial', fontSize: 10 } };
  chart.yAxis = { numberFormatCode: metric === 'speedup' ? '0"x"' : '#,##0', numberFormatSourceLinked: false, textStyle: { typeface: 'Arial', fontSize: 10 } };
  chart.xAxis.title.text = 'Workers';
  chart.yAxis.title.text = metric === 'speedup' ? 'Speedup vs 1 worker (x)' : 'Aggregate throughput (ops/s)';
  const r = 6 + Math.floor(i / 2) * 24, left = i % 2 === 0;
  const from = `${left ? 'A' : 'I'}${r}`, to = `${left ? 'H' : 'P'}${r + 22}`;
  chart.setPosition(from, to);
  chartRegions.push(`${from}:${to}`);
}

// Verify formulas against independent JavaScript calculations and test a source edit.
const close = (actual, expected) => assert.ok(typeof actual === 'number' && Math.abs(actual - expected) <= Math.max(1, Math.abs(expected)) * 1e-10, `${actual} != ${expected}`);
const example = drbg.get(newLabel, 'ML-DSA-65', 'keygen', 64);
const source = sheets['DRBG data'].getRange(`F${example.sourceRow}`);
const calculated = scaling.getRange(`E${pairStarts.get('ML-DSA-65/keygen') + threads.indexOf(64)}`);
source.values = [[example.ops_per_sec * 1.01]];
close(calculated.values[0][0], example.ops_per_sec * 1.01);
source.values = [[example.ops_per_sec]];
const rawRange = sheets['DRBG data'].getRange(`A8:G${drbg.rows.length + 7}`), original = rawRange.values;
rawRange.values = [...original].reverse();
close(calculated.values[0][0], example.ops_per_sec);
rawRange.values = original;
wb.recalculate();
let checked = 0;
for (const [a, o] of pairs) {
  const first = pairStarts.get(`${a}/${o}`);
  for (let i = 0; i < threads.length; i++) {
    const t = threads[i], old = baseline.get(oldLabel, a, o, t).ops_per_sec, next = drbg.get(newLabel, a, o, t).ops_per_sec;
    const expected = [old, next, old / baseline.get(oldLabel, a, o, 1).ops_per_sec, next / drbg.get(newLabel, a, o, 1).ops_per_sec, next / old];
    scaling.getRange(`D${first + i}:H${first + i}`).values[0].forEach((v, j) => { close(v, expected[j]); checked++; });
  }
}
for (const family of ['ML-KEM', 'ML-DSA']) baseline.pairs(family).forEach(([a, o], i) => {
  const values = sheets[`${family} library table`].getRange(`C${i + 6}:${col(baseline.libraries.length + 1)}${i + 6}`).values[0];
  baseline.libraries.forEach((l, j) => {
    const src = baseline.get(l, a, o);
    if (src) close(values[j], src.ops_per_sec); else assert.equal(values[j], 'n.a.');
  });
});
assert.equal(charts.charts.items.length, 6);
for (const chart of charts.charts.items) for (const s of chart.series.items) assert.ok(s.valuesSource.includes('IPP scaling') && s.xValuesSource.includes('IPP scaling'));
console.log((await wb.inspect({ kind: 'table', range: "'IPP findings'!A13:I14", include: 'values,formulas', tableMaxRows: 2, tableMaxCols: 9, maxChars: 1600 })).ndjson);
const errors = await wb.inspect({ kind: 'match', searchTerm: '#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!', options: { useRegex: true, maxResults: 20 }, maxChars: 2400 });
if (/"(value|displayValue)"\s*:\s*"#/.test(errors.ndjson)) throw new Error(errors.ndjson);
console.log(errors.ndjson);
await fs.mkdir(path.dirname(output), { recursive: true });
await (await SpreadsheetFile.exportXlsx(wb)).save(output);
await fs.rm(`${output}.inspect.ndjson`, { force: true });
const python = process.env.PYTHON_BIN ?? path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3');
execFileSync(python, [fileURLToPath(new URL('./cache-report-charts.py', import.meta.url)), output], { stdio: 'inherit' });
const previews = path.join(process.env.IPP_REPORT_QA_DIR ?? '/tmp/ipp-excel-01a21cde', 'previews');
await fs.mkdir(previews, { recursive: true });
for (const [name, range] of [['IPP findings', 'A1:I40'], ['IPP scaling', 'A1:H15'], ['ML-KEM library table', 'A1:H15'], ['ML-DSA library table', 'A1:H15'], ['Baseline data', 'A1:G12'], ['DRBG data', 'A1:G12']]) {
  const image = await wb.render({ sheetName: name, range, scale: 1, format: 'png' });
  await fs.writeFile(path.join(previews, `${name}.png`), new Uint8Array(await image.arrayBuffer()));
}
for (let i = 0; i < chartRegions.length; i++) {
  const image = await wb.render({ sheetName: 'RNG scaling charts', range: chartRegions[i], scale: 1.2, format: 'png' });
  await fs.writeFile(path.join(previews, `chart-${i + 1}.png`), new Uint8Array(await image.arrayBuffer()));
}
console.log(`Created ${output}; ${baseline.rows.length + drbg.rows.length} raw rows; ${checked} scaling values reconciled; 6 editable charts. Previews: ${previews}`);
