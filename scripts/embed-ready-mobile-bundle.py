import base64, gzip, pathlib
data = pathlib.Path("/tmp/ownerz-ready-mobile.js").read_bytes()
enc = base64.b64encode(gzip.compress(data, 9)).decode()
pathlib.Path("src/ready-mobile-bundle.ts").write_text(
    "// Bundled Ready mobile connector (StarknetKit argentMobile + WalletConnect),\n"
    "// served same-origin and lazy-loaded only on Ready mobile connect.\n"
    f'export const OWNERZ_READY_MOBILE_JS_GZIP_BASE64 = "{enc}";\n'
)
