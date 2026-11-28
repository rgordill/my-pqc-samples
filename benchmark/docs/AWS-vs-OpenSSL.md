# AWS-LC and OpenSSL PQC comparison — 2026-11-26

Source: [summary.csv](../results/20261126_183201/summary.csv) and [run.log](../results/20261126_183201/run.log).

Test timestamp: **2026-11-26T18:32:01+00:00**, as recorded by the benchmark host.

This comparison uses **AWS-LC (5.15.0)**, **OpenSSL (4.1.0)** and **OpenSSL (3.6.5)** on Intel(R) Xeon(R) Platinum 8488C. Values below are single-thread operations/second. Ratios above 1 favor AWS-LC; ratios below 1 favor OpenSSL.

| Algorithm | Operation | AWS-LC (5.15.0) | OpenSSL (4.1.0) | AWS / OpenSSL 4 | AWS / OpenSSL 3 |
| --- | --- | --- | --- | --- | --- |
| ML-KEM-512 | keygen | 126,326.5 | 48,552.1 | 2.60× | 2.57× |
| ML-KEM-768 | keygen | 81,419.7 | 32,733.3 | 2.49× | 2.50× |
| ML-KEM-1024 | keygen | 57,147.2 | 21,451.0 | 2.66× | 2.68× |
| ML-KEM-512 | encaps | 116,689.2 | 73,710.4 | 1.58× | 1.59× |
| ML-KEM-768 | encaps | 78,744.5 | 57,954.1 | 1.36× | 1.39× |
| ML-KEM-1024 | encaps | 54,837.9 | 43,600.6 | 1.26× | 1.28× |
| ML-KEM-512 | decaps | 95,217.5 | 48,435.0 | 1.97× | 1.98× |
| ML-KEM-768 | decaps | 64,644.9 | 37,003.3 | 1.75× | 1.77× |
| ML-KEM-1024 | decaps | 45,960.6 | 28,118.2 | 1.63× | 1.65× |
| ML-DSA-44 | keygen | 36,605.0 | 32,886.4 | 1.11× | 3.03× |
| ML-DSA-65 | keygen | 21,094.1 | 15,143.4 | 1.39× | 3.16× |
| ML-DSA-87 | keygen | 13,087.5 | 14,254.5 | 0.92× | 2.70× |
| ML-DSA-44 | sign | 12,738.8 | 8,670.0 | 1.47× | 5.74× |
| ML-DSA-65 | sign | 8,025.2 | 5,322.8 | 1.51× | 5.86× |
| ML-DSA-87 | sign | 6,385.0 | 4,660.9 | 1.37× | 5.44× |
| ML-DSA-44 | verify | 35,695.7 | 40,935.7 | 0.87× | 3.24× |
| ML-DSA-65 | verify | 21,267.4 | 26,708.5 | 0.80× | 2.98× |
| ML-DSA-87 | verify | 13,096.1 | 17,475.1 | 0.75× | 2.87× |

## What the measurements show

AWS-LC leads OpenSSL on the measured ML-KEM operations. For ML-DSA, the answer depends on the operation: OpenSSL 4.x is substantially closer to AWS-LC than OpenSSL 3.x and leads AWS-LC on verification in this run. AWS-LC is therefore not uniformly faster across PQC operations. The [full report](REPORT.md) includes GnuTLS, IPP Crypto and BoringSSL, which lead some operations omitted by a two-library comparison.

## Implementation interpretation

The prior scalar-only description of OpenSSL is no longer valid for the current release. The checked-out OpenSSL source includes `crypto/ml_dsa/asm/ml_dsa_ntt-x86_64.pl` and architecture-specific Keccak generators under `crypto/sha/asm/`. These files establish that optimized implementations exist; the supplied throughput results do not establish which assembly routines ran on the benchmark host.

The CSV and log contain no new function profiles, instruction counts, or cycles/op measurements. Consequently, this analysis makes no numerical attribution to NTT vectorization, Keccak batching, EVP dispatch, entropy generation, or serialization. Profiling the exact recorded binaries on the same host is required before proposing a root-cause optimization.

## Scaling and scope

Use the full report's scaling tables to compare the same algorithm and operation at the same thread count. Ratios from one thread must not be carried over to a 64-thread workload. This run excludes SLH-DSA and has one measurement per combination, so it supports neither SLH-DSA conclusions nor confidence intervals.
