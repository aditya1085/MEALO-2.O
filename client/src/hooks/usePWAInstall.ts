// Shared PWA install store & hook capturing beforeinstallprompt from initial page load across all routes and components.

import { useCallback, useSyncExternalStore } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

declare global {
  interface Window {
    __mealoInstallPrompt?: BeforeInstallPromptEvent | null;
    __mealoAppInstalled?: boolean;
  }
}

interface PWAInstallSnapshot {
  deferredPrompt: BeforeInstallPromptEvent | null;
  isInstalled: boolean;
  isIOS: boolean;
  isInIframe: boolean;
  bannerDismissed: boolean;
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const standaloneMatch = window.matchMedia?.('(display-mode: standalone)')?.matches ?? false;
  const iosStandalone = Boolean((window.navigator as { standalone?: boolean }).standalone);
  return Boolean(window.__mealoAppInstalled) || standaloneMatch || iosStandalone;
}

function detectIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function detectIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

let snapshot: PWAInstallSnapshot = {
  deferredPrompt: typeof window !== 'undefined' ? (window.__mealoInstallPrompt ?? null) : null,
  isInstalled: detectStandalone(),
  isIOS: detectIOS(),
  isInIframe: detectIframe(),
  bannerDismissed: false,
};

const listeners = new Set<() => void>();
let initialized = false;

function emitChange(patch: Partial<PWAInstallSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) {
    listener();
  }
}

function ensureGlobalListeners() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if (window.__mealoInstallPrompt && snapshot.deferredPrompt !== window.__mealoInstallPrompt) {
    snapshot = { ...snapshot, deferredPrompt: window.__mealoInstallPrompt };
  }
  if (window.__mealoAppInstalled && !snapshot.isInstalled) {
    snapshot = { ...snapshot, isInstalled: true, deferredPrompt: null };
  }

  const syncFromWindow = () => {
    emitChange({
      deferredPrompt: window.__mealoInstallPrompt ?? null,
      isInstalled: detectStandalone(),
    });
  };

  const handleBeforeInstall = (e: Event) => {
    e.preventDefault();
    const promptEvent = e as BeforeInstallPromptEvent;
    window.__mealoInstallPrompt = promptEvent;
    emitChange({ deferredPrompt: promptEvent });
  };

  const handleAppInstalled = () => {
    window.__mealoInstallPrompt = null;
    window.__mealoAppInstalled = true;
    emitChange({ deferredPrompt: null, isInstalled: true });
  };

  window.addEventListener('beforeinstallprompt', handleBeforeInstall);
  window.addEventListener('appinstalled', handleAppInstalled);
  window.addEventListener('mealo:installprompt', syncFromWindow);
  window.addEventListener('mealo:appinstalled', syncFromWindow);
  window.matchMedia?.('(display-mode: standalone)')?.addEventListener?.('change', syncFromWindow);
}

ensureGlobalListeners();

function subscribe(listener: () => void) {
  ensureGlobalListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): PWAInstallSnapshot {
  return snapshot;
}

export function usePWAInstall() {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const promptNativeInstall = useCallback(async (): Promise<
    'accepted' | 'dismissed' | 'unavailable'
  > => {
    const promptEvent = state.deferredPrompt ?? window.__mealoInstallPrompt ?? null;
    if (!promptEvent) return 'unavailable';
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        window.__mealoInstallPrompt = null;
        window.__mealoAppInstalled = true;
        emitChange({ deferredPrompt: null, isInstalled: true });
      }
      return outcome;
    } catch {
      window.__mealoInstallPrompt = null;
      emitChange({ deferredPrompt: null });
      return 'unavailable';
    }
  }, [state.deferredPrompt]);

  const dismissBanner = useCallback(() => {
    emitChange({ bannerDismissed: true });
  }, []);

  return {
    canNativeInstall: Boolean(state.deferredPrompt),
    isInstalled: state.isInstalled,
    isIOS: state.isIOS,
    isInIframe: state.isInIframe,
    bannerDismissed: state.bannerDismissed,
    dismissBanner,
    promptNativeInstall,
  };
}
