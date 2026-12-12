// MODULE: hide-ad-boxes
// Hides ad banners, promoted videos and feed ads with CSS.
// YouTube renamed something? Add the new name to SELECTORS.

ClearTube.register({
  id: 'hide-ad-boxes',
  name: 'Hide ad boxes',

  SELECTORS: [
    // phone site (m.youtube.com)
    'ytm-promoted-sparkles-web-renderer',
    'ytm-companion-ad-renderer',
    'ytm-promoted-video-renderer',
    'ytm-ad-slot-renderer',
    // desktop site
    'ytd-ad-slot-renderer',
    'ytd-promoted-sparkles-web-renderer',
    'ytd-in-feed-ad-layout-renderer',
    'ytd-banner-promo-renderer',
    'ytd-display-ad-renderer',
    '#player-ads',
    '#masthead-ad',
    // inside the player
    '.ytp-ad-overlay-container',
  ],

  setup({ addStyle, log }) {
    addStyle(this.SELECTORS.join(',\n') + ' { display: none !important; }');
    log('hiding', this.SELECTORS.length, 'ad box types');
  },
});
