import type { Metadata } from 'next';
import { OpportunityEnginePage } from '@/components/marketing/opportunity-engine-page';

export const metadata: Metadata = {
  title: 'Opportunity Engine — Avril',
  description:
    'The origin story of Avril: market signals, business blueprints, and managed deploy. Back soon.',
};

export default function OpportunityEngineRoute() {
  return <OpportunityEnginePage />;
}
