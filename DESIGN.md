# Sentinel design brief (read before any UI work)

Goal: a professional security and compliance tool, comparable to a product like Linear, Datadog or Stripe's dashboard. Calm, dense, trustworthy. Not a marketing page.

Avoid: purple-to-blue gradients, glassmorphism, glowing effects, emoji icons, oversized hero text, decorative blobs, rounded-everything cards with heavy shadows, gradient buttons, generic stock illustrations, centered layouts for data screens, filler copy.

Do:
- Neutral palette: near-white and slate greys, one restrained accent colour for actions, and semantic colours used only for meaning (green ok, amber warning, red blocked or redacted). Entity types get a fixed, muted colour set used identically everywhere.
- One typeface family (Inter or system UI) plus one monospace face for prompts, IDs and JSON. Clear scale: 12, 13, 14, 16, 20, 24. No more than three font weights.
- 4 or 8 pixel spacing grid, thin 1 pixel borders instead of heavy shadows, 6 pixel corner radius at most.
- Information density: tables with aligned columns, small readable text, monospaced values, subtle row hover, sticky headers.
- Meaningful states everywhere: loading skeletons, empty states with one clear sentence, inline error messages with what to do next.
- Real icons from one set (lucide-react) at one size, used sparingly and only where they carry meaning.
- Realistic content only: no lorem ipsum, no placeholder avatars, use the synthetic company data.
- Keyboard focus rings, sufficient contrast, and a layout that works from 1280 pixels wide down to a tablet.
- Light theme first. Add dark theme only if time remains.