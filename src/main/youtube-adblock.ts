export const YOUTUBE_ADBLOCK_CSS = `
ytd-ad-slot-renderer,
ytd-in-feed-ad-layout-renderer,
ytd-banner-promo-renderer,
ytd-promoted-sparkles-web-renderer,
ytd-promoted-sparkles-text-search-renderer,
ytd-display-ad-renderer,
ytd-companion-slot-renderer,
ytd-player-legacy-desktop-watch-ads-renderer,
ytd-action-companion-ad-renderer,
ytd-merch-shelf-renderer,
#masthead-ad,
#player-ads,
.ytp-ad-overlay-container,
.ytp-ad-text-overlay,
.ytp-ad-image-overlay,
.video-ads,
tp-yt-paper-dialog:has(ytd-enforcement-message-view-model) {
  display: none !important;
}
`;

export const YOUTUBE_ADBLOCK_SCRIPT = `
(() => {
  if (window.__kansoYtAdBlock) return;
  window.__kansoYtAdBlock = true;

  const stripAdFields = (obj) => {
    if (!obj || typeof obj !== 'object') return obj;
    delete obj.adPlacements;
    delete obj.playerAds;
    delete obj.adSlots;
    delete obj.adBreakHeartbeatParams;
    if (obj.playerResponse && typeof obj.playerResponse === 'object') {
      stripAdFields(obj.playerResponse);
    }
    return obj;
  };

  try {
    if (window.ytInitialPlayerResponse) {
      stripAdFields(window.ytInitialPlayerResponse);
    }
  } catch {}

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = async function (...args) {
      const res = await origFetch.apply(this, args);
      try {
        const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
        if (reqUrl.includes('/youtubei/v1/player') || reqUrl.includes('/youtubei/v1/next')) {
          const cloned = res.clone();
          const text = await cloned.text();
          if (text && (text.includes('adPlacements') || text.includes('playerAds') || text.includes('adSlots'))) {
            const parsed = JSON.parse(text);
            stripAdFields(parsed);
            const headers = new Headers(res.headers);
            headers.delete('content-length');
            headers.delete('content-encoding');
            return new Response(JSON.stringify(parsed), {
              status: res.status,
              statusText: res.statusText,
              headers,
            });
          }
        }
      } catch {}
      return res;
    };
  }

  let inAdState = false;
  let savedMuted = false;

  const handleAds = () => {
    try {
      if (window.ytInitialPlayerResponse) {
        stripAdFields(window.ytInitialPlayerResponse);
      }

      const enforcement = document.querySelector('ytd-enforcement-message-view-model');
      if (enforcement) {
        const dialog = enforcement.closest('tp-yt-paper-dialog');
        if (dialog) dialog.remove();
        const v = document.querySelector('.html5-video-player video');
        if (v && v.paused) {
          v.play().catch(() => {});
        }
      }

      const player = document.querySelector('.html5-video-player');
      if (!player) return;
      const video = player.querySelector('video');
      const isAd =
        player.classList.contains('ad-showing') ||
        player.classList.contains('ad-interrupting');

      if (isAd) {
        if (!inAdState) {
          inAdState = true;
          savedMuted = video ? Boolean(video.muted) : false;
        }
        if (video) {
          video.muted = true;
          if (Number.isFinite(video.duration) && video.duration > 0) {
            if (video.currentTime < video.duration - 0.1) {
              video.currentTime = video.duration;
            }
          } else {
            video.playbackRate = 16;
          }
        }
        const skipSelectors = [
          '.ytp-skip-ad-button',
          '.ytp-ad-skip-button',
          '.ytp-ad-skip-button-modern',
          '.ytp-ad-skip-button-container button',
        ];
        for (const sel of skipSelectors) {
          const btn = document.querySelector(sel);
          if (btn && typeof btn.click === 'function') {
            btn.click();
          }
        }
      } else if (inAdState) {
        inAdState = false;
        if (video) {
          video.muted = savedMuted;
          if (video.playbackRate !== 1) video.playbackRate = 1;
        }
      }
    } catch {}
  };

  const observer = new MutationObserver(() => handleAds());
  if (document.documentElement) {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
  }
  window.setInterval(handleAds, 250);
  handleAds();
})();
`;
