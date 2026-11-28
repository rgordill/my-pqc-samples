# IPP benchmark RNG comparison

The IPP backend defaults to a separate OpenSSL AES-256 CTR-DRBG and entropy-source context for every worker. Each DRBG is independently instantiated before warmup and timing, using OpenSSL's SEED-SRC. OpenSSL's automatic reseeding remains enabled. Both ML-DSA and ML-KEM receive the worker's DRBG through IPP's RNG callback; cryptographic operations still execute in IPP.

The backend now links the OpenSSL 3.x installation selected by `OPENSSL3_ROOT`, which `scripts/build-deps.sh` already builds. Reconfigure and rebuild from the repository root:

```bash
cmake -S benchmark -B benchmark/build
cmake --build benchmark/build --target bench_ipp_crypto -j
```

Set `IPP_BENCH_RNG=rdseed` to pass null RNG callbacks and reproduce IPP's original entropy path. Set `IPP_BENCH_RNG=drbg` (the default) to use the worker DRBGs. These modes appear in both the banner and CSV library label as `IPP Crypto [RDSEED]` and `IPP Crypto [DRBG]`, so new measurements can be distinguished from each other and from historical results.

For an A/B sweep using the same CPU affinity and separate output directories:

```bash
IPP_BENCH_RNG=rdseed benchmark/scripts/run-pqc-bench.sh \
  --libraries ipp_crypto --algorithms ML-DSA-65 --pin-cpus 10-73 \
  benchmark/results/ipp-rdseed
IPP_BENCH_RNG=drbg benchmark/scripts/run-pqc-bench.sh \
  --libraries ipp_crypto --algorithms ML-DSA-65 --pin-cpus 10-73 \
  benchmark/results/ipp-drbg
```

Adjust the affinity to the benchmark host. The runner selects thread counts based on available CPUs. Repeat each mode on an otherwise idle host; use the same affinity, duration, and thread counts. A higher key-generation throughput ceiling with DRBG supports the RDSEED bottleneck diagnosis. This comparison includes RNG cost, and does not measure the IPP arithmetic alone.

All IPP setup and operation statuses are checked, including scratch-buffer size queries. Signature verification must also report a valid signature. Any IPP error, invalid signature, or DRBG failure terminates the process with a diagnostic and nonzero status before publishing a results table or CSV row. In particular, RDSEED exhaustion may now fail a run that the old backend would have counted as successful work.

Run integration checks after building:

```bash
python3 benchmark/tests/test_ipp_crypto.py -v
```

The Linux tests exercise ML-DSA and ML-KEM operations with two workers in both RNG modes, check callback selection, and inject setup, timed-operation, RNG, and signature-validation failures. Fault injection uses a temporary shared library and requires a C++ compiler. The default test paths use the bundled dependency installations; `IPP_BENCH_BINARY` can select another benchmark executable.
