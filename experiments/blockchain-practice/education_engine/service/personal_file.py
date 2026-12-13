"""One portable, encrypted personal lab. No archive IDs, cookies or classroom tokens."""

import json
import secrets
import uuid
import zlib

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from ..core.errors import LabError
from .checkpoint import restore
from .session import LabSession

HEADER = b"BTC-LAB\x01"
FILE_LIMIT = 1024 * 1024
PAYLOAD_LIMIT = 12 * FILE_LIMIT


def _too_large():
    return LabError("LAB_FILE_TOO_LARGE", "실습 파일의 크기 한도를 넘었습니다. 결과는 HTML로 저장할 수 있습니다.", 413)


class PersonalFiles:
    """Only the issuing personal service can open a saved file, even after DB replacement."""

    def __init__(self, secret: str):
        if len(secret) < 32:
            raise ValueError("Personal lab files require a persistent service secret.")
        key = HKDF(algorithm=hashes.SHA256(), length=32, salt=None,
                   info=b"jiho-bitcoin-lab/personal-checkpoint/v1").derive(secret.encode())
        self.cipher = AESGCM(key)

    def export(self, item):
        if item["mode"] != "personal":
            raise LabError("PRACTICE_NOT_FOUND", "개인 실습을 찾을 수 없습니다.", 404)
        # Allow-list the state required to continue. Never package server metadata
        # or the separate, unbounded archive of action requests and responses.
        payload = json.dumps({"title": item["title"], "session": item["checkpoint"]["session"]},
                             ensure_ascii=False, separators=(",", ":")).encode()
        if len(payload) > PAYLOAD_LIMIT:
            raise _too_large()
        nonce = secrets.token_bytes(12)
        contents = HEADER + nonce + self.cipher.encrypt(nonce, zlib.compress(payload), HEADER)
        if len(contents) > FILE_LIMIT:
            raise _too_large()
        return contents

    def load(self, contents):
        if len(contents) > FILE_LIMIT:
            raise _too_large()
        try:
            if not contents.startswith(HEADER) or len(contents) <= len(HEADER) + 28:
                raise ValueError("format")
            start = len(HEADER)
            # Never decompress or decode a user-supplied checkpoint before authentication.
            compressed = self.cipher.decrypt(contents[start:start + 12], contents[start + 12:], HEADER)
            decoder = zlib.decompressobj()
            payload = decoder.decompress(compressed, PAYLOAD_LIMIT + 1)
            if len(payload) > PAYLOAD_LIMIT or not decoder.eof or decoder.unused_data:
                raise ValueError("size or compression")
            data = json.loads(payload)
            session = LabSession(str(uuid.uuid4()))
            restore(session, data["session"], fresh=True, validate=True)
            title = data["title"]
            if not isinstance(title, str) or not title.strip():
                raise ValueError("title")
            return session, "복원 · " + title.removeprefix("복원 · ")[:95]
        except (InvalidTag, ValueError, zlib.error, AttributeError, KeyError, TypeError,
                IndexError, OverflowError, RecursionError, LabError) as exc:
            raise LabError("INVALID_LAB_FILE",
                           "이 개인판에서 저장한 .btclab 파일을 선택하세요. 파일이 손상됐거나 "
                           "서버 키가 바뀌면 열 수 없습니다. 기존 기록은 그대로입니다.", 400) from exc
