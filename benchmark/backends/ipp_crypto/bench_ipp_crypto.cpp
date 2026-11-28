#include "../../common/bench_common.h"

#include <ippcp.h>
#include <ippcpversion.h>

#define XSTR(x) #x
#define STR(x) XSTR(x)
#define IPPCRYPTO_VER_STRING \
    STR(CRYPTO_LIB_VERSION_MAJOR) "." STR(CRYPTO_LIB_VERSION_MINOR) "." STR(CRYPTO_LIB_VERSION_PATCH)

#include <openssl/core_names.h>
#include <openssl/err.h>
#include <openssl/evp.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <vector>

// Set once before starting workers; never mutated during a run.
static bool g_use_rdseed = false;
static thread_local int g_thread_id = -1;

[[noreturn]] static void fail(const char* operation, int status) {
    fprintf(stderr, "ERROR: IPP worker %d: %s failed (status=%d)\n",
            g_thread_id, operation, status);
    // Do not destroy global worker state while other threads are using it.
    // Terminate before run_benchmark can publish a successful CSV result.
    std::_Exit(EXIT_FAILURE);
}

static void check_ipp(IppStatus status, const char* operation) {
    if (status != ippStsNoErr) fail(operation, static_cast<int>(status));
}

static void check_rng(bool ok, const char* operation) {
    if (!ok) {
        ERR_print_errors_fp(stderr);
        fail(operation, -1);
    }
}

using RandContext = std::unique_ptr<EVP_RAND_CTX, decltype(&EVP_RAND_CTX_free)>;

struct ThreadRng {
    // Declaration order ensures the child is freed before its entropy source.
    RandContext seed{nullptr, EVP_RAND_CTX_free};
    RandContext drbg{nullptr, EVP_RAND_CTX_free};

    void init() {
        EVP_RAND* algorithm = EVP_RAND_fetch(nullptr, "SEED-SRC", nullptr);
        check_rng(algorithm != nullptr, "fetch SEED-SRC");
        seed.reset(EVP_RAND_CTX_new(algorithm, nullptr));
        EVP_RAND_free(algorithm);
        check_rng(seed != nullptr, "allocate entropy source");
        check_rng(EVP_RAND_instantiate(seed.get(), 256, 0, nullptr, 0, nullptr) == 1,
                  "instantiate entropy source");

        algorithm = EVP_RAND_fetch(nullptr, "CTR-DRBG", nullptr);
        check_rng(algorithm != nullptr, "fetch CTR-DRBG");
        drbg.reset(EVP_RAND_CTX_new(algorithm, seed.get()));
        EVP_RAND_free(algorithm);
        check_rng(drbg != nullptr, "allocate CTR-DRBG");
        char cipher[] = "AES-256-CTR";
        int use_df = 1;
        OSSL_PARAM params[] = {
            OSSL_PARAM_construct_utf8_string(OSSL_DRBG_PARAM_CIPHER, cipher, 0),
            OSSL_PARAM_construct_int(OSSL_DRBG_PARAM_USE_DF, &use_df),
            OSSL_PARAM_construct_end()
        };
        // Seed before warmup/timing. Retain OpenSSL's automatic reseed limits.
        check_rng(EVP_RAND_instantiate(drbg.get(), 256, 0, nullptr, 0, params) == 1,
                  "instantiate AES-256 CTR-DRBG");
    }
};

static IppStatus IPP_CALL drbg_bits(Ipp32u* output, int bits, void* param) {
    if (!output || !param) return ippStsNullPtrErr;
    if (bits < 1) return ippStsLengthErr;
    auto* rng = static_cast<ThreadRng*>(param);
    // IppBitSupplier returns whole 32-bit words, with unused high bits zero.
    const size_t words = (static_cast<size_t>(bits) + 31) / 32;
    const size_t bytes = words * sizeof(*output);
    auto* data = reinterpret_cast<unsigned char*>(output);
    check_rng(EVP_RAND_generate(rng->drbg.get(), data, bytes, 256, 0, nullptr, 0) == 1,
              "CTR-DRBG generate");
    if (bits % 32) output[words - 1] &= (Ipp32u{1} << (bits % 32)) - 1;
    return ippStsNoErr;
}

