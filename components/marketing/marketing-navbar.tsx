'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { X } from 'lucide-react';
import { LanguageToggle } from './language-toggle';
import { useLanguage } from './language-context';
import { MarketingBrandButton } from './marketing-brand-button';
import { useWaaP } from '@/src/components/WaaPProvider';
import { signInWithWallet } from '@/src/lib/establishWalletSession';

const SIGN_IN_TIMEOUT_MS = 90_000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export function MarketingNavbar() {
  const router = useRouter();
  const { t } = useLanguage();
  const { login, refreshWalletSession, isAuthenticated } = useWaaP();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignIn() {
    // Flujo 01: tras el login se entra al Home, no al Agent Office.
    if (isAuthenticated) {
      router.push('/home');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await withTimeout(signInWithWallet(login), SIGN_IN_TIMEOUT_MS, t.nav.signInTimeout);
      await refreshWalletSession();
      router.push('/home');
    } catch (err) {
      setError(err instanceof Error ? err.message : t.nav.signInFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <header className="fixed inset-x-0 top-0 z-50 border-b border-border/60 bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2">
          <Image src="/Avril.png" alt="Avril logo" width={96} height={60} className="h-10 w-auto object-contain" priority />
          <span className="hidden avril-wordmark text-sm sm:inline">{t.brand}</span>
        </Link>

        <nav className="hidden items-center gap-6 sm:flex" aria-label="Main">
          <Link
            href="/"
            className="font-heading text-xs uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:text-foreground"
          >
            {t.nav.landing}
          </Link>
          <Link
            href="/opportunity-engine"
            className="font-heading text-xs uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:text-foreground"
          >
            {t.nav.opportunityEngine}
          </Link>
        </nav>

        <div className="flex items-center gap-3">
          <LanguageToggle />
          <MarketingBrandButton
            label={busy ? t.nav.signingIn : t.nav.signIn}
            onClick={() => void handleSignIn()}
            disabled={busy}
          />
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="absolute right-4 top-[68px] z-[60] flex max-w-[320px] items-start gap-2 rounded-xl border border-rose-500/30 bg-background/95 px-3 py-2 shadow-lg backdrop-blur-md"
        >
          <div className="min-w-0 space-y-0.5">
            <p className="font-heading text-[10px] uppercase tracking-[0.12em] text-rose-300">
              {t.nav.signInFailed}
            </p>
            <p className="break-words text-[11px] leading-relaxed text-muted-foreground">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label={t.nav.dismissError}
            className="shrink-0 rounded-full p-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            <X size={12} aria-hidden />
          </button>
        </div>
      )}
    </header>
  );
}
