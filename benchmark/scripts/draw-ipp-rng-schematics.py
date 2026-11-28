#!/usr/bin/env python3
"""Draw implementation schematics for REPORT.md; requires Matplotlib."""
import os
from pathlib import Path

os.environ.setdefault('MPLCONFIGDIR', '/tmp/ipp-rng-schematic-matplotlib')
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch

OUTPUT = Path(__file__).resolve().parents[1] / 'docs/images'
INK = '#203247'
ORANGE = '#AD5B2B'
BLUE = '#245E8B'
GREY = '#748396'
plt.rcParams.update({'font.family': 'DejaVu Sans', 'font.size': 11, 'text.color': INK})


def canvas(title, subtitle, height=9.8):
    fig, ax = plt.subplots(figsize=(15, height), dpi=160)
    fig.subplots_adjust(left=0.015, right=0.985, top=0.99, bottom=0.015)
    ax.set(xlim=(0, 16), ylim=(0, height))
    ax.axis('off')
    ax.text(0.35, height - 0.45, title, fontsize=21, fontweight='bold', va='center')
    ax.text(0.35, height - 0.98, subtitle, fontsize=11, va='center', color=GREY)
    return fig, ax


def box(ax, x, y, w, h, text, color=GREY, fill='#F3F5F7', size=11):
    ax.add_patch(FancyBboxPatch((x, y), w, h,
                              boxstyle='round,pad=0.025,rounding_size=0.08',
                              facecolor=fill, edgecolor=color, linewidth=1.5))
    ax.text(x + w / 2, y + h / 2, text, ha='center', va='center',
            fontsize=size, linespacing=1.5)


def arrow(ax, start, end, color=GREY, dashed=False):
    ax.add_patch(FancyArrowPatch(start, end, arrowstyle='-|>', mutation_scale=15,
                                linewidth=1.7, color=color,
                                linestyle='--' if dashed else '-'))


def save(fig, name):
    OUTPUT.mkdir(parents=True, exist_ok=True)
    fig.savefig(OUTPUT / name, dpi=160, facecolor='white',
                metadata={'Description': 'IPP v2.4.0 RNG implementation schematic, not a performance chart'})
    plt.close(fig)


def ownership():
    fig, ax = canvas('IPP randomness across worker threads',
                     'Same IPP operations and per-worker cryptographic state; different ownership of random-number generation.')
    ax.plot([8, 8], [1.05, 8.15], color='#D7DEE6', linewidth=1)
    ax.text(0.55, 8.0, 'Default RDSEED path', color=ORANGE, fontsize=16, fontweight='bold')
    ax.text(8.55, 8.0, 'Per-thread DRBG path', color=BLUE, fontsize=16, fontweight='bold')
    ax.text(0.55, 7.55, 'RNG callback is null', fontsize=11)
    ax.text(8.55, 7.55, 'RNG callback receives the worker\'s DRBG context', fontsize=11)

    left_x = [0.55, 3.0, 5.45]
    right_x = [8.55, 11.0, 13.45]
    for i, x in enumerate(left_x):
        box(ax, x, 5.9, 1.9, 1.05, f'Worker {i}\nIPP operation\nOwn state + scratch', ORANGE, '#FCF4EE', 10)
        arrow(ax, (x + 0.95, 5.85), (2.1 + i * 1.8, 4.8), ORANGE)
    box(ax, 1.05, 3.35, 5.9, 1.4,
        'Shared hardware entropy resource\nippsTRNGenRDSEED() → RDSEED\nFresh entropy requested on every operation',
        ORANGE, '#FCF4EE', 11)
    box(ax, 1.05, 1.65, 5.9, 1.0,
        'Concurrent requests share finite entropy supply.\nUnavailable samples cause retries; throughput can plateau.',
        ORANGE, '#FFFFFF', 10.5)

    for i, x in enumerate(right_x):
        box(ax, x, 5.9, 1.9, 1.05, f'Worker {i}\nIPP operation\nOwn state + scratch', BLUE, '#EFF5FA', 10)
        box(ax, x, 3.65, 1.9, 1.35, 'AES-256\nCTR-DRBG\nPrivate state', BLUE, '#EFF5FA', 10.5)
        arrow(ax, (x + 0.95, 5.85), (x + 0.95, 5.05), BLUE)
        box(ax, x, 1.65, 1.9, 0.95, f'SEED-SRC\nWorker {i} context', GREY, '#F3F5F7', 10)
        arrow(ax, (x + 0.95, 2.65), (x + 0.95, 3.6), GREY, dashed=True)
    ax.text(12.0, 3.12, 'Initial seed before timing; automatic reseeding remains enabled.',
            ha='center', va='center', fontsize=9.2,
            bbox={'facecolor': 'white', 'edgecolor': 'none', 'pad': 3})
    ax.text(8.55, 1.13, 'Seed contexts may use shared system entropy; they are not called on every operation.',
            fontsize=9, va='center')
    ax.text(0.55, 0.6, 'Solid arrows: per-operation randomness requests.   Dashed arrows: seed / reseed input.',
            fontsize=10)
    ax.text(0.55, 0.2, 'Three workers illustrated. Applies to entropy-consuming keygen, signing and encapsulation calls.',
            fontsize=9, color=GREY)
    save(fig, 'ipp-rng-worker-ownership.png')


