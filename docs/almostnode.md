# almostnode evaluation

[macaly/almostnode](https://github.com/macaly/almostnode) is an MIT-licensed,
browser-native Node.js runtime: virtual filesystem, 40+ Node API shims, npm
package installation in the browser, shell/CLI execution, and Vite/Next.js dev
servers. Observed 2026-12-19: version 0.2.14, about 16 MB unpacked on npm,
experimental warning in its own README, no releases yet.

## What it enables for Ownerz

- **Local tools without upload.** npm packages can run in the user's tab, so
  file tools keep plaintext on the device. This matches the local palette and
  MP4-to-MP3 tools already in `/app`.
- **Private Brain in the browser.** A local index/search over user files could
  run client-side with the same Node-style code as the local agent, instead of
  only as a CLI. Files still never reach the hosted Worker.
- **User tools marketplace, later.** Creators could ship small Node tools that
  run on the buyer's device. Payment and receipts stay in Ownerz credits and
  STRK20; execution stays local, so Ownerz never custodies user files.

## Security boundary

`createContainer()` executes on the main thread with full page access. It is
only safe for the user's own trusted code. Running other people's code
requires `createRuntime()` with a **separate cross-origin sandbox origin**
(generated sandbox files, its own service worker, framing headers). Until
Ownerz has that origin, untrusted-code execution and any marketplace runner
stay gated. Never run marketplace code same-origin.

## Bundle cost

The package is far too large to bundle into the Worker. The prototype loads a
pinned version lazily from a public CDN (esm.sh) only when the user clicks
Run, exactly like ffmpeg.wasm for MP4-to-MP3. The Worker bundle is unchanged.
Trade-off, declared in the UI: converter/runtime code downloads from a CDN,
user files and code do not upload.

## Prototype shipped

`/app` includes an experimental local Node runner: edit Node-style JavaScript,
run it in the tab, see console output and exports. Free, no credits, no
upload, with an explicit trusted-code warning.
