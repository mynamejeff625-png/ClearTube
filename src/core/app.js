// ─────────────────────────────────────────────────────────────
// CORE: the app "engine". Modules plug into this.
// Every module looks like:
//   ClearTube.register({
//     id: 'my-module',              // unique name, used in config.js
//     name: 'Human readable name',
//     setup(ctx) { ... }            // runs once when the page loads
//   });
// ctx gives each module shared tools: config, log, addStyle, onTick.
// ─────────────────────────────────────────────────────────────

const ClearTube = (() => {
  const modules = [];
  const tickers = [];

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
        mod.setup({ config: CONFIG, log, addStyle, onTick });
        log('loaded:', mod.id);
      } catch (err) {
        // One broken module never takes down the others
        console.error('[ClearTube] module crashed:', mod.id, err);
      }
    }

    setInterval(() => {
      for (const fn of tickers) {
        try { fn(); } catch (err) { console.error('[ClearTube] tick error', err); }
      }
    }, CONFIG.tickMs);
  }

  return { register, start, modules };
})();
