# PQC Benchmark Report — 2026-11-26

Source: [summary.csv](../results/20261126_183201/summary.csv) and [run.log](../results/20261126_183201/run.log).

Test timestamp: **2026-11-26T18:32:01+00:00**, as recorded by the benchmark host.

## Environment and coverage

| Property | Recorded value |
| --- | --- |
| Host | demo-0.sandbox5256.opentlc.com |
| CPU | Intel(R) Xeon(R) Platinum 8488C |
| Online logical CPUs | 96 |
| Physical cores per socket | 48 |
| Kernel | 7.3.4-300.fc45.x86_64 |
| CPU affinity | taskset -c 10-73 |
| Threads tested | 1, 2, 4, 8, 16, 32, 64 |
| Libraries | AWS-LC (5.15.0); BoringSSL (0.20261105.0); GnuTLS (3.8.14); IPP Crypto (2.4.0); OpenSSL (3.6.5); OpenSSL (4.1.0) |
| Successful measurements | 616 |
| Skipped attempts | 84 |
| Failed attempts | 0 |

The run tests ML-KEM and ML-DSA primitive operations. SLH-DSA was filtered out; this run supports no SLH-DSA performance conclusions. An em dash means no measurement was recorded for that combination, not zero throughput. GnuTLS exposes only ML-KEM-768 key generation in this client, plus the three ML-DSA parameter sets. BoringSSL coverage is limited to the parameter sets exposed by its backend.

## Single-thread throughput (operations/second)

### ML-KEM

| Algorithm | Operation | AWS-LC (5.15.0) | BoringSSL (0.20261105.0) | GnuTLS (3.8.14) | IPP Crypto (2.4.0) | OpenSSL (3.6.5) | OpenSSL (4.1.0) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ML-KEM-512 | keygen | 126,326.5 | — | — | 44,206.5 | 49,092.1 | 48,552.1 |
| ML-KEM-768 | keygen | 81,419.7 | 47,741.2 | 101,661.7 | 29,359.9 | 32,515.1 | 32,733.3 |
| ML-KEM-1024 | keygen | 57,147.2 | — | — | 20,652.9 | 21,299.4 | 21,451.0 |
| ML-KEM-512 | encaps | 116,689.2 | — | — | 38,569.2 | 73,299.3 | 73,710.4 |
| ML-KEM-768 | encaps | 78,744.5 | 74,155.7 | — | 27,266.5 | 56,846.6 | 57,954.1 |
| ML-KEM-1024 | encaps | 54,837.9 | — | — | 20,226.7 | 42,927.8 | 43,600.6 |
| ML-KEM-512 | decaps | 95,217.5 | — | — | 27,694.7 | 48,179.4 | 48,435.0 |
| ML-KEM-768 | decaps | 64,644.9 | 48,380.3 | — | 19,678.5 | 36,516.0 | 37,003.3 |
| ML-KEM-1024 | decaps | 45,960.6 | — | — | 14,757.4 | 27,803.0 | 28,118.2 |

### ML-DSA

| Algorithm | Operation | AWS-LC (5.15.0) | BoringSSL (0.20261105.0) | GnuTLS (3.8.14) | IPP Crypto (2.4.0) | OpenSSL (3.6.5) | OpenSSL (4.1.0) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ML-DSA-44 | keygen | 36,605.0 | — | 19,784.5 | 41,468.5 | 12,075.2 | 32,886.4 |
| ML-DSA-65 | keygen | 21,094.1 | 14,954.5 | 27,688.0 | 18,523.7 | 6,684.6 | 15,143.4 |
| ML-DSA-87 | keygen | 13,087.5 | — | 18,258.1 | 16,077.6 | 4,839.3 | 14,254.5 |
| ML-DSA-44 | sign | 12,738.8 | — | 4,568.9 | 11,431.1 | 2,220.3 | 8,670.0 |
| ML-DSA-65 | sign | 8,025.2 | 4,263.8 | 10,751.3 | 6,956.2 | 1,368.9 | 5,322.8 |
| ML-DSA-87 | sign | 6,385.0 | — | 8,853.4 | 5,859.9 | 1,173.9 | 4,660.9 |
| ML-DSA-44 | verify | 35,695.7 | — | 18,759.5 | 39,580.3 | 11,009.6 | 40,935.7 |
| ML-DSA-65 | verify | 21,267.4 | 18,485.1 | 29,873.9 | 25,035.7 | 7,147.5 | 26,708.5 |
| ML-DSA-87 | verify | 13,096.1 | — | 18,997.0 | 15,944.6 | 4,560.2 | 17,475.1 |

