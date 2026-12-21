// File downloads from in-tab plaintext (tool results, paid file unlock,
// private-channel files). The file is decrypted or produced in the
// browser, so there is no server response to carry Content-Disposition
// without uploading plaintext back to Ownerz; that trade is never made.
//
// Real-device finding (2026-12-21): inside the Ready X in-app browser a
// detached anchor with a blob: URL and a download attribute can fail
// silently. Mobile WebViews commonly ignore the download attribute, have
// no download manager for blob: URLs, drop programmatic clicks that are
// not attached to the DOM, and lose the user gesture when decryption
// finishes asynchronously after payment verification. Revoking the blob
// URL after a few seconds can also kill a slow in-app save.
//
// The fallback that works across those surfaces:
// - a visible, persistent "Save file" link attached to the DOM, so the
//   user can tap (a real gesture) or long-press it;
// - on mobile / in-app browsers, that tap uses the Web Share API with a
//   File when available, which is the reliable "Save to Files" path;
// - if share is unavailable or fails (other than the user cancelling),
//   the anchor navigation opens the blob in a new tab/viewer instead;
// - on desktop the attached anchor is clicked immediately, as before;
// - blob URLs stay alive for the page (bounded to the last few), never
//   revoked on a short timer while a save may still be in flight.

export const DOWNLOAD_CLIENT_JS = `
function ownerzIsMobileOrInAppBrowser() {
  var ua = navigator.userAgent || "";
  return /android|iphone|ipad|ipod|mobile/i.test(ua)
    || /argent|ready/i.test(ua)
    || Boolean(window.starknet_argentX || window.starknet_ready);
}
var ownerzDownloadUrls = [];
function ownerzShareFile(blob, name, url) {
  try {
    var file = new File([blob], name, { type: blob.type || "application/octet-stream" });
    if (!navigator.canShare || !navigator.canShare({ files: [file] }) || !navigator.share) return Promise.resolve(false);
    return navigator.share({ files: [file], title: name }).then(
      function () { return true; },
      function (err) {
        if (err && err.name === "AbortError") return true;
        return false;
      }
    );
  } catch (e) { return Promise.resolve(false); }
}
function ownerzPrepareDownload(blob, name, mount) {
  // Bounded, control-char-free filename: it lands in link text, the
  // download attribute, and the share sheet title.
  var safe = String(name || "ownerz-file")
    .replace(/[\\u0000-\\u001f\\u007f]/g, "_")
    .replace(/[\\\\/:*?"<>|]/g, "_")
    .trim().slice(0, 180) || "ownerz-file";
  var url = URL.createObjectURL(blob);
  ownerzDownloadUrls.push(url);
  while (ownerzDownloadUrls.length > 4) {
    // let, not var: each delayed revoke must capture its own URL.
    let old = ownerzDownloadUrls.shift();
    setTimeout(function () { URL.revokeObjectURL(old); }, 60000);
  }
  var link = document.createElement("a");
  link.href = url;
  link.download = safe;
  link.target = "_blank";
  link.rel = "noopener";
  link.className = "ownerz-save-link";
  link.textContent = "Save file: " + safe;
  link.style.cssText = "display:inline-block;margin:10px 0;padding:12px 18px;border:1px solid currentColor;border-radius:12px;font-weight:700;text-decoration:none";
  link.addEventListener("click", function (event) {
    if (!ownerzIsMobileOrInAppBrowser()) return;
    event.preventDefault();
    ownerzShareFile(blob, safe, url).then(function (shared) {
      if (!shared) window.open(url, "_blank", "noopener");
    });
  });
  if (mount) {
    var prev = mount.querySelector(".ownerz-save-link");
    if (prev) prev.remove();
    mount.appendChild(link);
  } else {
    // Bounded like the blob URLs above: no unbounded pile of save links
    // (older ones point at revoked URLs anyway).
    if (typeof document.body.querySelectorAll === "function") {
      var existing = document.body.querySelectorAll(".ownerz-save-link");
      for (var i = 0; i + 4 <= existing.length; i++) existing[i].remove();
    }
    document.body.appendChild(link);
  }
  return { link: link, url: url, name: safe, mobile: ownerzIsMobileOrInAppBrowser() };
}
function ownerzSaveBlob(blob, name, mount) {
  var prepared = ownerzPrepareDownload(blob, name, mount);
  if (!prepared.mobile) {
    prepared.link.click();
  } else {
    ownerzShareFile(blob, prepared.name, prepared.url);
  }
  return prepared;
}
`;
