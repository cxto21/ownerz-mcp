# Ownerz design system

The component layer restores the original ownerz.pages.dev aesthetic
(github.com/cxto21/ownerz) across every route. Tokens and components
live in `src/design-system.ts` and ship inside the shared navbar CSS,
so home, app, pricing, developers, status, support, agents, tools and
the home catalog (including ?filter=free) shares one system.

Palette sampled from the original stylesheet, no invented colours:
canvas `#02040a`, raised `#050812`, raised-higher `#0c1220`, text
`#eef3ff`, secondary `rgba(210,221,247,.68)`, muted `#7180a2`,
hairline `rgba(91,112,168,.3)`, accent periwinkle
`rgba(153,176,255,.9)`, glow `rgba(112,145,255,.34)`, error
`#ffb4ab`, pending `#fbbf24`. Mint/cyan/violet gradients were drift
and are removed.

Components: square corners (0-2px), hairline borders, transparent
buttons lighting periwinkle on hover, one quiet glass card
(`rgba(5,8,18,.45)`, blur 12px), sticky nav `rgba(2,4,10,.92)` blur
20px, Orbitron display / Inter body / IBM Plex Mono labels and data.
Network labels (TESTNET/MAINNET, trial testnet-only) stay dynamic
from the selector; the design layer never hardcodes a network.

Preview v3 integrated in v0.32.60, home catalog in v0.32.61
(owner-approved direction): the home is the full compact tool
catalog under a wide full-width banner hero (never a small square),
using the full desktop content width beside the sidebar with dense
cards, search and filters; compact
56px top bar, responsive sidebar (specific workspace/wallet/Season
1/rails panel on desktop, drawer + bottom nav on mobile), and
distinctive catalog cards (periwinkle segment, butterfly watermark,
mono price/terms at the decision point). The ambient background is
the wide cosmic butterfly artwork scaled up and blurred; the
hero/head keeps the same artwork sharp and clear on the right,
masked so text never sits on the art. Orbitron/Inter/IBM Plex Mono
are loaded in each page head and enforced by the shared layer.

Responsive audit pass v0.32.62: distinct behaviour per breakpoint.
Desktop (>=1280) specific 208px sidebar and 52px top bar; laptop
(1024-1279) 188px sidebar; tablet (768-1023) 64px icon rail, no
burger and no bottom nav, one-row catalog controls; mobile (<=767)
compact banner and controls so tools start higher; small phones
(<=380) tighter cards. Sidebar links duplicated by the top navbar
hide on desktop/tablet and stay in the mobile drawer. Ambient blur
cheapened (22px), per-card backdrop filter removed, offscreen cards
use content-visibility.
