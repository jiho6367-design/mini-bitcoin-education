"""Independent optional CUDA SHA-256 Hashcash backend.

No CuPy/NumPy import happens until an instance is created. The coordinator
falls back to CPU on initialization, compilation, self-test, or scan failure.
CUDA execution, boundary tests, and fixed-work performance were verified on
an RTX 5070 Laptop GPU with CuPy 14.2 and its CUDA 12.9 runtime wheels. See
docs/hashcash-report.md for the environment and measured scope.

The kernel specializes the fixed message, decimal nonce length, and target.
Each thread hashes a contiguous range. Decimal division happens once at the
start of that range; subsequent trials increment ASCII bytes inside packed
input words. SHA-256 uses sixteen named schedule registers and sixty-four
generated rounds. SHA-256 constants are the standardized FIPS 180-4 values.
"""

from __future__ import annotations

import hashlib
import time
from dataclasses import dataclass
from typing import Any

UINT64_MAX = (1 << 64) - 1
MAX_MESSAGE_BYTES = 43  # 63 bytes with the longest uint64 suffix, before padding

_INITIAL = (
    0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A,
    0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19,
)
_ROUND = (
    0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5,
    0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5,
    0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3,
    0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174,
    0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC,
    0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA,
    0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7,
    0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967,
    0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13,
    0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85,
    0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3,
    0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070,
    0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5,
    0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3,
    0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208,
    0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2,
)


class GpuUnavailable(RuntimeError):
    """A CUDA path could not be initialized or used reliably."""


class GpuVerificationError(GpuUnavailable):
    """CUDA returned a digest that failed an independent hashlib check."""


def _compile_options(cp: Any) -> tuple[str, ...]:
    """Bound parallel compilation on NVRTC 12.9+, keeping full optimization.

    Older CUDA installations retain their original options. Ofast-compile is
    deliberately excluded because it slowed measured SHA-256 throughput.
    """
    try:
        version = cp.cuda.nvrtc.getVersion()
    except AttributeError:
        return ()
    return ("--split-compile=4",) if version >= (12, 9) else ()


@dataclass(frozen=True)
class BatchResult:
    start: int
    count: int
    nonce: int | None
    digest: str | None
    seconds: float
    kernel_seconds: float

    @property
    def hashes_per_second(self) -> float:
        return self.count / self.seconds if self.seconds > 0 else 0.0


class _BundledKernel:
    """Retain a compiled module, its launch wrapper and its driver Function."""

    def __init__(self, module: Any, raw: Any, name: str):
        self.module = module
        self.raw = raw
        # RawModule.get_function returns RawKernel; the native scheduler needs
        # the Function object owning its actual CUfunction handle.
        self.kernel = raw.kernel
        self.name = name

    def compile(self, log_stream=None):
        # The containing module was compiled before this wrapper is published.
        # Recompiling RawKernel would invalidate the retained Function owner.
        return None

    def __call__(self, *args, **kwargs):
        return self.raw(*args, **kwargs)


