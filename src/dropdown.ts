// Shared Ownerz dropdown surface. The client enhancer lives in
// dropdown-client.js and is served from KV so the Worker bundle stays
// under the deploy payload limit; this CSS is inlined with the navbar
// layer (and the standalone Connect page) so menus never flash native.
export const OWNERZ_VERSION = "0.33.3";
export const DROPDOWN_SCRIPT = `<script src="/assets/dropdown.js?v=${OWNERZ_VERSION}" defer></script>`;

export const DROPDOWN_CSS = `
/* Ownerz dropdown system: one surface for selects, gift/network menus
   and details disclosures. Original palette, square corners, glass. */
.oz-dd-button{position:relative;display:inline-flex;align-items:center;justify-content:space-between;gap:12px;min-height:48px;max-width:100%;box-sizing:border-box;padding:12px 42px 12px 14px;border:1px solid rgba(112,145,255,.42);border-radius:2px;background:linear-gradient(145deg,rgba(12,18,32,.88),rgba(5,8,18,.92));color:#eef3ff;font-family:Inter,"Helvetica Neue",Arial,sans-serif;font-size:15px;line-height:1.35;text-align:left;text-transform:none;letter-spacing:normal;cursor:pointer;box-shadow:inset 0 1px 0 rgba(238,243,255,.07);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);transition:border-color .15s ease,background .15s ease,box-shadow .15s ease}
.oz-dd-button:hover:not(:disabled){border-color:rgba(153,176,255,.78);background:linear-gradient(145deg,rgba(18,27,52,.94),rgba(7,11,24,.96))}
.oz-dd-button:focus-visible,.oz-dd-button[aria-expanded="true"]{outline:1px solid rgba(153,176,255,.95);outline-offset:2px;border-color:rgba(153,176,255,.95);box-shadow:0 0 0 3px rgba(112,145,255,.16),0 14px 34px rgba(0,0,0,.32)}
.oz-dd-button:disabled{opacity:.48;cursor:not-allowed}
.oz-dd-value{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.oz-dd-chevron{position:absolute;right:13px;top:50%;width:9px;height:9px;border-right:2px solid #99b0ff;border-bottom:2px solid #99b0ff;transform:translateY(-68%) rotate(45deg);transition:transform .16s ease;pointer-events:none}
.oz-dd-button[aria-expanded="true"] .oz-dd-chevron{transform:translateY(-28%) rotate(225deg)}
.oz-dd-native{position:absolute!important;width:1px!important;height:1px!important;min-height:0!important;margin:0!important;padding:0!important;opacity:0!important;pointer-events:none!important;overflow:hidden!important;clip-path:inset(50%)!important}
.oz-dd-menu{position:fixed;z-index:1000;box-sizing:border-box;max-height:min(360px,calc(100dvh - 24px));overflow:auto;overscroll-behavior:contain;padding:6px;border:1px solid rgba(153,176,255,.58);border-radius:2px;background:linear-gradient(160deg,rgba(12,18,38,.985),rgba(2,4,10,.99));color:#eef3ff;box-shadow:0 28px 76px rgba(0,0,0,.68),0 0 0 1px rgba(112,145,255,.08),inset 0 1px 0 rgba(238,243,255,.09);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);scrollbar-width:thin;scrollbar-color:rgba(153,176,255,.55) rgba(5,8,18,.8)}
.oz-dd-menu::-webkit-scrollbar{width:8px}.oz-dd-menu::-webkit-scrollbar-thumb{background:rgba(153,176,255,.45);border-radius:2px}.oz-dd-menu::-webkit-scrollbar-track{background:rgba(5,8,18,.8)}
.oz-dd-option{display:flex;align-items:center;justify-content:space-between;gap:14px;min-height:44px;box-sizing:border-box;padding:10px 11px;border:1px solid transparent;border-radius:2px;color:#dbe6ff;font-family:Inter,"Helvetica Neue",Arial,sans-serif;font-size:14.5px;line-height:1.4;cursor:pointer;overflow-wrap:anywhere}
.oz-dd-option:hover,.oz-dd-option.oz-dd-active{background:rgba(112,145,255,.17);border-color:rgba(112,145,255,.34);color:#fff}
.oz-dd-option[aria-selected="true"]{background:rgba(112,145,255,.23);border-color:rgba(153,176,255,.55);color:#fff}
.oz-dd-option[aria-selected="true"]::after{content:"✓";flex:none;color:#99b0ff;font-family:"IBM Plex Mono",ui-monospace,monospace;font-weight:800}
.oz-dd-option[aria-disabled="true"]{opacity:.42;cursor:not-allowed}
.oz-dd-group{padding:10px 11px 5px;font-family:Orbitron,"Arial Narrow",sans-serif;font-size:10px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:#99b0ff}
.oz-dd-empty{padding:12px 11px;color:#a9b6d9;font-size:14px}
/* Gift + wallet/network menus use the same surface and item rhythm. */
.gift-menu,.wallet-card{border-radius:2px!important;border-color:rgba(153,176,255,.58)!important;background:linear-gradient(160deg,rgba(12,18,38,.985),rgba(2,4,10,.99))!important;box-shadow:0 28px 76px rgba(0,0,0,.68),inset 0 1px 0 rgba(238,243,255,.09)!important;backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px)}
.gift-menu a{min-height:44px;box-sizing:border-box;border-radius:2px!important}
.gift-menu a:hover,.gift-menu a:focus-visible{background:rgba(112,145,255,.17)!important;border-color:rgba(153,176,255,.55)!important;outline:1px solid rgba(153,176,255,.8);outline-offset:1px}
.net-selector button{min-height:44px;border-radius:2px!important}
.net-selector button:focus-visible{outline:1px solid rgba(153,176,255,.95);outline-offset:2px}
/* Details disclosures: same chevron language, no native marker drift. */
details>summary{list-style:none}
details>summary::-webkit-details-marker{display:none}
details>summary::after{content:"";display:inline-block;width:8px;height:8px;margin-left:10px;border-right:2px solid #99b0ff;border-bottom:2px solid #99b0ff;transform:translateY(-2px) rotate(45deg);transition:transform .16s ease;vertical-align:middle}
details[open]>summary::after{transform:translateY(1px) rotate(225deg)}
details>summary:focus-visible{outline:1px solid rgba(153,176,255,.95);outline-offset:3px;border-radius:2px}
@media(max-width:640px){.oz-dd-button{min-height:48px;font-size:16px}.oz-dd-menu{max-height:min(420px,calc(100dvh - 20px))}.oz-dd-option{min-height:48px;font-size:15px}}
@media(prefers-reduced-motion:reduce){.oz-dd-button,.oz-dd-chevron,details>summary::after{transition:none}}
`;
