'use client';

import { MarketingNavbar } from './marketing-navbar';
import { MarketingHero } from './marketing-hero';
import { MarketingThreePillars } from './marketing-three-pillars';
import { MarketingLayers } from './marketing-layers';
import { MarketingDoors } from './marketing-doors';
import { MarketingFooter, MarketingFooterCTA } from './marketing-footer';

// Optional starting points and the origin story moved to /opportunity-engine.
// Pricing is intentionally hidden until the new commercial model is defined:
// components/marketing/marketing-pricing.tsx

export function LandingPage() {
  return (
    <main className="min-h-screen bg-[var(--avril-canvas)] text-foreground">
      <MarketingNavbar />
      <MarketingHero />
      <MarketingThreePillars />
      <MarketingLayers />
      <MarketingDoors />
      <MarketingFooterCTA />
      <MarketingFooter />
    </main>
  );
}
