#!/usr/bin/env node
// Generate an Excel comparison from one benchmark run. No third-party CSV parser.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const benchDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const columns = ['library', 'algorithm', 'operation', 'threads', 'total_ops', 'ops_per_sec', 'ns_per_op'];
const operations = ['keygen', 'encaps', 'decaps', 'sign', 'verify'];

export const reportFilename = date => `PQC Algorithms comparison (update ${date}).xlsx`;

export function measurementFormula(lastRow, library, algorithm, operation, threads) {
  const criteria = `'summary'!$A$8:$A$${lastRow},${library},'summary'!$B$8:$B$${lastRow},${algorithm},'summary'!$C$8:$C$${lastRow},${operation},'summary'!$D$8:$D$${lastRow},${threads}`;
  return `=IF(COUNTIFS(${criteria})=0,"n.a.",SUMIFS('summary'!$F$8:$F$${lastRow},${criteria}))`;
}

// A conservative screening rule, not a cryptographic correctness test. Divide
// aggregate throughput by concurrency: a valid 64-thread run can exceed 1M/s.
export function screenResults(rows, { excludeGnutls = false, gnutlsMaxOpsPerThread = 1_000_000 } = {}) {
  const included = [], excluded = [];
  for (const row of rows) {
    let reason;
    if (/^GnuTLS(?:\s|$)/i.test(row.library)) {
      if (excludeGnutls) reason = 'GnuTLS excluded explicitly by report option';
      else if (!(row.algorithm === 'ML-KEM-768' && row.operation === 'keygen') &&
               !(/^ML-DSA-(44|65|87)$/.test(row.algorithm) && ['keygen', 'sign', 'verify'].includes(row.operation))) {
        reason = 'Unsupported GnuTLS benchmark combination; possible no-op';
      } else if (row.ops_per_sec / row.threads > gnutlsMaxOpsPerThread) {
        reason = `Suspected no-op: exceeds ${gnutlsMaxOpsPerThread} ops/s per thread`;
      }
    }
    if (reason) excluded.push({ ...row, reason }); else included.push(row);
  }
  if (!included.length) throw new Error('No usable measurements remain after screening');
  return { included, excluded };
}

export function parseResults(text) {
  const records = [];
  let row = [], field = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (ch === ',' || ch === '\n')) {
      row.push(field); field = '';
      if (ch === '\n') { if (row.some(x => x.trim())) records.push(row); row = []; }
    } else if (quoted || ch !== '\r') field += ch;
  }
  if (quoted) throw new Error('Unterminated CSV quote');
  row.push(field);
  if (row.some(x => x.trim())) records.push(row);
  if (records.shift()?.join(',') !== columns.join(',')) throw new Error(`Expected CSV header: ${columns.join(',')}`);
  if (!records.length) throw new Error('No benchmark results');
  const seen = new Set();
  return records.map((values, i) => {
    if (values.length !== columns.length) throw new Error(`CSV row ${i + 2}: expected seven fields`);
    const result = Object.fromEntries(columns.map((name, j) => [name, values[j]]));
    for (const name of columns.slice(3)) {
      if (!result[name].trim() || !Number.isFinite(Number(result[name])) || Number(result[name]) <= 0) {
        throw new Error(`CSV row ${i + 2}: ${name} must be a positive number`);
      }
      result[name] = Number(result[name]);
    }
    if (!Number.isSafeInteger(result.threads) || !Number.isSafeInteger(result.total_ops)) throw new Error(`CSV row ${i + 2}: counts must be integers`);
    if (!result.library.trim() || !/^(ML-KEM|ML-DSA|SLH-DSA)-/.test(result.algorithm) || !operations.includes(result.operation)) throw new Error(`CSV row ${i + 2}: invalid library, algorithm or operation`);
    const allowed = result.algorithm.startsWith('ML-KEM-') ? ['keygen', 'encaps', 'decaps'] : ['keygen', 'sign', 'verify'];
    if (!allowed.includes(result.operation)) throw new Error(`CSV row ${i + 2}: operation does not match algorithm`);
    const key = JSON.stringify([result.library, result.algorithm, result.operation, result.threads]);
    if (seen.has(key)) throw new Error(`Duplicate benchmark measurement: ${key}`);
    seen.add(key);
    return result;
  });
}

