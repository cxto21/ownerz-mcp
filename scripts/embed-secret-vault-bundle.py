"""Embed esbuild Secret Vault/channel PQC bundle as gzip+base64."""
import base64, gzip, os, pathlib, tempfile
source = pathlib.Path("/tmp/ownerz-secret-vault.js")
size = source.stat().st_size
if size == 0 or size > 1024 * 1024:
    raise SystemExit(f"vault bundle out of bounds: {size}")
enc = base64.b64encode(gzip.compress(source.read_bytes(), 9)).decode()
target = pathlib.Path("src/secret-vault-bundle.ts")
fd, tmp = tempfile.mkstemp(dir=target.parent, prefix=".vault-bundle-", suffix=".tmp")
try:
    with os.fdopen(fd, "w") as f:
        f.write("// Bundled Secret Vault + channel PQC client crypto (ML-KEM-768 via @noble/post-quantum, MIT),\n")
        f.write("// served same-origin at /assets/secret-vault.js, lazy-loaded by channel/vault pages.\n")
        f.write("// Source: src/browser/secret-vault-entry.ts. Rebuild: npm run build:vault\n")
        f.write(f'export const OWNERZ_SECRET_VAULT_JS_GZIP_BASE64 = "{enc}";\n')
    os.replace(tmp, target)
except BaseException:
    pathlib.Path(tmp).unlink(missing_ok=True)
    raise
print(f"vault bundle {size} bytes -> gzip+base64 {len(enc)} chars")