static IppsMLKEMParamSet kem_paramset(bench::Algorithm algo) {
    switch (algo) {
        case bench::Algorithm::ML_KEM_512:  return IPPCP_ML_KEM_512;
        case bench::Algorithm::ML_KEM_768:  return IPPCP_ML_KEM_768;
        case bench::Algorithm::ML_KEM_1024: return IPPCP_ML_KEM_1024;
        default: return static_cast<IppsMLKEMParamSet>(0);
    }
}

static IppsMLDSAParamSet dsa_paramset(bench::Algorithm algo) {
    switch (algo) {
        case bench::Algorithm::ML_DSA_44: return ML_DSA_44;
        case bench::Algorithm::ML_DSA_65: return ML_DSA_65;
        case bench::Algorithm::ML_DSA_87: return ML_DSA_87;
        default: return static_cast<IppsMLDSAParamSet>(0);
    }
}

static bool is_supported(bench::Algorithm algo) {
    switch (algo) {
        case bench::Algorithm::ML_KEM_512:
        case bench::Algorithm::ML_KEM_768:
        case bench::Algorithm::ML_KEM_1024:
        case bench::Algorithm::ML_DSA_44:
        case bench::Algorithm::ML_DSA_65:
        case bench::Algorithm::ML_DSA_87:
            return true;
        default:
            return false;
    }
}

struct KemState {
    std::vector<Ipp8u> state_buf;
    IppsMLKEMState* ctx = nullptr;
    std::vector<Ipp8u> enc_key;
    std::vector<Ipp8u> dec_key;
    std::vector<Ipp8u> ciphertext;
    std::vector<Ipp8u> shared_secret;
    std::vector<Ipp8u> scratch_keygen;
    std::vector<Ipp8u> scratch_encaps;
    std::vector<Ipp8u> scratch_decaps;
};

struct DsaState {
    std::vector<Ipp8u> state_buf;
    IppsMLDSAState* ctx = nullptr;
    std::vector<Ipp8u> public_key;
    std::vector<Ipp8u> private_key;
    std::vector<Ipp8u> signature;
    std::vector<Ipp8u> message;
    std::vector<Ipp8u> scratch_keygen;
    std::vector<Ipp8u> scratch_sign;
    std::vector<Ipp8u> scratch_verify;
};

struct ThreadState {
    bench::Algorithm algorithm;
    bench::Operation operation;
    ThreadRng rng;
    KemState kem;
    DsaState dsa;
};

static std::vector<ThreadState> g_states;

static bool setup_kem(KemState& ks, bench::Algorithm algo, bench::Operation op,
                      IppBitSupplier rnd, void* rnd_param) {
    auto ps = kem_paramset(algo);

    int state_size = 0;
    check_ipp(ippsMLKEM_GetSize(&state_size, ps), "ippsMLKEM_GetSize");
    ks.state_buf.resize(state_size);
    ks.ctx = reinterpret_cast<IppsMLKEMState*>(ks.state_buf.data());
    check_ipp(ippsMLKEM_Init(ks.ctx, ps), "ippsMLKEM_Init");

    IppsMLKEMInfo info;
    check_ipp(ippsMLKEM_GetInfo(&info, ps), "ippsMLKEM_GetInfo");
    ks.enc_key.resize(info.encapsKeySize);
    ks.dec_key.resize(info.decapsKeySize);
    ks.ciphertext.resize(info.cipherTextSize);
    ks.shared_secret.resize(info.sharedSecretSize);

    int buf_sz = 0;
    check_ipp(ippsMLKEM_KeyGenBufferGetSize(&buf_sz, ks.ctx), "ippsMLKEM_KeyGenBufferGetSize");
    ks.scratch_keygen.resize(buf_sz);

    check_ipp(ippsMLKEM_KeyGen(ks.enc_key.data(), ks.dec_key.data(), ks.ctx,
                         ks.scratch_keygen.data(), rnd, rnd_param), "ippsMLKEM_KeyGen");

    check_ipp(ippsMLKEM_EncapsBufferGetSize(&buf_sz, ks.ctx), "ippsMLKEM_EncapsBufferGetSize");
    ks.scratch_encaps.resize(buf_sz);

    if (op == bench::Operation::ENCAPS || op == bench::Operation::DECAPS) {
        check_ipp(ippsMLKEM_Encaps(ks.enc_key.data(), ks.ciphertext.data(),
                             ks.shared_secret.data(), ks.ctx,
                             ks.scratch_encaps.data(), rnd, rnd_param), "ippsMLKEM_Encaps");
    }

    check_ipp(ippsMLKEM_DecapsBufferGetSize(&buf_sz, ks.ctx), "ippsMLKEM_DecapsBufferGetSize");
    ks.scratch_decaps.resize(buf_sz);
    return true;
}

