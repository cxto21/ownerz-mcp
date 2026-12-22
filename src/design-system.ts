// Ownerz design system: the original ownerz.pages.dev aesthetic
// (github.com/cxto21/ownerz), restored as the single component layer.
// Palette sampled from the original stylesheet; no invented colours:
// deep navy canvas, periwinkle accent, square corners, hairline
// borders, quiet glass. Subtraction rules from the design_taste
// skill apply inside this aesthetic, never instead of it.
export const OWNERZ_TOKENS_CSS = `
:root{
--canvas:#02040a;--raised:#050812;--raised-higher:#0c1220;--bg-raised:#080d19;--bg-deep:#050812;
--hairline:rgba(91,112,168,.3);--line:rgba(91,112,168,.3);--line-subtle:rgba(91,112,168,.1);
--text-primary:#eef3ff;--text-secondary:rgba(210,221,247,.68);--text-muted:#7180a2;
--accent:rgba(153,176,255,.9);--accent-pressed:#c84d25;--accent-glow:rgba(112,145,255,.34);
--error:#ffb4ab;--pending:#fbbf24;
--font-display:"Orbitron","Rajdhani","Arial Narrow",sans-serif;
--font-body:"Inter","Helvetica Neue",Arial,sans-serif;
--font-mono:"IBM Plex Mono","Space Mono",ui-monospace,monospace;
--gut:clamp(20px,5vw,72px);
}
body{background-color:var(--canvas);color:var(--text-primary);font-family:var(--font-body);-webkit-font-smoothing:antialiased}
::selection{background:rgba(112,145,255,.3);color:#eef3ff}
`;

// Minimal necessary components, faithful to the original: square
// corners (0-2px), hairline borders, transparent buttons that light
// periwinkle on hover, one glass card treatment, mono only for
// labels/data. Selectors are deliberately specific so this layer
// wins over per-page drift without !important everywhere.
export const OWNERZ_COMPONENTS_CSS = `
/* Buttons */
button,.btn,a.btn,.cta{border-radius:2px}
button:not(.credits-pill):not(.wallet-x){font-family:var(--font-mono)}
/* Cards and panels: one quiet glass, square, hairline */
.card,.panel,.plan,.tool-card,.agent-card,.wallet-card,.modal-card,.popup-card,section.card{
background:rgba(5,8,18,.45);border:1px solid rgba(91,112,168,.25);border-radius:0;
box-shadow:0 0 40px rgba(112,145,255,.08);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
/* Inputs */
input,select,textarea{background:rgba(0,0,0,.5);border:1px solid var(--hairline);color:var(--text-primary);border-radius:0}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--accent)}
input::placeholder,textarea::placeholder{color:var(--text-muted)}
/* Headings: display face, tight tracking, uppercase like the original */
h1,h2{font-family:var(--font-display);letter-spacing:-.025em}
/* Links */
a{color:var(--accent)}
/* Focus visible, one accent */
:focus-visible{outline:1px solid var(--accent);outline-offset:2px}
@media(prefers-reduced-motion:reduce){*{animation-duration:.01ms!important;transition-duration:.01ms!important}}
`;

export const DESIGN_SYSTEM_CSS = OWNERZ_TOKENS_CSS + OWNERZ_COMPONENTS_CSS;
