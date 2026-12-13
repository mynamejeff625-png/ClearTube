// ─────────────────────────────────────────────────────────────
// CORE: ad detection, shared by every module.
// YouTube's phone site and desktop site name things differently,
// so we check several "signs" and say an ad is playing if ANY match.
// When YouTube renames something, add the new name here.
// ─────────────────────────────────────────────────────────────

const Ads = {
  // The player gets one of these classes while an ad plays
  PLAYER_SIGNS: [
    '.ad-showing',
    '.ad-interrupting',
    '.ad-created',
  ],

  // Things that only exist on screen while a video ad plays
  OVERLAY_SIGNS: [
    '.ytp-ad-player-overlay',
    '.ytp-ad-player-overlay-layout',
    '.ytp-ad-text',
    '.ytp-ad-preview-container',
    '.ytp-ad-badge',
    '.ytp-ad-simple-ad-badge',
    '.ytp-visit-advertiser-link',
    '.ytm-ad-badge',
    'ytm-ad-player-overlay',
    '[class*="ad-player-overlay"]',
    '[class*="visit-advertiser"]',
  ],

  SKIP_BUTTONS: [
    '.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-skip-ad-button',
    '.ytm-skip-ad-button',
    'button[class*="skip-ad"]',
    'button[class*="ad-skip"]',
    '[id^="skip-button"] button',
  ],

  // Returns a short reason string if an ad is playing, else null
  detect() {
    for (const sel of this.PLAYER_SIGNS) {
      const el = document.querySelector(sel);
      if (el && el.querySelector('video')) return 'player ' + sel;
    }
    for (const sel of this.OVERLAY_SIGNS) {
      const el = document.querySelector(sel);
      if (el && el.offsetParent !== null) return 'overlay ' + sel;
    }
    for (const sel of this.OVERLAY_SIGNS) {
      if (document.querySelector(sel)) return 'overlay(hidden?) ' + sel;
    }
    return null;
  },

  // The main video element (phone site has one, desktop may have more)
  video() {
    for (const sel of this.PLAYER_SIGNS) {
      const v = document.querySelector(sel + ' video');
      if (v) return v;
    }
    return document.querySelector('#player video, .html5-video-player video, video');
  },

  skipButton() {
    return document.querySelector(this.SKIP_BUTTONS.join(', '));
  },
};