static bool setup_dsa(DsaState& ds, bench::Algorithm algo, bench::Operation op,
                      IppBitSupplier rnd, void* rnd_param) {
    auto ps = dsa_paramset(algo);
    static const Ipp8u msg[] = "PQC benchmark test message for ML-DSA signing";
    int msg_len = sizeof(msg) - 1;

    int state_size = 0;
    check_ipp(ippsMLDSA_GetSize(&state_size), "ippsMLDSA_GetSize");
    ds.state_buf.resize(state_size);
    ds.ctx = reinterpret_cast<IppsMLDSAState*>(ds.state_buf.data());
    check_ipp(ippsMLDSA_Init(ds.ctx, msg_len, ps), "ippsMLDSA_Init");

    IppsMLDSAInfo info;
    check_ipp(ippsMLDSA_GetInfo(&info, ps), "ippsMLDSA_GetInfo");
    ds.public_key.resize(info.publicKeySize);
    ds.private_key.resize(info.privateKeySize);
    ds.signature.resize(info.signatureSize);
    ds.message.assign(msg, msg + msg_len);

    int buf_sz = 0;
    check_ipp(ippsMLDSA_KeyGenBufferGetSize(&buf_sz, ds.ctx), "ippsMLDSA_KeyGenBufferGetSize");
    ds.scratch_keygen.resize(buf_sz);
    check_ipp(ippsMLDSA_SignBufferGetSize(&buf_sz, ds.ctx), "ippsMLDSA_SignBufferGetSize");
    ds.scratch_sign.resize(buf_sz);
    check_ipp(ippsMLDSA_VerifyBufferGetSize(&buf_sz, ds.ctx), "ippsMLDSA_VerifyBufferGetSize");
    ds.scratch_verify.resize(buf_sz);

    check_ipp(ippsMLDSA_KeyGen(ds.public_key.data(), ds.private_key.data(), ds.ctx,
                         ds.scratch_keygen.data(), rnd, rnd_param), "ippsMLDSA_KeyGen");

    if (op == bench::Operation::SIGN || op == bench::Operation::VERIFY) {
        check_ipp(ippsMLDSA_Sign(ds.message.data(), static_cast<Ipp32s>(ds.message.size()),
                           nullptr, 0,
                           ds.private_key.data(), ds.signature.data(), ds.ctx,
                           ds.scratch_sign.data(), rnd, rnd_param), "ippsMLDSA_Sign");
    }
    return true;
}

static bool setup_thread(int tid) {
    g_thread_id = tid;
    auto& st = g_states[tid];
    if (!g_use_rdseed) st.rng.init();
    IppBitSupplier rnd = g_use_rdseed ? nullptr : drbg_bits;
    void* rnd_param = g_use_rdseed ? nullptr : &st.rng;
    if (bench::is_kem_algorithm(st.algorithm))
        return setup_kem(st.kem, st.algorithm, st.operation, rnd, rnd_param);
    else
        return setup_dsa(st.dsa, st.algorithm, st.operation, rnd, rnd_param);
}

