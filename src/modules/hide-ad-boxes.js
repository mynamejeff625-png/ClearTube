// MODULE: hide-ad-boxes
// Hides ad banners, promoted videos, "Sponsored · Learn more" rows
// and feed ads with CSS. YouTube renamed something? Add it to SELECTORS.

ClearTube.register({
  id: 'hide-ad-boxes',
  name: 'Hide ad boxes',

  SELECTORS: [
    // phone site (m.youtube.com)
    'ytm-promoted-sparkles-web-renderer',
    'ytm-promoted-sparkles-text-search-renderer',
    'ytm-companion-ad-renderer',
    'ytm-companion-slot',
    'ytm-promoted-video-renderer',
    'ytm-ad-slot-renderer',
    'ytm-in-feed-ad-layout-renderer',
    'ytm-display-ad-renderer',
    'ytm-statement-banner-renderer',
    'ytm-item-section-renderer:has(ytm-ad-slot-renderer)',
    'ytm-rich-item-renderer:has(ytm-ad-slot-renderer)',
    '[class*="companion-ad"]',
    'top-landscape-image-layout-view-model',
    'ad-badge-view-model',
    // desktop site
    'ytd-ad-slot-renderer',
    'ytd-promoted-sparkles-web-renderer',
    'ytd-in-feed-ad-layout-renderer',
    'ytd-banner-promo-renderer',
    'ytd-display-ad-renderer',
    'ytd-companion-slot-renderer',
    'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"]',
    '#player-ads',
    '#masthead-ad',
    // inside the player
    '.ytp-ad-overlay-container',
  ],

  setup({ addStyle, report }) {
    // One rule per selector: if a browser doesn't understand one
    // (e.g. :has), only that line is ignored, not the whole list.
    addStyle(this.SELECTORS.map((sel) => `${sel} { display: none !important; }`).join('\n'));
    report(`hiding ${this.SELECTORS.length} ad box types`);
  },
});
