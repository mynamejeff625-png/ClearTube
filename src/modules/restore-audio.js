// MODULE: restore-audio  (the CLEANUP step)
// After an ad: undo ONLY what ClearTube changed — sound, speed —
// and nudge the real video to play if it got stuck paused.
// Your own mute / speed choices are never touched.

ClearTube.register({
  id: 'restore-audio',
  name: 'Clean up after ads',

  setup({ onTick, report }) {
    let nudged = false;

    onTick(() => {
      if (Ads.detect()) { nudged = false; return; }
      const video = Ads.video();
      if (!video) return;

      let cleaned = false;
      if (video.dataset.cleartubeRate === '1') {
        video.playbackRate = 1;
        delete video.dataset.cleartubeRate;
        cleaned = true;
        report('speed restored');
      }
      if (video.dataset.cleartubeMuted === '1') {
        video.muted = false;
        delete video.dataset.cleartubeMuted;
        cleaned = true;
        report('sound restored');
      }

      // Real video stuck paused right after an ad we handled → press play once
      if (cleaned && !nudged && video.paused) {
        nudged = true;
        const p = video.play && video.play();
        if (p && p.catch) p.catch(() => report('play nudge blocked (tap play)'));
        report('nudged video to play');
      }
    });
  },
});
