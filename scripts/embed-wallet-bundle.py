import base64, gzip, pathlib
data = pathlib.Path("/tmp/ownerz-wallet.js").read_bytes()
enc = base64.b64encode(gzip.compress(data, 9)).decode()
pathlib.Path("src/wallet-bundle.ts").write_text(
    "// Bundled browser wallet modules (get-starknet discovery + starknet.js), served same-origin.\n"
    f'export const OWNERZ_WALLET_JS_GZIP_BASE64 = "{enc}";\n'
)
