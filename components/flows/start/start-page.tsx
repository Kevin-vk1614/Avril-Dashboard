'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Sparkles, Lightbulb, PenLine } from 'lucide-react';
import { FlowShell } from '@/components/flows/shared/flow-shell';
import { useLanguage } from '@/components/marketing/language-context';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { MarketingBrandButton } from '@/components/marketing/marketing-brand-button';
import { CosmicButton } from '@/components/ui/cosmic-button';

export function StartPage() {
  const { t } = useLanguage();
  const s = t.flow.start;
  const router = useRouter();
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function createFromScratch() {
    const value = name.trim();
    if (value.length < 2) {
      setError(s.scratch.needName);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/orchestration/sessions/create', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: value, purpose: purpose.trim() || undefined }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.ok || !body?.sessionId) {
        throw new Error(body?.error?.message || s.scratch.error);
      }
      router.push(`/agents/office?sessionId=${encodeURIComponent(body.sessionId)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : s.scratch.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <FlowShell>
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="w-full max-w-3xl space-y-10 text-center"
      >
        <div className="space-y-4">
          <h1 className="text-balance text-3xl tracking-tight md:text-4xl lg:text-5xl">{s.title}</h1>
          <p className="mx-auto max-w-xl text-base leading-relaxed text-muted-foreground md:text-lg">{s.subtitle}</p>
        </div>

        <GlassPanel className="flex flex-col gap-5 p-6 text-left md:p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-surface-raised">
              <PenLine size={20} className="text-brand" />
            </div>
            <div>
              <h2 className="text-xl text-foreground">{s.cardC.title}</h2>
              <p className="text-sm leading-relaxed text-muted-foreground">{s.cardC.description}</p>
            </div>
          </div>

          {error && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">{error}</p>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={s.scratch.namePlaceholder}
              className="w-full rounded-lg border border-border/70 bg-black/30 px-3 py-2 text-sm text-foreground outline-none focus:border-brand/50 sm:w-1/2"
            />
            <input
              value={purpose}
              onChange={(event) => setPurpose(event.target.value)}
              placeholder={s.scratch.purposePlaceholder}
              className="w-full rounded-lg border border-border/70 bg-black/30 px-3 py-2 text-sm text-foreground outline-none focus:border-brand/50"
            />
          </div>

          <MarketingBrandButton
            label={busy ? s.scratch.creating : s.scratch.cta}
            onClick={() => void createFromScratch()}
            disabled={busy}
            className="mt-auto w-full sm:w-auto"
          />
        </GlassPanel>

        <div className="grid gap-6 md:grid-cols-2">
          <GlassPanel className="flex flex-col gap-5 p-6 text-left md:p-8">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-surface-raised">
              <Lightbulb size={20} className="text-brand" />
            </div>
            <div className="space-y-2">
              <h2 className="text-xl text-foreground">{s.cardB.title}</h2>
              <p className="text-sm leading-relaxed text-muted-foreground">{s.cardB.description}</p>
            </div>
            <MarketingBrandButton label={s.cardB.title} href="/start/idea" className="mt-auto w-full sm:w-auto" />
          </GlassPanel>

          <GlassPanel className="flex flex-col gap-5 p-6 text-left md:p-8">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-surface-raised">
              <Sparkles size={20} className="text-brand" />
            </div>
            <div className="space-y-2">
              <h2 className="text-xl text-foreground">{s.cardA.title}</h2>
              <p className="text-sm leading-relaxed text-muted-foreground">{s.cardA.description}</p>
            </div>
            <CosmicButton
              href="/get-started"
              className="mt-auto w-full sm:w-auto"
            >
              {s.cardA.title}
            </CosmicButton>
          </GlassPanel>
        </div>

        <p className="text-xs text-muted-foreground/70">
          <Link href="/" className="hover:text-foreground">
            {t.flow.backHome}
          </Link>
        </p>
      </motion.div>
    </FlowShell>
  );
}