export function buildModel(sourceRows, log, runName, screening = {}) {
  const { included: rows, excluded } = screenResults(sourceRows, screening);
  const field = label => log.match(new RegExp(`^[ \\t]*${label}:[ \\t]*(.+)$`, 'm'))?.[1]?.trim();
  const timestamp = field('Date');
  // Preserve the offset in run.log. A timestamp directory has no timezone.
  const fallback = /^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})$/.exec(runName);
  const date = timestamp?.slice(0, 10) ?? (fallback ? `${fallback[1]}-${fallback[2]}-${fallback[3]}` : null);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new Error('Cannot determine test date from run.log or YYYYMMDD_HHMMSS directory');
  const libraries = [...new Set(rows.map(r => r.library))].sort();
  const threads = [...new Set(rows.map(r => r.threads))].sort((a, b) => a - b);
  const lookup = new Map(rows.map((r, i) => [JSON.stringify([r.library, r.algorithm, r.operation, r.threads]), { ...r, sourceRow: i + 8 }]));
  const get = (l, a, o, t = 1) => lookup.get(JSON.stringify([l, a, o, t]));
  const families = [...new Set(rows.map(r => r.algorithm.startsWith('ML-KEM') ? 'ML-KEM' : r.algorithm.startsWith('ML-DSA') ? 'ML-DSA' : 'SLH-DSA'))];
  const pairs = family => [...new Map(rows.filter(r => r.algorithm.startsWith(`${family}-`)).map(r => [`${r.algorithm}/${r.operation}`, [r.algorithm, r.operation]])).values()]
    .sort((a, b) => operations.indexOf(a[1]) - operations.indexOf(b[1]) || a[0].localeCompare(b[0], undefined, { numeric: true }));
  const stats = Object.fromEntries(['Total runs', 'Succeeded', 'Skipped', 'Failed'].map(label => [label, field(label)]));
  if (stats.Succeeded !== undefined && Number(stats.Succeeded) !== sourceRows.length) throw new Error('run.log success count does not match summary.csv');
  return { rows, sourceCount: sourceRows.length, excluded, screening, log, runName, date, timestamp: timestamp ?? `${date} (timezone not recorded)`, libraries, threads, get, families, pairs, stats,
    host: field('Hostname') ?? 'Not recorded', cpu: field('Model') ?? 'Not recorded', kernel: field('Kernel') ?? 'Not recorded',
    affinity: field('CPU affinity') ?? 'Not recorded', cpus: field('Online CPUs') ?? 'Not recorded', cores: field('Cores/sock') ?? 'Not recorded' };
}

