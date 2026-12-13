// ─────────────────────────────────────────────────────────────
// CORE: the app "engine". Modules plug into this.
// Every module looks like:
//   ClearTube.register({
//     id: 'my-module',              // unique name, used in config.js
//     name: 'Human readable name',
//     setup(ctx) { ... }            // runs once when the page loads
//   });
// ctx gives each module shared tools:
//   config, log, addStyle, onTick, onFast, report, state
//   onTick = every 300 ms (backup clock)
//   onFast = the INSTANT the page changes (new button, class, video event)
// ─────────────────────────────────────────────────────────────

const ClearTube = (() => {
  const modules = [];
  const tickers = [];
  const fast = [];

  // Shared "black box" so we can see what happened on a real phone
  const state = {
    version: VERSION,
    loadedAt: new Date().toISOString(),
    loaded: [],
    crashed: [],
    adsSeen: 0,
    adsSkipped: 0,
    events: [], // last 25 things that happened
  };

  function report(msg) {
    const line = `${new Date().toLocaleTimeString()}  ${msg}`;
    state.events.push(line);
    if (state.events.length > 25) state.events.shift();
    if (CONFIG.debug) console.log('[ClearTube]', msg);
  }

  const log = (...args) => {
    if (CONFIG.debug) console.log('[ClearTube]', ...args);
  };

  function addStyle(css) {
    const style = document.createElement('style');
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
    return style;
  }

  // One shared timer for every module (cheaper than one timer each)
  function onTick(fn) {
    tickers.push(fn);
  }

  // Runs fn as soon as YouTube changes the page (a few ms, not 300 ms)
  function onFast(fn) {
    fast.push(fn);
  }

  let fastQueued = false;
  function runFast() {
    fastQueued = false;
    for (const fn of fast) {
      try { fn(); } catch (err) { report('fast error: ' + err.message); }
    }
  }
  function queueFast() {
    if (fastQueued) return;
    fastQueued = true;
    // microtask: runs right after YouTube finishes its change
    Promise.resolve().then(runFast);
  }

  function watchPage() {
    const ours = (n) => n && n.nodeType === 1 && (n.id === 'ct-badge' || n.id === 'ct-panel' ||
      (n.closest && n.closest('#ct-badge, #ct-panel')));
    new MutationObserver((list) => {
      for (const m of list) {
        if (!ours(m.target)) { queueFast(); return; }
      }
    }).observe(document.documentElement, {
      subtree: true, childList: true, attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'src', 'disabled'],
    });
    // Video events don't bubble, but capture-phase listeners still see them
    for (const ev of ['loadedmetadata', 'durationchange', 'playing', 'play', 'ended', 'emptied']) {
      document.addEventListener(ev, queueFast, true);
    }
  }

  function register(mod) {
    if (!mod || !mod.id || typeof mod.setup !== 'function') {
      throw new Error('ClearTube: a module needs an id and a setup() function');
    }
    modules.push(mod);
  }

  function start() {
    for (const mod of modules) {
      const enabled = CONFIG.modules[mod.id] !== false; // on unless turned off
      if (!enabled) {
        log('skipped (off in config):', mod.id);
        continue;
      }
      try {
        mod.setup({ config: CONFIG, log, addStyle, onTick, onFast, report, state });
        state.loaded.push(mod.id);
      } catch (err) {
        // One broken module never takes down the others
        state.crashed.push(`${mod.id}: ${err.message}`);
        console.error('[ClearTube] module crashed:', mod.id, err);
      }
    }
    report(`started v${VERSION} on ${location.host}`);

    try { watchPage(); } catch (err) { report('watch failed: ' + err.message); }

    setInterval(() => {
      for (const fn of tickers) {
        try { fn(); } catch (err) { report('tick error: ' + err.message); }
      }
    }, CONFIG.tickMs);
  }

  return { register, start, modules, state };
})();
