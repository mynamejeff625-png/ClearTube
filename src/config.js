// ─────────────────────────────────────────────────────────────
// CONFIG: the control panel. Flip things on/off here.
// ─────────────────────────────────────────────────────────────

const CONFIG = {
  debug: false,   // true = print what's happening to the browser console
  tickMs: 300,    // how often (ms) modules check the page

  // Turn any module off by setting it to false
  modules: {
    'hide-ad-boxes': true,
    'skip-video-ads': true,
    'restore-audio': true,
    'status-badge': true,   // the 🟢 pill; set false to hide it
  },
};
