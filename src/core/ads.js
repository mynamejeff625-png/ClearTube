// ─────────────────────────────────────────────────────────────
// CORE: ad detection, shared by every module.
//
// RULE: only say "ad" on a sign that exists ONLY while an ad plays.
// Lesson from v1.0.2: `.ad-created` stays on the player AFTER ads
// end, so it made ClearTube attack the real video. Never use
// "ad module exists" signs here — only "ad is playing now" signs.
// ─────────────────────────────────────────────────────────────

const Ads = {
  PLAYER: '.html5-video-player',

  // Classes the player has ONLY while an ad is playing
  PLAYING_CLASSES: ['ad-showing', 'ad-interrupting'],

  // On-screen ad UI. Counts only when actually visible.
  OVERLAY_SIGNS: [
    '.ytp-ad-player-overlay',
    '.ytp-ad-player-overlay-layout',
    '.ytp-ad-preview-container',
    '.ytp-ad-badge',
    '.ytp-ad-simple-ad-badge',
    '.ytp-visit-advertiser-link',
    'ytm-ad-player-overlay',
    '[class*="ad-player-overlay"]',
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

  // Anything longer than this needs TWO signs before we touch it.
  // Protects long real videos (songs, mixes, podcasts) from mistakes.
  LONG_VIDEO_SECONDS: 20 * 60,

  isVisible(el) {
    return !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
  },

  player() {
    return document.querySelector(this.PLAYER);
  },

  playerSign() {
    const p = this.player();
    if (!p) return null;
    const cls = this.PLAYING_CLASSES.find((c) => p.classList.contains(c));
    return cls ? 'player .' + cls : null;
  },

  overlaySign() {
    for (const sel of this.OVERLAY_SIGNS) {
      for (const el of document.querySelectorAll(sel)) {
        if (this.isVisible(el)) return 'overlay ' + sel;
      }
    }
    const skip = this.skipButton();
    return skip ? 'skip button visible' : null;
  },

  // { reason, strong } if an ad is playing, else null.
  // strong = two independent signs agree.
  detect() {
    const a = this.playerSign();
    const b = this.overlaySign();
    if (!a && !b) return null;
    return { reason: [a, b].filter(Boolean).join(' + '), strong: !!(a && b) };
  },

  video() {
    const p = this.player();
    return (p && p.querySelector('video')) || document.querySelector('video');
  },

  // Skip button even if YouTube hasn't shown it yet (for early taps)
  skipButtonAny() {
    return document.querySelector(this.SKIP_BUTTONS.join(', '));
  },

  skipButton() {
    for (const el of document.querySelectorAll(this.SKIP_BUTTONS.join(', '))) {
      if (this.isVisible(el)) return el;
    }
    return null;
  },
};
