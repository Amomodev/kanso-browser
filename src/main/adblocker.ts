import type { Session } from 'electron';
import { browserStore } from './store';

const BLOCKED_DOMAINS = new Set([
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'google-analytics.com',
  'googletagmanager.com',
  'adservice.google.com',
  'pagead2.googlesyndication.com',
  'connect.facebook.net',
  'analytics.tiktok.com',
  'ads-twitter.com',
  'ads.twitter.com',
  'scorecardresearch.com',
  'quantserve.com',
  'outbrain.com',
  'taboola.com',
  'criteo.com',
  'criteo.net',
  'pubmatic.com',
  'rubiconproject.com',
  'openx.net',
  'adnxs.com',
  'amazon-adsystem.com',
  'moatads.com',
  'hotjar.com',
  'mixpanel.com',
  'segment.io',
  'amplitude.com',
  'clarity.ms',
  'adsrvr.org',
  'casalemedia.com',
  'demdex.net',
  'krxd.net',
  'omtrdc.net',
  'bidswitch.net',
  'sharethrough.com',
  'smartadserver.com',
  'yieldmo.com',
  'zedo.com',
  '2mdn.net',
  'adform.net',
  'adroll.com',
  'applovin.com',
  'chartboost.com',
  'flurry.com',
  'inmobi.com',
  'ironsrc.com',
  'mediavine.com',
  'raptive.com',
  'branch.io',
  'adjust.com',
  'appsflyer.com',
  'bugsnag.com',
  'sentry-cdn.com',
  'mc.yandex.ru',
  'adcolony.com',
  'smaato.net',
]);

const attachedSessions = new WeakSet<Session>();

function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (BLOCKED_DOMAINS.has(host)) return true;
  const parts = host.split('.');
  for (let i = 1; i < parts.length - 1; i++) {
    const parent = parts.slice(i).join('.');
    if (BLOCKED_DOMAINS.has(parent)) return true;
  }
  return false;
}

const YOUTUBE_AD_PATH_FRAGMENTS = [
  '/api/stats/ads',
  '/pagead/',
  '/ptracking',
  '/get_midroll_info',
  '/youtubei/v1/log_event',
];

function isBlockedYouTubeAdRequest(parsed: URL): boolean {
  const host = parsed.hostname.toLowerCase();
  const isYtHost =
    host === 'youtube.com' ||
    host.endsWith('.youtube.com') ||
    host === 'youtube-nocookie.com' ||
    host.endsWith('.youtube-nocookie.com');
  if (!isYtHost) return false;
  const fullPath = `${parsed.pathname}${parsed.search}`;
  if (fullPath.includes('/videoplayback')) return false;
  return YOUTUBE_AD_PATH_FRAGMENTS.some((frag) => fullPath.includes(frag));
}

export function attachAdBlocker(
  ses: Session,
  onBlocked: (webContentsId?: number) => void,
): void {
  if (attachedSessions.has(ses)) return;
  attachedSessions.add(ses);

  ses.webRequest.onBeforeRequest((details, callback) => {
    if (!browserStore.getSettings().adBlockEnabled) {
      callback({ cancel: false });
      return;
    }

    if (details.resourceType === 'mainFrame') {
      callback({ cancel: false });
      return;
    }

    try {
      const parsed = new URL(details.url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        callback({ cancel: false });
        return;
      }
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        callback({ cancel: false });
        return;
      }

      if (isBlockedHost(parsed.hostname) || isBlockedYouTubeAdRequest(parsed)) {
        onBlocked(details.webContentsId);
        callback({ cancel: true });
        return;
      }
    } catch {
      // Ignore malformed URLs
    }

    callback({ cancel: false });
  });
}
