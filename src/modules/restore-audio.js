// MODULE: restore-audio
// Turns the sound back on after an ad — but only if ClearTube
// was the one that muted it (your own mute is left alone).

ClearTube.register({
  id: 'restore-audio',
  name: 'Restore audio after ads',

  setup({ onTick, log }) {
    onTick(() => {
      if (document.querySelector('.ad-showing, .ad-interrupting')) return;
      const video = document.querySelector('video');
      if (video && video.dataset.cleartubeMuted === '1') {
        video.muted = false;
        delete video.dataset.cleartubeMuted;
        log('sound restored');
      }
    });
  },
});
