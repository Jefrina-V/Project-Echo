import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Github } from 'lucide-react';
import { EchoButton } from './EchoUI';

interface GitHubOAuthButtonProps {
  label?: string;
  onSuccess: () => void;
  onError?: (msg: string) => void;
  variant?: 'primary' | 'secondary' | 'mint' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const PREPARED_URL_MAX_AGE_MS = 8 * 60 * 1000; // Refresh before 10-min server state TTL
const FALLBACK_POLL_TIMEOUT_MS = 3 * 60 * 1000;

export function GitHubOAuthButton({
  label = 'Continue with GitHub',
  onSuccess,
  onError,
  variant = 'ghost',
  size = 'md',
  className = '',
}: GitHubOAuthButtonProps) {
  const [connecting, setConnecting] = useState(false);
  const [blockedUrl, setBlockedUrl] = useState<string | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const preparedUrlRef = useRef<{ url: string; fetchedAt: number } | null>(null);
  const isMountedRef = useRef(true);
  const prefetchingRef = useRef(false);
  const waitingForTabRef = useRef(false);
  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);

  onSuccessRef.current = onSuccess;
  onErrorRef.current = onError;

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const prefetchAuthUrl = useCallback(async () => {
    if (prefetchingRef.current || popupRef.current || waitingForTabRef.current) return;
    prefetchingRef.current = true;
    try {
      const statusRes = await fetch('/api/auth/github/status', { credentials: 'include' });
      if (!statusRes.ok) return;
      const status = (await statusRes.json()) as { configured?: boolean; oauthConnected?: boolean };
      if (!status.configured || status.oauthConnected) return;
      if (popupRef.current || waitingForTabRef.current) return;

      const urlRes = await fetch('/api/auth/github/url', { credentials: 'include' });
      if (!urlRes.ok) return;
      const data = (await urlRes.json()) as { url?: string };
      if (data.url && isMountedRef.current && !popupRef.current && !waitingForTabRef.current) {
        preparedUrlRef.current = { url: data.url, fetchedAt: Date.now() };
      }
    } catch {
      // Fall back to fetching on click
    } finally {
      prefetchingRef.current = false;
    }
  }, []);

  const checkOAuthConnected = useCallback(async (): Promise<boolean> => {
    try {
      const statusRes = await fetch('/api/auth/github/status', { credentials: 'include' });
      if (!statusRes.ok) return false;
      const st = (await statusRes.json()) as { oauthConnected?: boolean };
      return Boolean(st.oauthConnected);
    } catch {
      return false;
    }
  }, []);

  const startPopupPolling = useCallback(
    (popup: Window) => {
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        if (!isMountedRef.current) return;
        setConnecting(false);
        const connected = await checkOAuthConnected();
        if (!isMountedRef.current) return;
        if (connected) {
          setBlockedUrl(null);
          onSuccessRef.current();
        } else {
          void prefetchAuthUrl();
        }
      }, 500);
    },
    [checkOAuthConnected, prefetchAuthUrl, stopPolling]
  );

  const startTabPolling = useCallback(() => {
    stopPolling();
    waitingForTabRef.current = true;
    const startedAt = Date.now();
    pollTimerRef.current = window.setInterval(async () => {
      if (Date.now() - startedAt > FALLBACK_POLL_TIMEOUT_MS) {
        stopPolling();
        waitingForTabRef.current = false;
        if (isMountedRef.current) {
          setConnecting(false);
          void prefetchAuthUrl();
        }
        return;
      }
      const connected = await checkOAuthConnected();
      if (connected) {
        stopPolling();
        waitingForTabRef.current = false;
        if (isMountedRef.current) {
          setConnecting(false);
          setBlockedUrl(null);
          onSuccessRef.current();
        }
      }
    }, 1500);
  }, [checkOAuthConnected, prefetchAuthUrl, stopPolling]);

  useEffect(() => {
    isMountedRef.current = true;
    void prefetchAuthUrl();

    const handleMessage = (event: MessageEvent) => {
      // Strict exact same-origin check (never trust wildcards)
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        waitingForTabRef.current = false;
        setConnecting(false);
        setBlockedUrl(null);
        onSuccessRef.current();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        waitingForTabRef.current = false;
        setConnecting(false);
        onErrorRef.current?.(
          typeof event.data?.error === 'string' ? event.data.error : 'GitHub authentication failed.'
        );
        void prefetchAuthUrl();
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      isMountedRef.current = false;
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [prefetchAuthUrl, stopPolling]);

  const openProviderPopup = (url: string) => {
    // Open GitHub's authorize URL directly in the popup
    const popup = window.open(url, 'oauth_popup', 'width=600,height=700');
    if (!popup) {
      setConnecting(false);
      setBlockedUrl(url);
      onErrorRef.current?.(
        'Popups were blocked by your browser. Use the "Open GitHub in new tab" link below, or allow popups for this site.'
      );
      return;
    }
    setBlockedUrl(null);
    setConnecting(true);
    popupRef.current = popup;
    startPopupPolling(popup);
  };

  const handleClick = async () => {
    if (connecting) return;

    // Fast path: use prefetched URL synchronously inside the click handler so
    // browsers keep transient user activation and do not block the popup.
    const prepared = preparedUrlRef.current;
    if (prepared && Date.now() - prepared.fetchedAt < PREPARED_URL_MAX_AGE_MS) {
      preparedUrlRef.current = null; // Single-use CSRF state
      openProviderPopup(prepared.url);
      return;
    }

    setConnecting(true);
    setBlockedUrl(null);
    try {
      const response = await fetch('/api/auth/github/url', { credentials: 'include' });
      const data = (await response.json()) as { url?: string; error?: string };
      if (!response.ok || !data.url) {
        setConnecting(false);
        onErrorRef.current?.(
          data.error ||
            'GitHub OAuth is not configured yet. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in Settings > Secrets.'
        );
        return;
      }
      openProviderPopup(data.url);
    } catch {
      setConnecting(false);
      onErrorRef.current?.('Unable to initiate GitHub OAuth flow.');
    }
  };

  return (
    <div className="space-y-2 w-full">
      <EchoButton
        type="button"
        variant={variant}
        size={size}
        disabled={connecting}
        onClick={handleClick}
        className={className}
      >
        <Github className="w-4 h-4" />
        {connecting ? 'Waiting for GitHub...' : label}
      </EchoButton>

      {blockedUrl && (
        <a
          href={blockedUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => {
            setConnecting(true);
            startTabPolling();
          }}
          className="echo-btn w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold bg-[var(--tint-sky)] text-[var(--echo-text)]"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Open GitHub in new tab
        </a>
      )}
    </div>
  );
}