def _word_layout(message: bytes, nonce_digits: int) -> tuple[list[int], list[tuple[int, int]]]:
    """Return padded constants and the (word, bit shift) of each nonce byte."""
    if not 1 <= nonce_digits <= 20:
        raise ValueError("decimal nonce length must be 1..20")
    total_bytes = len(message) + nonce_digits
    if total_bytes > 63:
        raise ValueError("the decimal suffix and message must fit in 63 bytes")
    block = bytearray(64 if total_bytes <= 55 else 128)
    block[:len(message)] = message
    block[total_bytes] = 0x80
    block[-8:] = (total_bytes * 8).to_bytes(8, "big")
    words = [int.from_bytes(block[i:i + 4], "big") for i in range(0, len(block), 4)]
    slots = [((len(message) + i) // 4, 8 * (3 - ((len(message) + i) % 4)))
             for i in range(nonce_digits)]
    return words, slots


def _u32_literal(value: int) -> str:
    return f"0x{value:08x}u"


def _increment_code(slots: list[tuple[int, int]], indent: str = "        ") -> list[str]:
    """Increment the packed ASCII decimal suffix without any division."""
    # This increment also runs after the last trial. The caller never launches
    # a range across a power of ten, so an overflowed suffix is never hashed.
    lines: list[str] = []
    for depth, (word, shift) in enumerate(reversed(slots)):
        padding = indent + "    " * depth
        mask = _u32_literal(0xFF << shift)
        nine = _u32_literal(ord("9") << shift)
        step = _u32_literal(1 << shift)
        reset = _u32_literal(9 << shift)
        lines.append(f"{padding}if ((seed{word} & {mask}) != {nine}) {{")
        lines.append(f"{padding}    seed{word} += {step};")
        lines.append(f"{padding}}} else {{")
        lines.append(f"{padding}    seed{word} -= {reset};")
    for depth in range(len(slots) - 1, -1, -1):
        lines.append(indent + "    " * depth + "}")
    return lines


def _sha_round_lines(state: list[str], constant: int, word: str) -> tuple[list[str], list[str]]:
    """Generate one SHA round, rotating names instead of moving registers."""
    a, b, c, d, e, f, g, h = state
    lines = [
        "        {",
        f"            const unsigned int t = {h} + B1({e}) + CH({e},{f},{g})"
        f" + {_u32_literal(constant)} + {word};",
        f"            {d} += t;",
        f"            {h} = t + B0({a}) + MAJ({a},{b},{c});",
        "        }",
    ]
    return lines, [h, a, b, c, d, e, f, g]


def _prefix_round_lines(stop: int, constants: list[int], mutable: set[int]) -> list[str]:
    """Generate rounds before the final nonce word, using packed input seeds."""
    state = [f"prefix_{name}" for name in "abcdefgh"]
    lines: list[str] = []
    for round_number in range(stop):
        word = f"seed{round_number}" if round_number in mutable else _u32_literal(constants[round_number])
        generated, state = _sha_round_lines(state, _ROUND[round_number], word)
        lines.extend(generated)
    return lines


def _build_cuda(message: bytes, difficulty: int, nonce_digits: int,
                per_thread: int, *, dump: bool = False) -> str:
    if not 1 <= difficulty <= 64:
        raise ValueError("difficulty must be 1..64 leading hexadecimal zero digits")
    if not 1 <= per_thread <= 65536:
        raise ValueError("per_thread must be 1..65536")
    constants, slots = _word_layout(message, nonce_digits)
    mutable = {word for word, _ in slots}
    # Consecutive decimal nonces usually alter only their final packed word.
    # Cache the SHA state before that word; its carry is the only event that
    # can change an earlier seed. With one nonce word there is no useful
    # nonconstant prefix, so retain the simpler complete-round kernel.
    final_nonce_word = max(mutable)
    cache_prefix = final_nonce_word > min(mutable)
    first_round = final_nonce_word if cache_prefix else 0
    prefix_rounds = _prefix_round_lines(first_round, constants, mutable) if cache_prefix else []
    name = "hashcash_dump" if dump else "hashcash_candidates"
    args = ("unsigned long long first_nonce, unsigned long long count, "
            "unsigned int* digests" if dump else
            "unsigned long long first_nonce, unsigned long long count, "
            "unsigned int* found, unsigned long long* found_nonce, unsigned int* found_digest")
    lines = [
        "// Independently generated SHA-256 kernel.",
        "#define RR(x,n) (((x) >> (n)) | ((x) << (32u - (n))))",
        "#define B0(x) (RR((x),2u) ^ RR((x),13u) ^ RR((x),22u))",
        "#define B1(x) (RR((x),6u) ^ RR((x),11u) ^ RR((x),25u))",
        "#define S0(x) (RR((x),7u) ^ RR((x),18u) ^ ((x) >> 3u))",
        "#define S1(x) (RR((x),17u) ^ RR((x),19u) ^ ((x) >> 10u))",
        "#define CH(x,y,z) (((x) & (y)) ^ (~(x) & (z)))",
        "#define MAJ(x,y,z) (((x) & (y)) ^ ((x) & (z)) ^ ((y) & (z)))",
        f'extern "C" __global__ void {name}({args}) {{',
        "    const unsigned long long thread_number =",
        "        (unsigned long long)blockIdx.x * blockDim.x + threadIdx.x;",
        f"    const unsigned long long offset = thread_number * {per_thread}ull;",
        "    if (offset >= count) return;",
        "    const unsigned long long thread_first = first_nonce + offset;",
        f"    const unsigned int trials = (unsigned int)((count - offset) < {per_thread}ull",
        f"        ? (count - offset) : {per_thread}ull);",
        "    unsigned long long decimal = thread_first;",
    ]
    for word in sorted(mutable):
        lines.append(f"    unsigned int seed{word} = {_u32_literal(constants[word])};")
    for word, shift in reversed(slots):
        lines.append(f"    seed{word} |= (unsigned int)((decimal % 10ull) + 48ull) << {shift}u;")
        lines.append("    decimal /= 10ull;")
    if cache_prefix:
        for register, initial in zip("abcdefgh", _INITIAL):
            lines.append(f"    unsigned int prefix_{register} = {_u32_literal(initial)};")
        lines.extend(prefix_rounds)
    lines += ["    #pragma unroll 1", "    for (unsigned int trial = 0; trial < trials; ++trial) {"]
    for word in range(16):
        initial = f"seed{word}" if word in mutable else _u32_literal(constants[word])
        lines.append(f"        unsigned int w{word} = {initial};")
    state = list("abcdefgh")
    for register, initial in zip(state, _INITIAL):
        value = f"prefix_{register}" if cache_prefix else _u32_literal(initial)
        lines.append(f"        unsigned int {register} = {value};")
    # The cached variables retain physical register names after first_round
    # rotations. Continue rotating those names from that exact round onward.
    for _ in range(first_round):
        state = [state[-1], *state[:-1]]
    for round_number in range(first_round, len(_ROUND)):
        slot = round_number % 16
        if round_number >= 16:
            lines.append(f"        w{slot} += S1(w{(round_number - 2) % 16})"
                         f" + w{(round_number - 7) % 16} + S0(w{(round_number - 15) % 16});")
        generated, state = _sha_round_lines(state, _ROUND[round_number], f"w{slot}")
        lines.extend(generated)
    hashes = [f"({register} + {_u32_literal(initial)})"
              for register, initial in zip(state, _INITIAL)]
    if len(constants) == 32:
        # For 56..63 input bytes only the bit-length field spills. The second
        # block is constant for the entire digit group. Preserve the chaining
        # state for feed-forward, independently of the first-block prefix.
        for register, value in zip(state, hashes):
            lines.append(f"        const unsigned int mid_{register} = {value};")
            lines.append(f"        {register} = mid_{register};")
        for i, word in enumerate(constants[16:]):
            lines.append(f"        w{i} = {_u32_literal(word)};")
        for i, constant in enumerate(_ROUND):
            slot = i % 16
            if i >= 16:
                lines.append(f"        w{slot} += S1(w{(i - 2) % 16})"
                             f" + w{(i - 7) % 16} + S0(w{(i - 15) % 16});")
            generated, state = _sha_round_lines(state, constant, f"w{slot}")
            lines.extend(generated)
        hashes = [f"({register} + mid_{register})" for register in state]
    if dump:
        for i, digest_word in enumerate(hashes):
            lines.append(f"        digests[(offset + trial) * 8ull + {i}ull] = {digest_word};")
    else:
        whole_words, leftover = divmod(difficulty, 8)
        conditions = [f"{hashes[i]} == 0u" for i in range(whole_words)]
        if leftover:
            mask = ((1 << (leftover * 4)) - 1) << (32 - leftover * 4)
            conditions.append(f"({hashes[whole_words]} & {_u32_literal(mask)}) == 0u")
        lines.append("        if (" + " && ".join(conditions) + ") {")
        lines.append("            if (atomicCAS(found, 0u, 1u) == 0u) {")
        lines.append("                *found_nonce = thread_first + trial;")
        for i, digest_word in enumerate(hashes):
            lines.append(f"                found_digest[{i}] = {digest_word};")
        lines += ["            }", "        }"]
    if cache_prefix:
        lines.append(f"        const unsigned int prefix_before = seed{final_nonce_word};")
    lines.extend(_increment_code(slots))
    if cache_prefix:
        # A smaller final word means its ASCII decimal group rolled over.
        # Refresh before the next trial, including carries into many words.
        # The unused increment after the final trial remains harmless.
        lines.append(f"        if (seed{final_nonce_word} < prefix_before) {{")
        for register, initial in zip("abcdefgh", _INITIAL):
            lines.append(f"        prefix_{register} = {_u32_literal(initial)};")
        lines.extend(prefix_rounds)
        lines.append("        }")
    lines += ["    }", "}"]
    return "\n".join(lines) + "\n"



def batch_count(start: int, requested: int) -> int:
    """Keep one launch inside one decimal length and the unsigned 64-bit range."""
    if not isinstance(start, int) or isinstance(start, bool) or not 0 <= start <= UINT64_MAX:
        raise ValueError("start must be an integer in the unsigned 64-bit nonce range")
    if not isinstance(requested, int) or isinstance(requested, bool) or not 1 <= requested <= (1 << 32) - 1:
        raise ValueError("requested count must be an integer in 1..2^32-1")
    boundary = 10 ** len(str(start))
    return min(requested, boundary - start, UINT64_MAX - start + 1)


class CudaBackend:
    """CUDA backend with mandatory shader self-test and hashlib result checks.

    Failures raise GpuUnavailable. The application's coordinator should resume
    the last unconfirmed batch on CPU. Cancellation is checked between launches;
    this class does not skip part of a submitted batch.
    """

    def __init__(self, message: str, difficulty: int, *, threads: int = 256,
                 per_thread: int = 16, device_id: int = 0):
        self._closed = False
        self.message = message.encode("utf-8")
        if len(self.message) > MAX_MESSAGE_BYTES:
            raise GpuUnavailable("CUDA 경로는 UTF-8 메시지 43바이트까지 지원합니다. CPU로 계산합니다.")
        if not 1 <= difficulty <= 64:
            raise ValueError("difficulty must be 1..64")
        if threads not in (64, 128, 256):
            raise ValueError("threads must be 64, 128, or 256")
        if not 1 <= per_thread <= 65536:
            raise ValueError("per_thread must be 1..65536")
        self.difficulty = difficulty
        self.threads = threads
        self.per_thread = per_thread
        self._kernels: dict[tuple[bytes, int, int, bool], Any] = {}
        self._bundle_modules: dict[int, Any] = {}
        self._bundle_members: dict[tuple[bytes, int, int, bool], _BundledKernel] = {}
        self.bundle_preparation_trace: list[dict[str, float | int]] = []
        # RawKernel.compile() clears CuPy's cached Function. Keep each compiled
        # search Function alive and never compile that RawKernel a second time:
        # native schedulers borrow its driver handle across sequential jobs.
        self._search_functions: dict[int, Any] = {}
        self._native_functions: tuple[Any, ...] | None = None
        self._verified = False
        self.search_preparation_seconds = 0.0
        self._search_prepared_digits = set()
        try:
            import cupy as cp
            import numpy as np
            if cp.cuda.runtime.getDeviceCount() <= device_id:
                raise GpuUnavailable("사용할 CUDA 장치를 찾지 못했습니다.")
            self.cp = cp
            self._device = cp.cuda.Device(device_id)
            with self._device:
                self._stream = cp.cuda.Stream(non_blocking=True)
                # Keep the existing CUDA argument types, but share one aligned
                # allocation so each completed batch needs one host readback.
                # Word 1 is padding; the uint64 nonce begins at byte offset 8.
                self._result = cp.zeros(12, dtype=cp.uint32)
                self._found = self._result[:1]
                self._nonce = self._result[2:4].view(cp.uint64)
                self._digest = self._result[4:12]
                self._pinned_result = cp.cuda.alloc_pinned_memory(self._result.nbytes)
                self._host_result = np.frombuffer(self._pinned_result, dtype=np.uint32, count=12)
                # A backend already owns mutable result buffers and processes
                # one launch at a time. Its event pair can be reused as well.
                self._begin_event, self._end_event = cp.cuda.Event(), cp.cuda.Event()
                props = cp.cuda.runtime.getDeviceProperties(device_id)
                label = props.get("name", "CUDA GPU")
                self.name = label.decode("utf-8", errors="replace") if isinstance(label, bytes) else str(label)
            self.self_test()
            # A later web job may lease this backend from a fresh Python
            # thread. Its current driver context need not be initialized yet;
            # retain the real context owning our buffers, events and modules.
            from cupy_backends.cuda.api import driver
            with self._device:
                self._cuda_context = driver.ctxGetCurrent()
            if not self._cuda_context:
                raise GpuUnavailable("CUDA 소유 컨텍스트를 확인할 수 없습니다.")
        except GpuUnavailable:
            raise
        except Exception as exc:
            raise GpuUnavailable(f"CUDA 초기화/자체 검증 실패: {exc}") from exc

    @property
    def self_test_passed(self) -> bool:
        return self._verified

    def _require_open(self) -> None:
        if self._closed:
            raise GpuUnavailable("CUDA 연산 장치가 이미 해제되었습니다.")

    def close(self) -> None:
        """Drain and release this idle backend after native borrowers close.

        Only references owned by this backend are released. CuPy's process
        caches and memory pools, and the device primary context, are untouched.
        The exclusive owner must stop all scans and destroy attached native
        schedulers before calling this method.
        """
        if self._closed:
            return
        self._closed = True
        self._verified = False
        try:
            with self._device:
                try:
                    # Device.__enter__ may skip setDevice on a fresh thread
                    # numerically assigned device 0. Explicit use activates its
                    # primary context before shutdown driver operations.
                    self._device.use()
                    self._stream.synchronize()
                finally:
                    self._native_functions = None
                    self._search_functions.clear()
                    self._kernels.clear()
                    self._bundle_members.clear()
                    self._bundle_modules.clear()
                    self._search_prepared_digits.clear()
                    self._found = self._nonce = self._digest = self._result = None
                    self._host_result = self._pinned_result = None
                    self._begin_event = self._end_event = self._stream = None
                    self._cuda_context = None
        except Exception as exc:
            raise GpuUnavailable(f"CUDA 자원 해제 실패: {exc}") from exc

    def _stage_keys(self, stage: int) -> list[tuple[bytes, int, int, bool]]:
        """Separate mandatory self-tests from native-only eager preparation."""
        first = [(self.message, self.difficulty, digits, True)
                 for digits in (1, 2, 3, 4, 5, 7, 10, 20)]
        first += [(payload, self.difficulty, 20, True) for payload in (
            b"x" * 33, b"x" * 34, ("가" * 11 + "ab").encode("utf-8"))]
        first += [(b"CUDA proof self-test", difficulty, 4, False)
                  for difficulty in (1, 64)]
        first += [(self.message, self.difficulty, digits, False)
                  for digits in (1, 20)]
        first = list(dict.fromkeys(first))
        if stage == 1:
            return first
        if stage != 2:
            raise ValueError("Compilation stage must be 1 or 2")
        # A message equal to a predicate self-test can already have its
        # four-digit entry point in stage one. Do not compile that key twice.
        return [(self.message, self.difficulty, digits, False)
                for digits in range(2, 20)
                if (self.message, self.difficulty, digits, False) not in first]

    def _ensure_bundle(self, stage: int) -> None:
        """Compile unchanged kernel bodies together, then publish all owners."""
        self._require_open()
        if stage in self._bundle_modules:
            return
        started = time.perf_counter()
        keys = self._stage_keys(stage)
        sources, names = [], []
        for index, (payload, threshold, digits, dump) in enumerate(keys):
            name = f"hashcash_stage_{stage}_{index:02d}"
            original = "hashcash_dump" if dump else "hashcash_candidates"
            source = _build_cuda(payload, threshold, digits, self.per_thread, dump=dump)
            signature = f"void {original}("
            if source.count(signature) != 1:
                raise RuntimeError("Unexpected generated CUDA entry point")
            source = source.replace(signature, f"void {name}(", 1)
            if index:
                # All functions use the generator's same SHA-256 macros.
                source = source[source.index('extern "C"'):]
            sources.append(source)
            names.append(name)
        code = "\n".join(sources)
        trace = {"stage": stage, "entry_count": len(keys),
                 "source_bytes": len(code.encode("utf-8")),
                 "source_generation_seconds": time.perf_counter() - started}
        module = self.cp.RawModule(code=code, options=_compile_options(self.cp))
        started = time.perf_counter()
        module.compile()
        trace["module_compile_seconds"] = time.perf_counter() - started
        started = time.perf_counter()
        members = {key: _BundledKernel(module, module.get_function(name), name)
                   for key, name in zip(keys, names)}
        trace["function_lookup_seconds"] = time.perf_counter() - started
        kernels = dict(self._kernels)
        for key, member in members.items():
            payload, threshold, digits, dump = key
            already_prepared = (not dump and payload == self.message
                                and threshold == self.difficulty
                                and digits in self._search_functions)
            # A GPU-only job may have lazily prepared this digit before the
            # first native job. Keep its existing RawKernel and Function
            # together; native users retain that exact same Function owner.
            if not already_prepared:
                kernels[key] = member
        modules = {**self._bundle_modules, stage: module}
        all_members = {**self._bundle_members, **members}
        # Compilation and every lookup must succeed before any stage state is
        # published. The server's exclusive lease prevents concurrent scans.
        self._bundle_modules, self._bundle_members, self._kernels = modules, all_members, kernels
        self.bundle_preparation_trace.append(trace)

    def _kernel(self, digits: int, *, dump: bool = False, message: bytes | None = None,
                difficulty: int | None = None) -> Any:
        self._require_open()
        payload = self.message if message is None else message
        threshold = self.difficulty if difficulty is None else difficulty
        key = (payload, threshold, digits, dump)
        self._ensure_bundle(1)
        if key not in self._kernels:
            # GPU-only searches prepare only the decimal lengths they reach.
            # Stage two is compiled solely by prepare_native_kernels().
            source = _build_cuda(payload, threshold, digits, self.per_thread, dump=dump)
            self._kernels[key] = self.cp.RawKernel(source, "hashcash_dump" if dump else "hashcash_candidates", options=_compile_options(self.cp))
        return self._kernels[key]

    def _prepare_search_kernel(self, digits: int) -> Any:
        """Compile a specialization once and retain its module owner."""
        raw = self._kernel(digits)
        if digits not in self._search_functions:
            raw.compile()
            self._search_functions[digits] = raw.kernel
            self._search_prepared_digits.add(digits)
        return raw

    def prepare_native_kernels(self) -> tuple[Any, ...]:
        """Return stable CUDA Function owners for all twenty nonce lengths.

        The server must hold an exclusive backend lease while preparing or
        executing it. Preparation is idempotent; releasing a job preserves the
        functions, stream, buffers and successful self-test for the next lease.
        Eager native preparation is timed by the native caller, separately from
        lazy GPU-only preparation recorded in search_preparation_seconds.
        """
        self._require_open()
        if not self._verified:
            raise GpuUnavailable("CUDA SHA-256 자체 검증을 통과하지 못했습니다.")
        if self._native_functions is None:
            with self._device:
                self._ensure_bundle(2)
                for digits in range(1, 21):
                    self._prepare_search_kernel(digits)
                self._native_functions = tuple(self._search_functions[digits]
                                               for digits in range(1, 21))
        return self._native_functions

    def reset_search_metrics(self) -> None:
        """Begin an idle backend lease without discarding prepared kernels."""
        self._require_open()
        self.search_preparation_seconds = 0.0

    def _dump_range(self, start: int, count: int, *, message: bytes | None = None) -> list[str]:
        self._require_open()
        cp = self.cp
        digests: list[str] = []
        current = start
        remaining = count
        while remaining:
            length = batch_count(current, remaining)
            with self._device, self._stream:
                output = cp.empty(length * 8, dtype=cp.uint32)
                kernel = self._kernel(len(str(current)), dump=True, message=message)
                blocks = (length + self.threads * self.per_thread - 1) // (self.threads * self.per_thread)
                kernel((blocks,), (self.threads,), (cp.uint64(current), cp.uint64(length), output))
                self._stream.synchronize()
                words = cp.asnumpy(output).reshape((length, 8))
                digests.extend("".join(f"{int(word):08x}" for word in row) for row in words)
            current += length
            remaining -= length
        return digests

    def _test_search_predicate(self, difficulty: int) -> None:
        """Execute the real search path against positive/negative CPU vectors."""
        cp = self.cp
        payload = b"CUDA proof self-test"
        start, count = 1000, 512
        references = {
            nonce: hashlib.sha256(payload + str(nonce).encode("ascii")).hexdigest()
            for nonce in range(start, start + count)
        }
        matches = {nonce: digest for nonce, digest in references.items()
                   if digest.startswith("0" * difficulty)}
        if (difficulty == 1 and not matches) or (difficulty == 64 and matches):
            raise GpuVerificationError("CUDA 탐색 자체 검증 기준값이 올바르지 않습니다.")
        with self._device, self._stream:
            found = cp.zeros(1, dtype=cp.uint32)
            found_nonce = cp.zeros(1, dtype=cp.uint64)
            found_digest = cp.zeros(8, dtype=cp.uint32)
            kernel = self._kernel(4, message=payload, difficulty=difficulty)
            blocks = (count + self.threads * self.per_thread - 1) // (self.threads * self.per_thread)
            kernel((blocks,), (self.threads,),
                   (cp.uint64(start), cp.uint64(count), found, found_nonce, found_digest))
            self._stream.synchronize()
            flag = int(cp.asnumpy(found)[0])
            if flag not in (0, 1) or bool(flag) != bool(matches):
                raise GpuVerificationError(f"CUDA 난이도 {difficulty} 탐색 판정 자체 검증 실패")
            if flag:
                nonce = int(cp.asnumpy(found_nonce)[0])
                digest = "".join(f"{int(word):08x}" for word in cp.asnumpy(found_digest))
                if nonce not in matches or digest != matches[nonce]:
                    raise GpuVerificationError("CUDA 발견 nonce/해시 전달 자체 검증 실패")

    def self_test(self) -> None:
        self._require_open()
        self._verified = False
        # These spans exercise 0, ASCII carries, decimal-length transitions,
        # a non-divisible thread tail, values above u32, and the u64 limit.
        ranges = (
            (0, 37), (90, 21), (9990, 21),
            (1_000_000, self.per_thread + 17),
            ((1 << 32) - 6, 19), (UINT64_MAX - 16, 17),
        )
        for start, count in ranges:
            actual = self._dump_range(start, count)
            for offset, digest in enumerate(actual):
                nonce = start + offset
                expected = hashlib.sha256(self.message + str(nonce).encode("ascii")).hexdigest()
                if digest != expected:
                    raise GpuVerificationError(f"CUDA SHA-256 자체 검증 실패: nonce={nonce}")
        # The previous source's message buffer could overrun above 32 bytes.
        # Verify all three affected byte lengths, including multibyte UTF-8,
        # at the longest supported suffix and one-block padding boundary.
        for payload in (b"x" * 33, b"x" * 34, ("가" * 11 + "ab").encode("utf-8")):
            actual = self._dump_range(UINT64_MAX, 1, message=payload)[0]
            expected = hashlib.sha256(payload + str(UINT64_MAX).encode("ascii")).hexdigest()
            if actual != expected:
                raise GpuVerificationError(f"CUDA SHA-256 {len(payload)}바이트 자체 검증 실패")
        # Compile the search entry point as well as the digest-test entry point
        # before advertising the backend as available.
        with self._device:
            self._prepare_search_kernel(1)
            self._prepare_search_kernel(20)
        # Validate target decisions, the atomic winner, and digest transfer by
        # executing both a known positive and a known negative search span.
        self._test_search_predicate(1)
        self._test_search_predicate(64)
        self._verified = True

    def _search_batch(self, start: int, requested: int) -> BatchResult:
        self._require_open()
        if not self._verified:
            raise GpuUnavailable("CUDA SHA-256 자체 검증을 통과하지 못했습니다.")
        count = batch_count(start, requested)
        cp = self.cp
        try:
            with self._device, self._stream:
                digits = len(str(start))
                first_preparation = digits not in self._search_prepared_digits
                preparation_started = time.perf_counter() if first_preparation else 0.0
                kernel = self._prepare_search_kernel(digits)
                if first_preparation:
                    self.search_preparation_seconds += time.perf_counter() - preparation_started
                blocks = (count + self.threads * self.per_thread - 1) // (self.threads * self.per_thread)
                begin, end = self._begin_event, self._end_event
                started = time.perf_counter()
                self._found.fill(0)
                begin.record(self._stream)
                kernel((blocks,), (self.threads,),
                       (cp.uint64(start), cp.uint64(count), self._found, self._nonce, self._digest))
                end.record(self._stream)
                # The blocking copy on the same stream waits for the recorded
                # end event as well. A preceding event synchronization would
                # add a second host/driver round trip to every small launch.
                self._result.get(out=self._host_result, stream=self._stream, blocking=True)
                host = self._host_result
                flag = int(host[0])
                if flag not in (0, 1):
                    raise GpuVerificationError("CUDA 발견 플래그가 올바르지 않습니다.")
                found = bool(flag)
                nonce = int(host[2]) | (int(host[3]) << 32) if found else None
                digest = "".join(f"{int(word):08x}" for word in host[4:12]) if found else None
                seconds = time.perf_counter() - started
                kernel_seconds = cp.cuda.get_elapsed_time(begin, end) / 1000
            if found:
                assert nonce is not None and digest is not None
                reference = hashlib.sha256(self.message + str(nonce).encode("ascii")).hexdigest()
                if not start <= nonce < start + count or digest != reference or not digest.startswith("0" * self.difficulty):
                    raise GpuVerificationError("CUDA 발견 결과가 독립 SHA-256 검증에 실패했습니다.")
            return BatchResult(start, count, nonce, digest, seconds, kernel_seconds)
        except GpuUnavailable:
            raise
        except Exception as exc:
            raise GpuUnavailable(f"CUDA 탐색 실패: {exc}") from exc

    def scan_batch(self, start: int, count: int) -> dict[str, Any]:
        """Hash one bounded launch and report its fully completed range.

        `checked` may be less than the requested count at a decimal-length or
        uint64 boundary. Advance by checked, and retry this start on CPU if the
        method raises. A parallel CUDA winner need not be the minimum nonce.
        """
        batch = self._search_batch(start, count)
        last_nonce = start + batch.count - 1
        last_hash = hashlib.sha256(self.message + str(last_nonce).encode("ascii")).hexdigest()
        return {
            "checked": batch.count,
            "nonce": batch.nonce,
            "hash": batch.digest,
            "last_nonce": last_nonce,
            "last_hash": last_hash,
            "seconds": batch.seconds,
            "kernel_seconds": batch.kernel_seconds,
        }