def call_path():
    fig, ax = canvas('How the RNG callback changes the IPP call path',
                     'ML-DSA KeyGen / Sign illustrated. ML-KEM key generation requests two 32-byte blocks; encapsulation requests one.',
                     height=10.4)
    box(ax, 4.2, 7.7, 7.6, 1.0,
        'ippsMLDSA_KeyGen() or ippsMLDSA_Sign()\nRequests 32 random bytes for this operation', INK, '#F3F5F7', 12)
    box(ax, 0.65, 5.85, 6.3, 1.0,
        'rndFunc = nullptr\npRndParam = nullptr', ORANGE, '#FCF4EE', 12)
    box(ax, 9.05, 5.85, 6.3, 1.0,
        'rndFunc = drbg_bits\npRndParam = &worker.rng', BLUE, '#EFF5FA', 12)
    arrow(ax, (6.15, 7.65), (3.8, 6.9), ORANGE)
    arrow(ax, (9.85, 7.65), (12.2, 6.9), BLUE)
    ax.text(3.2, 7.2, 'IPP default', color=ORANGE, ha='center', fontsize=11)
    ax.text(12.85, 7.2, 'Benchmark callback', color=BLUE, ha='center', fontsize=11)

    box(ax, 0.65, 3.25, 6.3, 1.85,
        'ippsTRNGenRDSEED()\n4 successful 64-bit RDSEED samples\nUp to 320 attempts per sample\nEntropy unavailable → retry; exhaustion → error',
        ORANGE, '#FCF4EE', 11)
    box(ax, 9.05, 3.25, 6.3, 1.85,
        'drbg_bits() → EVP_RAND_generate()\nGenerate bytes using this worker\'s AES-256 CTR-DRBG\nFresh entropy is needed for instantiation / reseeding\nOpenSSL reseeding remains enabled',
        BLUE, '#EFF5FA', 10.6)
    arrow(ax, (3.8, 5.8), (3.8, 5.15), ORANGE)
    arrow(ax, (12.2, 5.8), (12.2, 5.15), BLUE)
    arrow(ax, (3.8, 3.2), (6.1, 2.05), ORANGE)
    arrow(ax, (12.2, 3.2), (9.9, 2.05), BLUE)
    ax.text(3.65, 2.55, '32 random bytes', ha='center', color=ORANGE, fontsize=10)
    ax.text(12.4, 2.55, '32 random bytes', ha='center', color=BLUE, fontsize=10)
    box(ax, 4.2, 1.0, 7.6, 1.0,
        'IPP internal key-generation / signing algorithm\nThe random-byte supplier changes; the IPP algorithm stays the same.',
        INK, '#F3F5F7', 11)
    ax.text(0.65, 0.5,
            '64-bit x86 implementation shown. The updated benchmark checks IPP / DRBG errors before counting a completed operation.',
            fontsize=10)
    ax.text(0.65, 0.13,
            'Verification and decapsulation do not request fresh randomness in their timed operation.', fontsize=10, color=GREY)
    save(fig, 'ipp-rng-callback-path.png')


if __name__ == '__main__':
    ownership()
    call_path()
    print(f'Wrote two implementation schematics to {OUTPUT}')
