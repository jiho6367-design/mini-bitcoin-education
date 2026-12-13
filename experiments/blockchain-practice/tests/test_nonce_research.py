"""Check 55/56-byte SHA-256 padding without requiring CUDA in the default suite."""

import hashlib
import os
import unittest

from native_hashcash.hashcash_lab.gpu import (
    CudaBackend, GpuUnavailable, MAX_MESSAGE_BYTES, UINT64_MAX, _word_layout,
)

KOREAN = "블록체인 넌스 탐색 성능 연구"


class NonceResearchTest(unittest.TestCase):
    def test_padded_layout_and_payload_are_exact(self):
        self.assertEqual(len(KOREAN.encode()), 40)
        for message in (b"x" * 35, b"x" * 36, KOREAN.encode(), b"x" * MAX_MESSAGE_BYTES):
            for nonce in (0, 10**14, 10**15, UINT64_MAX):
                digits = str(nonce).encode("ascii")
                size = len(message) + len(digits)
                words, slots = _word_layout(message, len(digits))
                for digit, (index, shift) in zip(digits, slots):
                    words[index] |= digit << shift
                padded = b"".join(w.to_bytes(4, "big") for w in words)
                self.assertEqual(len(padded), 64 if size <= 55 else 128)
                self.assertEqual(padded, (message + digits + b"\x80").ljust(len(padded) - 8, b"\0")
                                 + (size * 8).to_bytes(8, "big"))

    def test_over_limit_is_rejected_before_cuda_init(self):
        with self.assertRaises(GpuUnavailable):
            CudaBackend("x" * 44, 7)
        with self.assertRaises(ValueError):
            _word_layout(b"x" * 44, 20)

    @unittest.skipUnless(os.environ.get("NONCE_GPU_TEST") == "1", "optional CUDA hardware test")
    def test_real_cuda_padding_carry_and_uint64(self):
        gpu = CudaBackend(KOREAN, 7)
        try:
            for payload, start in [(KOREAN.encode(), 10**15 - 32),
                                   (b"x" * 36, UINT64_MAX - 63),
                                   (b"x" * 43, UINT64_MAX - 63)]:
                hashes = gpu._dump_range(start, 64, message=payload)
                self.assertEqual(hashes, [
                    hashlib.sha256(payload + str(n).encode()).hexdigest()
                    for n in range(start, start + 64)
                ])
            self.assertTrue(gpu.self_test_passed)
        finally:
            gpu.close()
