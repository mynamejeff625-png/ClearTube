// MODULE: restore-audio
// After an ad: turn the sound back on and set speed back to normal —
// but only if ClearTube changed it (your own mute is left alone).

ClearTube.register({
  id: 'restore-audio',
  name: 'Restore audio after ads',

  setup({ onTick, report }) {
    onTick(() => {
      if (Ads.detect()) return;
      const video = Ads.video();
      if (!video) return;
      if (video.playbackRate === 16) video.playbackRate = 1;
      if (video.dataset.cleartubeMuted === '1') {
        video.muted = false;
        delete video.dataset.cleartubeMuted;
        report('sound restored');
      }
    });
  },
});
