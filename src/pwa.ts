export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

interface WebkitDocument extends Document {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface WebkitElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

interface StandaloneNavigator extends Navigator {
  standalone?: boolean;
}

interface ScreenOrientationWithLock extends ScreenOrientation {
  lock?: (orientation: 'landscape' | 'landscape-primary' | 'landscape-secondary' | 'any') => Promise<void>;
}

export type FullscreenResult = 'entered' | 'exited' | 'ios_guide' | 'unsupported';
export type InstallResult = 'accepted' | 'dismissed' | 'ios_guide' | 'unavailable';

/**
 * Coordinates fullscreen switching, Android/iOS PWA installability,
 * network-first Service Worker registration, and screen wake lock while sailing.
 */
export class PwaManager {
  private deferredPrompt: BeforeInstallPromptEvent | null = null;
  private wakeLockSentinel: WakeLockSentinel | null = null;
  private wakeLockDesired = false;
  private readonly fullscreenListeners: ((active: boolean) => void)[] = [];
  private readonly installListeners: ((available: boolean) => void)[] = [];

  constructor() {
    const emitFs = () => {
      const active = this.isFullscreen();
      for (const cb of this.fullscreenListeners) cb(active);
    };
    document.addEventListener('fullscreenchange', emitFs);
    document.addEventListener('webkitfullscreenchange', emitFs);

    window.addEventListener('beforeinstallprompt', (e: Event) => {
      e.preventDefault();
      this.deferredPrompt = e as BeforeInstallPromptEvent;
      this.emitInstallAvailability();
    });

    window.addEventListener('appinstalled', () => {
      this.deferredPrompt = null;
      this.emitInstallAvailability();
    });

    const displayQuery = window.matchMedia?.('(display-mode: standalone)');
    displayQuery?.addEventListener?.('change', () => this.emitInstallAvailability());

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.wakeLockDesired) {
        void this.acquireWakeLock();
      }
    });
  }

  public registerServiceWorker(): void {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
        // Ignore registration issues in restricted embedded browsers
      });
    });
  }

  public isStandalonePwa(): boolean {
    const nav = navigator as StandaloneNavigator;
    return (
      nav.standalone === true ||
      Boolean(window.matchMedia?.('(display-mode: fullscreen)').matches) ||
      Boolean(window.matchMedia?.('(display-mode: standalone)').matches)
    );
  }

  public isIosSafari(): boolean {
    const ua = navigator.userAgent || '';
    const isAppleTouchMac =
      navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
    const isIosDevice = /iPad|iPhone|iPod/.test(ua) || isAppleTouchMac;
    if (!isIosDevice) return false;
    // Exclude non-Safari embedded/alt iOS browsers that cannot add to Home Screen natively
    const isNonSafariIos = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
    return !isNonSafariIos;
  }

  public canUseFullscreen(): boolean {
    const doc = document as WebkitDocument;
    const root = document.documentElement as WebkitElement;
    const enabled = Boolean(doc.fullscreenEnabled ?? doc.webkitFullscreenEnabled ?? true);
    const hasMethod =
      typeof root.requestFullscreen === 'function' ||
      typeof root.webkitRequestFullscreen === 'function';
    return enabled && hasMethod && !this.isIosSafari();
  }

  public isFullscreen(): boolean {
    const doc = document as WebkitDocument;
    return Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);
  }

  public async toggleFullscreen(): Promise<FullscreenResult> {
    const doc = document as WebkitDocument;
    if (this.isFullscreen()) {
      try {
        if (typeof doc.exitFullscreen === 'function') {
          await doc.exitFullscreen();
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          await doc.webkitExitFullscreen();
        }
      } catch {
        // Ignore browser exit rejection
      }
      try {
        (screen.orientation as ScreenOrientationWithLock | undefined)?.unlock?.();
      } catch {
        // Orientation unlock not supported everywhere
      }
      return 'exited';
    }

    if (!this.canUseFullscreen()) {
      return this.isIosSafari() ? 'ios_guide' : 'unsupported';
    }

    const root = document.documentElement as WebkitElement;
    try {
      if (typeof root.requestFullscreen === 'function') {
        try {
          await root.requestFullscreen({ navigationUI: 'hide' });
        } catch {
          await root.requestFullscreen();
        }
      } else if (typeof root.webkitRequestFullscreen === 'function') {
        await root.webkitRequestFullscreen();
      } else {
        return 'unsupported';
      }
    } catch {
      return this.isIosSafari() ? 'ios_guide' : 'unsupported';
    }

    if (window.matchMedia?.('(pointer: coarse)').matches || (navigator.maxTouchPoints ?? 0) > 0) {
      try {
        await (screen.orientation as ScreenOrientationWithLock | undefined)?.lock?.('landscape');
      } catch {
        // Best-effort landscape lock
      }
    }

    return 'entered';
  }

  public onFullscreenChange(cb: (active: boolean) => void): void {
    this.fullscreenListeners.push(cb);
  }

  public shouldShowInstallButton(): boolean {
    if (this.isStandalonePwa()) return false;
    return this.deferredPrompt !== null || this.isIosSafari();
  }

  public onInstallAvailabilityChange(cb: (available: boolean) => void): void {
    this.installListeners.push(cb);
  }

  public async promptInstall(): Promise<InstallResult> {
    if (this.deferredPrompt) {
      const promptEv = this.deferredPrompt;
      this.deferredPrompt = null;
      this.emitInstallAvailability();
      try {
        await promptEv.prompt();
        const choice = await promptEv.userChoice;
        return choice.outcome === 'accepted' ? 'accepted' : 'dismissed';
      } catch {
        return 'unavailable';
      }
    }
    if (this.isIosSafari() && !this.isStandalonePwa()) {
      return 'ios_guide';
    }
    return 'unavailable';
  }

  public setWakeLockActive(active: boolean): void {
    this.wakeLockDesired = active;
    if (active) {
      void this.acquireWakeLock();
    } else {
      void this.releaseWakeLock();
    }
  }

  private emitInstallAvailability(): void {
    const show = this.shouldShowInstallButton();
    for (const cb of this.installListeners) cb(show);
  }

  private async acquireWakeLock(): Promise<void> {
    if (this.wakeLockSentinel || !this.wakeLockDesired) return;
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      if (!this.wakeLockDesired) {
        await sentinel.release();
        return;
      }
      sentinel.addEventListener('release', () => {
        if (this.wakeLockSentinel === sentinel) {
          this.wakeLockSentinel = null;
        }
      });
      this.wakeLockSentinel = sentinel;
    } catch {
      // Battery saver or browser policy denied wake lock
    }
  }

  private async releaseWakeLock(): Promise<void> {
    const sentinel = this.wakeLockSentinel;
    this.wakeLockSentinel = null;
    if (!sentinel) return;
    try {
      await sentinel.release();
    } catch {
      // Ignore already released sentinel
    }
  }
}
