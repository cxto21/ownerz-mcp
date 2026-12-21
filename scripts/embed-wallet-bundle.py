"""Embed the esbuild wallet bundle as gzip+base64 in src/wallet-bundle.ts.

Bounded and atomic: the /tmp bundle is size-capped before reading and the
generated module is written via a temp file + rename, so a failed or
interrupted build never leaves a half-written bundle in the tree.
"""
import base64
import gzip
import os
import pathlib
import tempfile

MAX_BUNDLE_BYTES = 8 * 1024 * 1024
source = pathlib.Path("/tmp/ownerz-wallet.js")
size = source.stat().st_size
if size == 0 or size > MAX_BUNDLE_BYTES:
    raise SystemExit(f"wallet bundle out of bounds: {size} bytes (cap {MAX_BUNDLE_BYTES})")
data = source.read_bytes()
if len(data) != size:
    raise SystemExit("wallet bundle changed during read")
enc = base64.b64encode(gzip.compress(data, 9)).decode()
target = pathlib.Path("src/wallet-bundle.ts")
fd, tmp_name = tempfile.mkstemp(dir=target.parent, prefix=".wallet-bundle-", suffix=".tmp")
try:
    with os.fdopen(fd, "w") as tmp:
        tmp.write(
            "// Bundled browser wallet modules (get-starknet discovery + starknet.js), served same-origin.\n"
            f'export const OWNERZ_WALLET_JS_GZIP_BASE64 = "{enc}";\n'
        )
    os.replace(tmp_name, target)
except BaseException:
    pathlib.Path(tmp_name).unlink(missing_ok=True)
    raise