const num = n => n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const ratio = n => `${n.toFixed(2)}×`;
function markdownTable(headers, rows) {
  return [headers, headers.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n');
}

export function analysisMarkdown(m) {
  const { get, libraries, threads } = m;
  const maxThread = threads.at(-1);
  const table = pairs => markdownTable(['Algorithm', 'Operation', ...libraries], pairs.map(([a, o]) => [a, o, ...libraries.map(l => get(l, a, o) ? num(get(l, a, o).ops_per_sec) : '—')]));
  const scaling = (a, o) => markdownTable(['Library', ...threads.map(t => `${t} threads`)], libraries.map(l => [l, ...threads.map(t => {
    const r = get(l, a, o, t), base = get(l, a, o);
    return r && base ? ratio(r.ops_per_sec / base.ops_per_sec) : '—';
  })]));
  const winners = m.families.flatMap(f => m.pairs(f)).map(([a, o]) => {
    const ranked = libraries.flatMap(l => get(l, a, o) ? [get(l, a, o)] : []).sort((a, b) => b.ops_per_sec - a.ops_per_sec);
    return [a, o, ranked[0]?.library ?? 'Not measured', ranked[0] ? num(ranked[0].ops_per_sec) : '—'];
  });
  const version4 = libraries.find(l => /^OpenSSL \(4\./.test(l)), version3 = libraries.find(l => /^OpenSSL \(3\./.test(l));
  const comparison = family => m.pairs(family).flatMap(([a, o]) => get(version4, a, o) && get(version3, a, o) ? [get(version4, a, o).ops_per_sec / get(version3, a, o).ops_per_sec] : []);
  const range = family => { const values = comparison(family); return values.length ? `${ratio(Math.min(...values))}–${ratio(Math.max(...values))}` : 'not measured'; };
  const context = `Source: [summary.csv](../results/${m.runName}/summary.csv) and [run.log](../results/${m.runName}/run.log).\n\nTest timestamp: **${m.timestamp}**, as recorded by the benchmark host.\n\n`;
  const report = `# PQC Benchmark Report — ${m.date}\n\n${context}## Environment and coverage\n\n${markdownTable(['Property', 'Recorded value'], [
    ['Host', m.host], ['CPU', m.cpu], ['Online logical CPUs', m.cpus], ['Physical cores per socket', m.cores], ['Kernel', m.kernel], ['CPU affinity', m.affinity], ['Threads tested', threads.join(', ')], ['Libraries', libraries.join('; ')],
    ['Successful measurements', m.rows.length], ['Skipped attempts', m.stats.Skipped ?? 'Not recorded'], ['Failed attempts', m.stats.Failed ?? 'Not recorded']
  ])}\n\nThe run tests ${m.families.join(' and ')} primitive operations. ${m.families.includes('SLH-DSA') ? '' : 'SLH-DSA was filtered out; this run supports no SLH-DSA performance conclusions. '}An em dash means no measurement was recorded for that combination, not zero throughput. GnuTLS exposes only ML-KEM-768 key generation in this client, plus the three ML-DSA parameter sets. BoringSSL coverage is limited to the parameter sets exposed by its backend.\n\n## Single-thread throughput (operations/second)\n\n${m.families.map(f => `### ${f}\n\n${table(m.pairs(f))}`).join('\n\n')}\n\n## Fastest measured library at one thread\n\n${markdownTable(['Algorithm', 'Operation', 'Library', 'Operations/second'], winners)}\n\n## OpenSSL comparison\n\nAt one thread, ${version4 ?? 'OpenSSL 4.x'} / ${version3 ?? 'OpenSSL 3.x'} throughput ratios range from **${range('ML-KEM')} for ML-KEM** and **${range('ML-DSA')} for ML-DSA** across the measured parameter sets and operations. ML-KEM performance is very similar between these two builds; ML-DSA shows a substantial improvement in the newer major version. These are ratios within this run, not an isolated version-upgrade experiment.\n\n## Thread scaling\n\nSpeedup is aggregate throughput at N threads divided by the same library/algorithm/operation at one thread.\n\n### ML-KEM-768 key generation\n\n${scaling('ML-KEM-768', 'keygen')}\n\n### ML-DSA-65 key generation\n\n${scaling('ML-DSA-65', 'keygen')}\n\n### ML-KEM-768 encapsulation\n\n${scaling('ML-KEM-768', 'encaps')}\n\n### ML-DSA-65 signing\n\n${scaling('ML-DSA-65', 'sign')}\n\nAt ${maxThread} threads the throughput gains are sublinear. The recorded affinity is ${m.affinity}; the host reports ${m.cpus} online logical CPUs and ${m.cores} physical cores per socket. Logical thread counts must not be interpreted as independent physical cores. IPP key generation saturates earlier than the other libraries in the displayed examples; this run contains no hardware-counter evidence establishing the cause.\n\n## IPP Crypto and OpenSSL\n\n${markdownTable(['ML-KEM-768 operation', version4 ?? 'OpenSSL 4.x', libraries.find(l => l.startsWith('IPP Crypto')) ?? 'IPP Crypto', 'IPP / OpenSSL'], ['keygen', 'encaps', 'decaps'].map(o => {
    const a = get(version4, 'ML-KEM-768', o), b = get(libraries.find(l => l.startsWith('IPP Crypto')), 'ML-KEM-768', o);
    return [o, a ? num(a.ops_per_sec) : '—', b ? num(b.ops_per_sec) : '—', a && b ? ratio(b.ops_per_sec / a.ops_per_sec) : '—'];
  }))}\n\nIPP remains slower on these single-thread ML-KEM operations, but its ML-DSA performance is more competitive. Select by operation and concurrency rather than treating one library as uniformly fastest.\n\n## GnuTLS no-op screening\n\nThe report excludes unsupported GnuTLS client combinations and rates above ${(m.screening.gnutlsMaxOpsPerThread ?? 1_000_000).toLocaleString('en-US')} operations/second **per thread** as suspected no-ops. The threshold is a conservative screening heuristic, not proof of correctness. Aggregate rates are divided by thread count before screening. ${m.excluded.length} of ${m.sourceCount} source rows were excluded. The original CSV is unchanged. ${m.excluded.length ? 'The generated workbook lists excluded rows and reasons on its Excluded measurements sheet.' : 'The supplied GnuTLS rows do not cross this threshold.'} Throughput alone cannot establish whether an operation is genuine; correctness must be checked on the measured host. Use \`--exclude-gnutls\` to omit all GnuTLS rows when the measured host cannot be validated.\n\n## Interpretation limits\n\n- Each CSV row is one timed measurement. There are no independent repeats or confidence intervals, so small gaps do not establish a stable ranking.\n- The logged sweep reports ${m.stats.Succeeded ?? m.sourceCount} successes, ${m.stats.Skipped ?? 'unknown'} skips and ${m.stats.Failed ?? 'unknown'} failures. Skips represent unrecorded combinations, not successful zero-cost operations.\n- At multiple threads, \`ns_per_op\` is the reciprocal of aggregate throughput, not per-request latency. It must not be presented as a latency percentile.\n- Throughput does not validate signatures, shared secrets, or security properties. The benchmark client and algorithm coverage differ across libraries.\n- No fresh perf counters or flamegraphs accompany this run. Earlier profile percentages and root-cause estimates have been removed rather than applied to new builds.\n- Results measure raw cryptographic primitives, not TLS handshakes.\n\nThe companion [AWS-LC / OpenSSL analysis](AWS-vs-OpenSSL.md) uses the same run. Regenerate the Excel workbook with \`bash scripts/generate-report.sh results/${m.runName}\` from the benchmark directory.\n`;
  const aws = libraries.find(l => l.startsWith('AWS-LC'));
  const awsRows = m.families.flatMap(f => m.pairs(f)).map(([a, o]) => {
    const av = get(aws, a, o), v4 = get(version4, a, o), v3 = get(version3, a, o);
    return [a, o, av ? num(av.ops_per_sec) : '—', v4 ? num(v4.ops_per_sec) : '—', av && v4 ? ratio(av.ops_per_sec / v4.ops_per_sec) : '—', av && v3 ? ratio(av.ops_per_sec / v3.ops_per_sec) : '—'];
  });
  const awsReport = `# AWS-LC and OpenSSL PQC comparison — ${m.date}\n\n${context}This comparison uses **${aws ?? 'AWS-LC'}**, **${version4 ?? 'OpenSSL 4.x'}** and **${version3 ?? 'OpenSSL 3.x'}** on ${m.cpu}. Values below are single-thread operations/second. Ratios above 1 favor AWS-LC; ratios below 1 favor OpenSSL.\n\n${markdownTable(['Algorithm', 'Operation', aws ?? 'AWS-LC', version4 ?? 'OpenSSL 4.x', 'AWS / OpenSSL 4', 'AWS / OpenSSL 3'], awsRows)}\n\n## What the measurements show\n\nAWS-LC leads OpenSSL on the measured ML-KEM operations. For ML-DSA, the answer depends on the operation: OpenSSL 4.x is substantially closer to AWS-LC than OpenSSL 3.x and leads AWS-LC on verification in this run. AWS-LC is therefore not uniformly faster across PQC operations. The [full report](REPORT.md) includes GnuTLS, IPP Crypto and BoringSSL, which lead some operations omitted by a two-library comparison.\n\n## Implementation interpretation\n\nThe prior scalar-only description of OpenSSL is no longer valid for the current release. The checked-out OpenSSL source includes \`crypto/ml_dsa/asm/ml_dsa_ntt-x86_64.pl\` and architecture-specific Keccak generators under \`crypto/sha/asm/\`. These files establish that optimized implementations exist; the supplied throughput results do not establish which assembly routines ran on the benchmark host.\n\nThe CSV and log contain no new function profiles, instruction counts, or cycles/op measurements. Consequently, this analysis makes no numerical attribution to NTT vectorization, Keccak batching, EVP dispatch, entropy generation, or serialization. Profiling the exact recorded binaries on the same host is required before proposing a root-cause optimization.\n\n## Scaling and scope\n\nUse the full report's scaling tables to compare the same algorithm and operation at the same thread count. Ratios from one thread must not be carried over to a 64-thread workload. This run excludes SLH-DSA and has one measurement per combination, so it supports neither SLH-DSA conclusions nor confidence intervals.\n`;
  return { report, awsReport };
}