static void bench_thread(int tid) {
    auto& st = g_states[tid];
    IppBitSupplier rnd = g_use_rdseed ? nullptr : drbg_bits;
    void* rnd_param = g_use_rdseed ? nullptr : &st.rng;

    if (bench::is_kem_algorithm(st.algorithm)) {
        auto& ks = st.kem;
        switch (st.operation) {
            case bench::Operation::KEYGEN:
                check_ipp(ippsMLKEM_KeyGen(ks.enc_key.data(), ks.dec_key.data(), ks.ctx,
                                 ks.scratch_keygen.data(), rnd, rnd_param), "ippsMLKEM_KeyGen");
                break;
            case bench::Operation::ENCAPS:
                check_ipp(ippsMLKEM_Encaps(ks.enc_key.data(), ks.ciphertext.data(),
                                 ks.shared_secret.data(), ks.ctx,
                                 ks.scratch_encaps.data(), rnd, rnd_param), "ippsMLKEM_Encaps");
                break;
            case bench::Operation::DECAPS:
                check_ipp(ippsMLKEM_Decaps(ks.dec_key.data(), ks.ciphertext.data(),
                                 ks.shared_secret.data(), ks.ctx,
                                 ks.scratch_decaps.data()), "ippsMLKEM_Decaps");
                break;
            default: break;
        }
    } else {
        auto& ds = st.dsa;
        switch (st.operation) {
            case bench::Operation::KEYGEN:
                check_ipp(ippsMLDSA_KeyGen(ds.public_key.data(), ds.private_key.data(), ds.ctx,
                                 ds.scratch_keygen.data(), rnd, rnd_param), "ippsMLDSA_KeyGen");
                break;
            case bench::Operation::SIGN:
                check_ipp(ippsMLDSA_Sign(ds.message.data(), static_cast<Ipp32s>(ds.message.size()),
                               nullptr, 0,
                               ds.private_key.data(), ds.signature.data(), ds.ctx,
                               ds.scratch_sign.data(), rnd, rnd_param), "ippsMLDSA_Sign");
                break;
            case bench::Operation::VERIFY: {
                int valid = 0;
                check_ipp(ippsMLDSA_Verify(ds.message.data(), static_cast<Ipp32s>(ds.message.size()),
                                 nullptr, 0,
                                 ds.public_key.data(), ds.signature.data(), &valid,
                                 ds.ctx, ds.scratch_verify.data()), "ippsMLDSA_Verify");
                if (valid != 1) fail("ML-DSA signature validation", valid);
                break;
            }
            default: break;
        }
    }
}

static void teardown_thread(int tid) {
    // Release on the owning worker, before OpenSSL's process cleanup runs.
    g_states[tid].rng.drbg.reset();
    g_states[tid].rng.seed.reset();
}

int main(int argc, char* argv[]) {
    bench::Config cfg = bench::parse_args(argc, argv);

    const char* rng_mode = std::getenv("IPP_BENCH_RNG");
    if (rng_mode && std::strcmp(rng_mode, "drbg") != 0 &&
        std::strcmp(rng_mode, "rdseed") != 0) {
        fprintf(stderr, "ERROR: IPP_BENCH_RNG must be drbg or rdseed\n");
        return 2;
    }
    g_use_rdseed = rng_mode && std::strcmp(rng_mode, "rdseed") == 0;

    bench::LibraryInfo info;
    info.name = g_use_rdseed ? "IPP Crypto [RDSEED]" : "IPP Crypto [DRBG]";
    info.version = IPPCRYPTO_VER_STRING;
    info.build_info = "Intel Cryptography Primitives Library (shared)";

    if (!is_supported(cfg.algorithm)) {
        fprintf(stderr, "ERROR: Algorithm %s not supported by IPP Crypto backend\n",
                bench::algorithm_name(cfg.algorithm));
        return 2;
    }

    info.build_info += g_use_rdseed
        ? "; RNG=RDSEED (IPP default)"
        : "; RNG=per-thread OpenSSL AES-256 CTR-DRBG";
    bench::print_banner(info, cfg);

    g_states.resize(cfg.threads);
    for (auto& st : g_states) {
        st.algorithm = cfg.algorithm;
        st.operation = cfg.operation;
    }

    auto results = bench::run_benchmark(cfg, setup_thread, bench_thread, teardown_thread);
    bench::print_results(results, cfg, info);

    return 0;
}