## Fastest measured library at one thread

| Algorithm | Operation | Library | Operations/second |
| --- | --- | --- | --- |
| ML-KEM-512 | keygen | AWS-LC (5.15.0) | 126,326.5 |
| ML-KEM-768 | keygen | GnuTLS (3.8.14) | 101,661.7 |
| ML-KEM-1024 | keygen | AWS-LC (5.15.0) | 57,147.2 |
| ML-KEM-512 | encaps | AWS-LC (5.15.0) | 116,689.2 |
| ML-KEM-768 | encaps | AWS-LC (5.15.0) | 78,744.5 |
| ML-KEM-1024 | encaps | AWS-LC (5.15.0) | 54,837.9 |
| ML-KEM-512 | decaps | AWS-LC (5.15.0) | 95,217.5 |
| ML-KEM-768 | decaps | AWS-LC (5.15.0) | 64,644.9 |
| ML-KEM-1024 | decaps | AWS-LC (5.15.0) | 45,960.6 |
| ML-DSA-44 | keygen | IPP Crypto (2.4.0) | 41,468.5 |
| ML-DSA-65 | keygen | GnuTLS (3.8.14) | 27,688.0 |
| ML-DSA-87 | keygen | GnuTLS (3.8.14) | 18,258.1 |
| ML-DSA-44 | sign | AWS-LC (5.15.0) | 12,738.8 |
| ML-DSA-65 | sign | GnuTLS (3.8.14) | 10,751.3 |
| ML-DSA-87 | sign | GnuTLS (3.8.14) | 8,853.4 |
| ML-DSA-44 | verify | OpenSSL (4.1.0) | 40,935.7 |
| ML-DSA-65 | verify | GnuTLS (3.8.14) | 29,873.9 |
| ML-DSA-87 | verify | GnuTLS (3.8.14) | 18,997.0 |

## OpenSSL comparison

At one thread, OpenSSL (4.1.0) / OpenSSL (3.6.5) throughput ratios range from **0.99×–1.02× for ML-KEM** and **2.27×–3.97× for ML-DSA** across the measured parameter sets and operations. ML-KEM performance is very similar between these two builds; ML-DSA shows a substantial improvement in the newer major version. These are ratios within this run, not an isolated version-upgrade experiment.

## Thread scaling

Speedup is aggregate throughput at N threads divided by the same library/algorithm/operation at one thread.

### ML-KEM-768 key generation

| Library | 1 threads | 2 threads | 4 threads | 8 threads | 16 threads | 32 threads | 64 threads |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AWS-LC (5.15.0) | 1.00× | 1.98× | 3.95× | 7.85× | 15.55× | 28.58× | 30.55× |
| BoringSSL (0.20261105.0) | 1.00× | 2.01× | 4.01× | 8.02× | 16.03× | 30.46× | 41.61× |
| GnuTLS (3.8.14) | 1.00× | 2.00× | 3.99× | 7.99× | 15.97× | 30.38× | 43.62× |
| IPP Crypto (2.4.0) | 1.00× | 1.99× | 3.94× | 4.93× | 5.06× | 5.13× | 5.18× |
| OpenSSL (3.6.5) | 1.00× | 1.93× | 3.72× | 7.31× | 14.08× | 24.84× | 32.85× |
| OpenSSL (4.1.0) | 1.00× | 1.98× | 3.95× | 7.89× | 15.84× | 29.87× | 42.15× |

### ML-DSA-65 key generation

| Library | 1 threads | 2 threads | 4 threads | 8 threads | 16 threads | 32 threads | 64 threads |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AWS-LC (5.15.0) | 1.00× | 1.99× | 3.99× | 7.96× | 15.94× | 30.19× | 42.15× |
| BoringSSL (0.20261105.0) | 1.00× | 1.99× | 3.99× | 7.96× | 15.98× | 29.44× | 39.56× |
| GnuTLS (3.8.14) | 1.00× | 2.01× | 4.05× | 8.06× | 16.21× | 29.77× | 41.89× |
| IPP Crypto (2.4.0) | 1.00× | 2.00× | 3.99× | 7.96× | 15.03× | 15.87× | 15.99× |
| OpenSSL (3.6.5) | 1.00× | 1.98× | 3.95× | 7.80× | 15.63× | 29.15× | 40.87× |
| OpenSSL (4.1.0) | 1.00× | 1.99× | 3.98× | 7.95× | 15.89× | 30.14× | 43.56× |

