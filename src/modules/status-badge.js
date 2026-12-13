// MODULE: status-badge
// Small pill in the bottom-left corner:
//   🟢 CT 1.0.1  = ClearTube is running (number = ads skipped)
// Tap it to open a report of what ClearTube saw. "Copy report"
// copies it so you can paste it into a chat for debugging.
// No pill at all = the script isn't running (check Userscripts).

ClearTube.register({
  id: 'status-badge',
  name: 'Status badge + report',

  setup({ addStyle, onTick, state }) {
    addStyle(`
      #ct-badge { position: fixed; left: 10px; bottom: 90px; z-index: 2147483647;
        background: rgba(20,20,20,.85); color: #fff; font: 600 12px -apple-system, system-ui, sans-serif;
        padding: 6px 10px; border-radius: 999px; border: 1px solid #3a3a3a; }
      #ct-panel { position: fixed; left: 10px; right: 10px; bottom: 130px; max-height: 60vh; overflow: auto;
        z-index: 2147483647; background: #161616; color: #ddd; border: 1px solid #3a3a3a; border-radius: 14px;
        padding: 12px; font: 12px/1.45 ui-monospace, Menlo, monospace; white-space: pre-wrap; display: none; }
      #ct-panel button { font: 600 13px -apple-system, system-ui, sans-serif; margin: 0 8px 10px 0;
        padding: 8px 12px; border-radius: 10px; border: 0; background: #eee; color: #111; }
    `);

    let badge, panel, text;

    function buildReport() {
      const player = Ads.player();
      const hit = Ads.detect();
      const videos = document.querySelectorAll('video');
      const adNodes = [...document.querySelectorAll('[class*="ad-"], [class*="-ad"], [class*="sponsor"], [class*="Ad"]')]
        .map((el) => el.tagName.toLowerCase() + '.' + String(el.className).trim().split(/\s+/).slice(0, 3).join('.'))
        .filter((v, i, a) => a.indexOf(v) === i)
        .slice(0, 30);
      return [
        `ClearTube v${state.version}`,
        `page: ${location.host}${location.pathname}`,
        `browser: ${navigator.userAgent}`,
        `modules: ${state.loaded.join(', ')}`,
        state.crashed.length ? `CRASHED: ${state.crashed.join(' | ')}` : 'crashed: none',
        `ad now: ${hit ? hit.reason + (hit.strong ? ' (strong)' : ' (weak)') : 'no'}`,
        `ads seen: ${state.adsSeen}, skipped: ${state.adsSkipped}`,
        `this phone's profile (wins/tries): ${state.profile ? ['tap', 'early', 'jump', 'speed'].map((k) => `${k} ${state.profile[k].wins}/${state.profile[k].tries}`).join(' · ') + ` · ads ${state.profile.ads}` : 'n/a'}`,
        `last ads:\n  ${(state.adLog || ['none yet']).join('\n  ')}`,
        `player classes: ${player ? '.' + String(player.className).trim().split(/\s+/).join(' .') : 'NOT FOUND'}`,
        `videos: ${videos.length}` + [...videos].map((v, i) =>
          `\n  #${i} ${v.duration ? v.duration.toFixed(1) + 's' : '?s'} at ${v.currentTime.toFixed(1)} muted=${v.muted} rate=${v.playbackRate}`).join(''),
        `ad-ish elements:\n  ${adNodes.join('\n  ') || 'none'}`,
        `events:\n  ${state.events.join('\n  ')}`,
      ].join('\n');
    }

    function mount() {
      if (badge || !document.body) return;
      badge = document.createElement('div');
      badge.id = 'ct-badge';
      panel = document.createElement('div');
      panel.id = 'ct-panel';
      const copy = document.createElement('button');
      copy.textContent = 'Copy report';
      const close = document.createElement('button');
      close.textContent = 'Close';
      text = document.createElement('div');
      panel.append(copy, close, text);

      badge.addEventListener('click', () => {
        text.textContent = buildReport();
        panel.style.display = panel.style.display === 'block' ? 'none' : 'block';
      });
      close.addEventListener('click', () => { panel.style.display = 'none'; });
      copy.addEventListener('click', async () => {
        const report = buildReport();
        try {
          await navigator.clipboard.writeText(report);
          copy.textContent = 'Copied ✓';
        } catch (e) {
          // Fallback: select the text so you can copy it by hand
          const range = document.createRange();
          range.selectNodeContents(text);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          copy.textContent = 'Select all + copy';
        }
        setTimeout(() => { copy.textContent = 'Copy report'; }, 2000);
      });

      document.body.append(badge, panel);
    }

    onTick(() => {
      mount();
      if (!badge) return;
      if (!badge.isConnected) document.body.append(badge, panel); // YouTube redraws the page sometimes
      const label = `🟢 CT ${state.version} · ${state.adsSkipped}`;
      if (badge.textContent !== label) badge.textContent = label;
      if (panel.style.display === 'block') text.textContent = buildReport();
    });
  },
});
