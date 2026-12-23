"""Embed esbuild Blind Relay browser bundle as gzip+base64."""
import base64, gzip, os, pathlib, tempfile
source = pathlib.Path("/tmp/ownerz-blind-relay.js")
size = source.stat().st_size
# unpdf (pdf.js) makes this the largest browser bundle; the cap keeps
# an accidental dependency blow-up from shipping silently.
if size == 0 or size > 4 * 1024 * 1024:
    raise SystemExit(f"blind relay bundle out of bounds: {size}")
enc = base64.b64encode(gzip.compress(source.read_bytes(), 9)).decode()
target = pathlib.Path("src/blind-relay-bundle.ts")
fd, tmp = tempfile.mkstemp(dir=target.parent, prefix=".blind-relay-bundle-", suffix=".tmp")
try:
    with os.fdopen(fd, "w") as f:
        f.write("// Bundled Blind Relay browser client (ML-KEM-768 via @noble/post-quantum, MIT;\n")
        f.write("// PDF extraction via unpdf/pdf.js, MIT/Apache-2.0), served same-origin at\n")
        f.write("// /assets/blind-relay.js, loaded by the /blind-relay page.\n")
        f.write("// Source: src/browser/blind-relay-entry.ts. Rebuild: npm run build:blind-relay\n")
        f.write(f'export const OWNERZ_BLIND_RELAY_JS_GZIP_BASE64 = "{enc}";\n')
    os.replace(tmp, target)
except BaseException:
    pathlib.Path(tmp).unlink(missing_ok=True)
    raise
print(f"blind relay bundle {size} bytes -> gzip+base64 {len(enc)} chars")