### ML-KEM-768 encapsulation

| Library | 1 threads | 2 threads | 4 threads | 8 threads | 16 threads | 32 threads | 64 threads |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AWS-LC (5.15.0) | 1.00× | 1.98× | 3.89× | 7.85× | 15.58× | 28.49× | 32.03× |
| BoringSSL (0.20261105.0) | 1.00× | 2.01× | 4.02× | 8.03× | 16.07× | 30.51× | 41.82× |
| GnuTLS (3.8.14) | — | — | — | — | — | — | — |
| IPP Crypto (2.4.0) | 1.00× | 2.00× | 4.01× | 8.00× | 10.62× | 10.83× | 10.87× |
| OpenSSL (3.6.5) | 1.00× | 1.92× | 3.80× | 7.48× | 14.80× | 27.06× | 37.93× |
| OpenSSL (4.1.0) | 1.00× | 1.98× | 3.95× | 7.90× | 15.80× | 30.04× | 42.54× |

### ML-DSA-65 signing

| Library | 1 threads | 2 threads | 4 threads | 8 threads | 16 threads | 32 threads | 64 threads |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AWS-LC (5.15.0) | 1.00× | 2.00× | 3.99× | 7.95× | 15.93× | 30.17× | 43.04× |
| BoringSSL (0.20261105.0) | 1.00× | 1.97× | 3.90× | 7.83× | 15.71× | 28.97× | 39.05× |
| GnuTLS (3.8.14) | 1.00× | 1.99× | 3.97× | 7.94× | 15.90× | 29.38× | 41.01× |
| IPP Crypto (2.4.0) | 1.00× | 1.97× | 3.99× | 7.95× | 15.84× | 29.96× | 40.17× |
| OpenSSL (3.6.5) | 1.00× | 1.95× | 3.83× | 7.77× | 15.34× | 29.74× | 40.68× |
| OpenSSL (4.1.0) | 1.00× | 1.99× | 3.93× | 7.90× | 15.69× | 30.03× | 43.04× |

At 64 threads the throughput gains are sublinear. The recorded affinity is taskset -c 10-73; the host reports 96 online logical CPUs and 48 physical cores per socket. Logical thread counts must not be interpreted as independent physical cores. IPP key generation saturates earlier than the other libraries in the displayed examples; this run contains no hardware-counter evidence establishing the cause.

## IPP Crypto and OpenSSL

| ML-KEM-768 operation | OpenSSL (4.1.0) | IPP Crypto (2.4.0) | IPP / OpenSSL |
| --- | --- | --- | --- |
| keygen | 32,733.3 | 29,359.9 | 0.90× |
| encaps | 57,954.1 | 27,266.5 | 0.47× |
| decaps | 37,003.3 | 19,678.5 | 0.53× |

IPP remains slower on these single-thread ML-KEM operations, but its ML-DSA performance is more competitive. Select by operation and concurrency rather than treating one library as uniformly fastest.

## GnuTLS no-op screening

The report excludes unsupported GnuTLS client combinations and rates above 1,000,000 operations/second **per thread** as suspected no-ops. The threshold is a conservative screening heuristic, not proof of correctness. Aggregate rates are divided by thread count before screening. 0 of 616 source rows were excluded. The original CSV is unchanged. The supplied GnuTLS rows do not cross this threshold. Throughput alone cannot establish whether an operation is genuine; correctness must be checked on the measured host. Use `--exclude-gnutls` to omit all GnuTLS rows when the measured host cannot be validated.

## Interpretation limits

- Each CSV row is one timed measurement. There are no independent repeats or confidence intervals, so small gaps do not establish a stable ranking.
- The logged sweep reports 616 successes, 84 skips and 0 failures. Skips represent unrecorded combinations, not successful zero-cost operations.
- At multiple threads, `ns_per_op` is the reciprocal of aggregate throughput, not per-request latency. It must not be presented as a latency percentile.
- Throughput does not validate signatures, shared secrets, or security properties. The benchmark client and algorithm coverage differ across libraries.
- No fresh perf counters or flamegraphs accompany this run. Earlier profile percentages and root-cause estimates have been removed rather than applied to new builds.
- Results measure raw cryptographic primitives, not TLS handshakes.

The companion [AWS-LC / OpenSSL analysis](AWS-vs-OpenSSL.md) uses the same run. Regenerate the Excel workbook with `bash scripts/generate-report.sh results/20261126_183201` from the benchmark directory.
