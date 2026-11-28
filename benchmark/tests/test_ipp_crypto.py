#!/usr/bin/env python3
"""Integration checks against the built IPP backend (Linux, C++ compiler required)."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

BENCH = Path(__file__).resolve().parents[1]
BINARY = Path(os.environ.get('IPP_BENCH_BINARY', BENCH / 'build/bench_ipp_crypto'))


class IppBenchmarkTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        source = Path(cls.temp.name) / 'fault.cpp'
        cls.shim = source.with_suffix('.so')
        source.write_text(r'''
#include <ippcp.h>
#include <openssl/evp.h>
#include <cstdlib>
#include <cstring>
#include <dlfcn.h>
static bool fault(const char* name) {
    const char* value = std::getenv("IPP_TEST_FAULT");
    return value && std::strcmp(value, name) == 0;
}
extern "C" IppStatus ippsMLDSA_KeyGen(Ipp8u* pk, Ipp8u* sk,
    IppsMLDSAState* state, Ipp8u* scratch, IppBitSupplier rnd, void* param) {
    static thread_local unsigned calls = 0;
    ++calls;
    if (fault("setup") || (fault("timed") && calls > 1)) return ippStsErr;
    const bool rdseed = std::strcmp(std::getenv("IPP_BENCH_RNG"), "rdseed") == 0;
    if ((rnd == nullptr) != rdseed || (param == nullptr) != rdseed)
        return ippStsBadArgErr;
    auto real = reinterpret_cast<decltype(&ippsMLDSA_KeyGen)>(
        dlsym(RTLD_NEXT, "ippsMLDSA_KeyGen"));
    return real(pk, sk, state, scratch, rnd, param);
}
extern "C" IppStatus ippsMLDSA_Verify(const Ipp8u* msg, Ipp32s len,
    const Ipp8u* ctx, Ipp32s ctxlen, const Ipp8u* pk, const Ipp8u* sig,
    int* valid, IppsMLDSAState* state, Ipp8u* scratch) {
    if (fault("invalid")) { *valid = 0; return ippStsNoErr; }
    auto real = reinterpret_cast<decltype(&ippsMLDSA_Verify)>(
        dlsym(RTLD_NEXT, "ippsMLDSA_Verify"));
    return real(msg, len, ctx, ctxlen, pk, sig, valid, state, scratch);
}
extern "C" int EVP_RAND_generate(EVP_RAND_CTX* ctx, unsigned char* out,
    size_t len, unsigned int strength, int prediction,
    const unsigned char* additional, size_t additional_len) {
    if (fault("rng")) return 0;
    auto real = reinterpret_cast<decltype(&EVP_RAND_generate)>(
        dlsym(RTLD_NEXT, "EVP_RAND_generate"));
    return real(ctx, out, len, strength, prediction, additional, additional_len);
}
extern "C" int EVP_RAND_instantiate(EVP_RAND_CTX* ctx, unsigned int strength,
    int prediction, const unsigned char* personalization, size_t len,
    const OSSL_PARAM params[]) {
    if (fault("rng-init")) return 0;
    auto real = reinterpret_cast<decltype(&EVP_RAND_instantiate)>(
        dlsym(RTLD_NEXT, "EVP_RAND_instantiate"));
    return real(ctx, strength, prediction, personalization, len, params);
}
''')
        subprocess.run([
            os.environ.get('CXX', 'c++'), '-shared', '-fPIC', str(source),
            '-I' + str(BENCH / 'third_party/install/ipp-crypto/include'),
            '-I' + str(BENCH / 'third_party/install/openssl3/include'),
            '-ldl', '-o', str(cls.shim),
        ], check=True, capture_output=True, text=True)

    def run_bench(self, algorithm='ML-DSA-65', operation='keygen', mode='drbg', fault=None):
        env = dict(os.environ, IPP_BENCH_RNG=mode)
        if fault is not None:
            env.update(LD_PRELOAD=str(self.shim), IPP_TEST_FAULT=fault)
        return subprocess.run([
            str(BINARY), '-a', algorithm, '-o', operation, '-t', '2',
            '-s', '1', '--warmup-seconds', '0',
        ], env=env, capture_output=True, text=True, timeout=30)

    def test_operations(self):
        for mode in ('drbg', 'rdseed'):
            for algorithm, operations in (
                ('ML-DSA-65', ('keygen', 'sign', 'verify')),
                ('ML-KEM-768', ('keygen', 'encaps', 'decaps')),
            ):
                for operation in operations:
                    with self.subTest(mode=mode, algorithm=algorithm, operation=operation):
                        result = self.run_bench(algorithm, operation, mode)
                        self.assertEqual(result.returncode, 0, result.stderr)
                        self.assertIn(f'CSV: IPP Crypto [{mode.upper()}]', result.stdout)

    def test_rng_callback_selection(self):
        for mode in ('drbg', 'rdseed'):
            with self.subTest(mode=mode):
                result = self.run_bench(mode=mode, fault='check-callback')
                self.assertEqual(result.returncode, 0, result.stderr)

    def test_failures_never_publish_results(self):
        for fault, operation, diagnostic in (
            ('setup', 'keygen', 'ippsMLDSA_KeyGen'),
            ('timed', 'keygen', 'ippsMLDSA_KeyGen'),
            ('invalid', 'verify', 'signature validation'),
            ('rng', 'keygen', 'CTR-DRBG generate'),
            ('rng-init', 'keygen', 'instantiate entropy source'),
        ):
            with self.subTest(fault=fault):
                result = self.run_bench(operation=operation, fault=fault)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(diagnostic, result.stderr)
                self.assertNotIn('CSV:', result.stdout)
                self.assertNotIn('--- Results ---', result.stdout)

    def test_invalid_mode(self):
        result = self.run_bench(mode='invalid')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('IPP_BENCH_RNG', result.stderr)
        self.assertNotIn('CSV:', result.stdout)


if __name__ == '__main__':
    unittest.main()
