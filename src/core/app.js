// ─────────────────────────────────────────────────────────────
// CORE: the app "engine". Modules plug into this.
// Every module looks like:
//   ClearTube.register({
//     id: 'my-module',              // unique name, used in config.js
//     name: 'Human readable name',
//     setup(ctx) { ... }            // runs once when the page loads
//   });
// ctx gives each module shared tools:
//   config, log, addStyle, onTick, report, state
// ─────────────────────────────────────────────────────────────

const ClearTube = (() => {
  const modules = [];
  const tickers = [];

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
        mod.setup({ config: CONFIG, log, addStyle, onTick, report, state });
        state.loaded.push(mod.id);
      } catch (err) {
        // One broken module never takes down the others
        state.crashed.push(`${mod.id}: ${err.message}`);
        console.error('[ClearTube] module crashed:', mod.id, err);
      }
    }
    report(`started v${VERSION} on ${location.host}`);

    setInterval(() => {
      for (const fn of tickers) {
        try { fn(); } catch (err) { report('tick error: ' + err.message); }
      }
    }, CONFIG.tickMs);
  }

  return { register, start, modules, state };
})();