async function loadArtifactTool() {
  const candidates = [process.env.ARTIFACT_TOOL_NODE_MODULES, path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules')].filter(Boolean);
  try { return await import('@oai/artifact-tool'); } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  }
  for (const modules of candidates) {
    const require = createRequire(path.join(path.resolve(modules), '__report_loader.cjs'));
    try { return await import(pathToFileURL(require.resolve('@oai/artifact-tool')).href); } catch (error) {
      if (!['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND'].includes(error.code)) throw error;
    }
  }
  throw new Error('Cannot load @oai/artifact-tool. Set ARTIFACT_TOOL_NODE_MODULES to the bundled node_modules directory.');
}

export async function createWorkbook(m, output, previews, template = path.join(benchDir, 'report', 'PQC Algorithms comparison (update 2026-09).xlsx')) {
  const { Workbook, SpreadsheetFile } = await loadArtifactTool();
  const wb = Workbook.create();
  const sourceLabel = (column, label) => `=INDEX('summary'!$${column}$8:$${column}$${m.rows.length + 7},MATCH("${label.replaceAll('"', '""')}",'summary'!$${column}$8:$${column}$${m.rows.length + 7},0))`;
  const col = n => { let s = ''; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
  const base = (name, lastRow, lastCol) => {
    const s = wb.worksheets.add(name);
    s.showGridLines = false;
    s.getRange(`A1:${lastCol}${lastRow}`).format.font = { name: 'Arial', size: 10, color: '#202F43' };
    s.getRange(`A1:${lastCol}${lastRow}`).format.columnWidthPx = 155;
    s.getRange(`A1:A${lastRow}`).format.columnWidthPx = 220;
    s.getRange(`A2`).values = [[name === 'summary' ? 'PQC benchmark results' : name]];
    s.getRange('A2').format.font = { size: 14, bold: true };
    s.getRange('A3').values = [[`Test date: ${m.date}`]];
    return s;
  };
  const header = (s, range) => { s.getRange(range).format = { fill: '#263D55', font: { bold: true, color: '#FFFFFF' }, wrapText: true, rowHeightPx: 38, horizontalAlignment: 'center', verticalAlignment: 'center' }; };
  const raw = base('summary', m.rows.length + 8, 'G');
  raw.getRange('C3').values = [[`Run: ${m.runName}`]];
  raw.getRange('A4').values = [[`Timestamp: ${m.timestamp}`]];
  raw.getRange('A5').values = [[`Source: results/${m.runName}/summary.csv and run.log`]];
  raw.getRange('A6').values = [[`${m.rows.length} included; ${m.excluded.length} excluded. CPU: ${m.cpu}`]];
  raw.getRange('A7:G7').values = [columns]; header(raw, 'A7:G7');
  raw.getRange(`A8:G${m.rows.length + 7}`).values = m.rows.map(r => columns.map(c => r[c]));
  raw.getRange(`D8:E${m.rows.length + 7}`).setNumberFormat('#,##0');
  raw.getRange(`F8:G${m.rows.length + 7}`).setNumberFormat('#,##0.0');
  raw.tables.add(`A7:G${m.rows.length + 7}`, true, 'BenchmarkResults'); raw.freezePanes.freezeRows(7);
  if (m.excluded.length) {
    const s = base('Excluded measurements', m.excluded.length + 6, 'H');
    s.getRange('A4').values = [['Removed from comparisons; original CSV is unchanged.']];
    s.getRange('A5:H5').values = [[...columns, 'Exclusion reason']]; header(s, 'A5:H5');
    s.getRange(`A6:H${m.excluded.length + 5}`).values = m.excluded.map(r => [...columns.map(c => r[c]), r.reason]);
    s.getRange(`H6:H${m.excluded.length + 5}`).format.columnWidthPx = 450;
  }
  for (const family of m.families) {
    const pairs = m.pairs(family), last = col(m.libraries.length + 1);
    const categoryCol = col(m.libraries.length + 2);
    const table = base(`${family} library table`, pairs.length + 8, last);
    table.getRange('C3').values = [['Single thread (operations/second)']];
    table.getRange(`A5:${last}5`).values = [['Algorithm', 'Operation', ...m.libraries]]; header(table, `A5:${last}5`);
    m.libraries.forEach((l, j) => table.getRange(`${col(j + 2)}5`).formulas = [[sourceLabel('A', l)]]);
    pairs.forEach(([a, o], i) => {
      table.getRange(`A${i + 6}:B${i + 6}`).formulas = [[sourceLabel('B', a), sourceLabel('C', o)]];
      m.libraries.forEach((l, j) => {
        const cell = table.getRange(`${col(j + 2)}${i + 6}`);
        cell.formulas = [[measurementFormula(m.rows.length + 7, `${col(j + 2)}$5`, `$A${i + 6}`, `$B${i + 6}`, '1')]];
      });
      table.getRange(`${categoryCol}${i + 6}`).formulas = [[`=SUBSTITUTE(A${i + 6},"${family}-","")&" "&B${i + 6}`]];
    });
    table.getRange(`C6:${last}${pairs.length + 5}`).setNumberFormat('#,##0.0');
    table.getRange(`C6:${last}${pairs.length + 5}`).format.horizontalAlignment = 'right';
    table.getRange(`A${pairs.length + 7}`).values = [['n.a. = no measurement recorded; not zero throughput.']];
    const chartSheet = base(`${family} library chart`, 50, 'M');
    chartSheet.getRange('C3').values = [['Single thread (operations/second)']];
    table.getRange(`${categoryCol}5`).values = [['Algorithm operation']];
    const chart = chartSheet.charts.add('bar', [table.getRange(`${categoryCol}5:${categoryCol}${pairs.length + 5}`), ...m.libraries.map((_, j) => table.getRange(`${col(j + 2)}5:${col(j + 2)}${pairs.length + 5}`))]);
    chart.title = `${family} Performance 1-thread (bigger is better) — ${m.date}`;
    chart.titleTextStyle.fontSize = 13; chart.titleTextStyle.typeface = 'Arial';
    chart.legend = { position: 'right', textStyle: { typeface: 'Arial', fontSize: 10 } };
    chart.xAxis = { axisType: 'textAxis', textStyle: { typeface: 'Arial', fontSize: 10 } };
    chart.yAxis = { numberFormatCode: '#,##0', numberFormatSourceLinked: false, textStyle: { typeface: 'Arial', fontSize: 10 } };
    chart.setPosition('A5', 'H36');
  }
  for (const algorithm of ['ML-KEM-768', 'ML-DSA-65']) {
    if (!m.rows.some(r => r.algorithm === algorithm && r.operation === 'keygen')) continue;
    const last = col(m.threads.length);
    const s = base(`${algorithm} Keygen Scaling table`, 40, last);
    const n = m.libraries.length;
    s.getRange(`A5:${last}5`).values = [['Library (ops/s)', ...m.threads]]; header(s, `A5:${last}5`);
    for (let i = 0; i < n; i++) {
      s.getRange(`A${i + 6}`).formulas = [[sourceLabel('A', m.libraries[i])]];
      m.threads.forEach((t, j) => {
        s.getRange(`${col(j + 1)}${i + 6}`).formulas = [[measurementFormula(m.rows.length + 7, `$A${i + 6}`, `"${algorithm}"`, '"keygen"', `${col(j + 1)}$5`)]];
      });
    }
    s.getRange(`B6:${last}${n + 5}`).setNumberFormat('#,##0.0');
    const speed = n + 8;
    s.getRange(`A${speed}:${last}${speed}`).values = [['Speedup vs 1 thread', ...m.threads]]; header(s, `A${speed}:${last}${speed}`);
    const baseline = m.threads.indexOf(1);
    for (let i = 0; i < n; i++) {
      s.getRange(`A${speed + i + 1}`).formulas = [[`=A${i + 6}`]];
      m.threads.forEach((t, j) => {
        const cell = s.getRange(`${col(j + 1)}${speed + i + 1}`);
        if (baseline >= 0) cell.formulas = [[`=IF(ISNUMBER(${col(j + 1)}${i + 6}),IF(ISNUMBER($${col(baseline + 1)}${i + 6}),${col(j + 1)}${i + 6}/$${col(baseline + 1)}${i + 6},"n.a."),"n.a.")`]];
        else cell.values = [['n.a.']];
      });
    }
    s.getRange(`B${speed + 1}:${last}${speed + n}`).setNumberFormat('0.00"x"');
    s.getRange(`A${speed + n + 2}`).values = [['Speedup uses aggregate throughput, not per-request latency.']];
  }
  wb.recalculate();
  const errors = await wb.inspect({ kind: 'match', searchTerm: '#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!', options: { useRegex: true, maxResults: 10 }, maxChars: 2000 });
  if (/"(value|displayValue)"\s*:\s*"#/.test(errors.ndjson)) throw new Error(`Workbook formula errors: ${errors.ndjson}`);
  // Independently check every comparison formula against its CSV source.
  for (const family of m.families) {
    const sheet = wb.worksheets.getItem(`${family} library table`);
    const values = sheet.getRange(`C6:${col(m.libraries.length + 1)}${m.pairs(family).length + 5}`).values;
    m.pairs(family).forEach(([a, o], i) => m.libraries.forEach((l, j) => {
      const source = m.get(l, a, o);
      if (source ? !Number.isFinite(Number(values[i][j])) || Math.abs(Number(values[i][j]) - source.ops_per_sec) > 0.0001 : values[i][j] !== 'n.a.') throw new Error(`Reconciliation failed: ${l}/${a}/${o}`);
    }));
  }
  for (const algorithm of ['ML-KEM-768', 'ML-DSA-65']) {
    if (!m.rows.some(r => r.algorithm === algorithm && r.operation === 'keygen')) continue;
    const s = wb.worksheets.getItem(`${algorithm} Keygen Scaling table`);
    for (let i = 0; i < m.libraries.length; i++) {
      const library = m.libraries[i], baseline = m.get(library, algorithm, 'keygen', 1);
      for (let j = 0; j < m.threads.length; j++) {
        const r = m.get(library, algorithm, 'keygen', m.threads[j]);
        const rate = s.getRange(`${col(j + 1)}${i + 6}`).values[0][0];
        const speed = s.getRange(`${col(j + 1)}${m.libraries.length + i + 9}`).values[0][0];
        if (r && (!Number.isFinite(Number(rate)) || Math.abs(Number(rate) - r.ops_per_sec) > 0.0001)) throw new Error(`Scaling rate mismatch: ${library}/${algorithm}`);
        if (r && baseline && (!Number.isFinite(Number(speed)) || Math.abs(Number(speed) - r.ops_per_sec / baseline.ops_per_sec) > 1e-8)) throw new Error(`Speedup mismatch: ${library}/${algorithm}`);
      }
    }
  }
  // Prove that derived outputs respond to an input edit, then restore it.
  const example = m.rows.find(r => r.threads === 1 && !r.algorithm.startsWith('SLH-DSA'));
  if (example) {
    const source = m.get(example.library, example.algorithm, example.operation);
    const family = example.algorithm.startsWith('ML-KEM') ? 'ML-KEM' : 'ML-DSA';
    const i = m.pairs(family).findIndex(([a, o]) => a === example.algorithm && o === example.operation);
    const result = wb.worksheets.getItem(`${family} library table`).getRange(`${col(m.libraries.indexOf(example.library) + 2)}${i + 6}`);
    raw.getRange(`F${source.sourceRow}`).values = [[source.ops_per_sec * 1.01]];
    if (Math.abs(Number(result.values[0][0]) - source.ops_per_sec * 1.01) > 0.0001) throw new Error('Derived table did not recalculate');
    raw.getRange(`F${source.sourceRow}`).values = [[source.ops_per_sec]];
    // Reordering source observations must not change criteria-based results.
    const dataRange = raw.getRange(`A8:G${m.rows.length + 7}`);
    const original = dataRange.values;
    dataRange.values = [...original].reverse();
    if (Math.abs(Number(result.values[0][0]) - source.ops_per_sec) > 0.0001) throw new Error('Derived table changed after source row reorder');
    dataRange.values = original;
    wb.recalculate();
  }
  await fs.mkdir(path.dirname(output), { recursive: true });
  await (await SpreadsheetFile.exportXlsx(wb)).save(output);
  // Artifact Tool emits a diagnostic sidecar. Keep the report folder focused on reports.
  await fs.rm(`${output}.inspect.ndjson`, { force: true });
  if (previews) {
    await fs.mkdir(previews, { recursive: true });
    for (let i = 0; i < wb.worksheets.items.length; i++) {
      const s = wb.worksheets.getItemAt(i);
      const range = s.name.endsWith('library chart') ? 'A1:H52' : s.name === 'summary' ? 'A1:G13' : s.name.includes('Scaling') ? `A1:${col(m.threads.length)}${m.libraries.length * 2 + 10}` : `A1:${col(m.libraries.length + 1)}18`;
      const png = await wb.render({ sheetName: s.name, range, scale: 1, format: 'png' });
      await fs.writeFile(path.join(previews, `${s.name}.png`), new Uint8Array(await png.arrayBuffer()));
    }
  }
  // Preserve the example's native 3D chart styles/chartsheets. The authoring
  // runtime supports 2D charts only; Python changes these OOXML parts alone.
  execFileSync(process.env.PYTHON_BIN ?? 'python3', [path.join(benchDir, 'scripts/style-report-charts.py'), template, output, m.date], { stdio: 'inherit' });
  return wb;
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.length || args.includes('--help')) {
    console.log('Usage: generate-report.sh RESULTS_DIR [--output FILE.xlsx] [--update-analysis] [--preview-dir DIR]\n  [--template FILE.xlsx] [--exclude-gnutls] [--gnutls-max-ops-per-thread NUMBER]\nDate and library versions are read from the selected run, never hardcoded.');
    process.exitCode = args.length ? 0 : 1; return;
  }
  const runDir = path.resolve(args.shift());
  let output, previews, template, update = false;
  const screening = {};
  while (args.length) {
    const flag = args.shift();
    if (flag === '--update-analysis') update = true;
    else if (flag === '--exclude-gnutls') screening.excludeGnutls = true;
    else if (flag === '--gnutls-max-ops-per-thread' && args.length) {
      screening.gnutlsMaxOpsPerThread = Number(args.shift());
      if (!Number.isFinite(screening.gnutlsMaxOpsPerThread) || screening.gnutlsMaxOpsPerThread <= 0) throw new Error('GnuTLS screening limit must be positive');
    }
    else if (['--output', '--preview-dir', '--template'].includes(flag) && args.length) {
      const value = path.resolve(args.shift());
      if (flag === '--output') output = value; else if (flag === '--template') template = value; else previews = value;
    } else throw new Error(`Unknown or incomplete option: ${flag}`);
  }
  const csv = await fs.readFile(path.join(runDir, 'summary.csv'), 'utf8');
  const log = await fs.readFile(path.join(runDir, 'run.log'), 'utf8').catch(e => { if (e.code === 'ENOENT') return ''; throw e; });
  const m = buildModel(parseResults(csv), log, path.basename(runDir), screening);
  output ??= path.join(benchDir, 'report', reportFilename(m.date));
  await createWorkbook(m, output, previews, template);
  if (update) {
    const { report, awsReport } = analysisMarkdown(m);
    await fs.writeFile(path.join(benchDir, 'docs/REPORT.md'), report);
    await fs.writeFile(path.join(benchDir, 'docs/AWS-vs-OpenSSL.md'), awsReport);
  }
  console.log(`Created ${output}\n${m.rows.length} measurements; ${m.libraries.length} libraries; test date ${m.date}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(`ERROR: ${error.message}`); process.exitCode = 1; });
