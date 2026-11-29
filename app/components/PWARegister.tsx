'use client';

import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform?: string;
  }>;
}

export default function PWARegister() {
  const [showInstall, setShowInstall] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    // Register service worker
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => console.log('[UniBus] SW registered:', reg.scope))
        .catch((err) => console.warn('[UniBus] SW registration failed:', err));
    }

    // Capture install prompt
    const handler = (event: Event) => {
      const installEvent =
        event as BeforeInstallPromptEvent;

      installEvent.preventDefault();
      setDeferredPrompt(installEvent);
      setShowInstall(true);
    };
    window.addEventListener('beforeinstallprompt', handler);

    // Hide if already installed
    window.addEventListener('appinstalled', () => setShowInstall(false));

    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  async function install() {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') setShowInstall(false);
    setDeferredPrompt(null);
  }

  if (!showInstall) return null;

  return (
    <div className="fixed bottom-20 left-4 right-4 z-50 sm:left-auto sm:right-4 sm:w-80">
      <div className="bg-indigo-600 text-white rounded-2xl shadow-xl p-4 flex items-center gap-3">
        <div className="text-2xl">🚌</div>
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-sm">Install UniBus</p>
          <p className="text-xs text-indigo-200">Add to home screen for quick access</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setShowInstall(false)}
            className="text-indigo-300 hover:text-white text-xs px-2"
          >
            Later
          </button>
          <button
            onClick={install}
            className="bg-white text-indigo-600 text-xs font-bold px-3 py-1.5 rounded-lg"
          >
            Install
          </button>
        </div>
      </div>
    </div>
  );
}
