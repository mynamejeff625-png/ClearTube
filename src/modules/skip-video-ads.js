// MODULE: skip-video-ads
// When the player is showing an ad: mute it, jump to the end,
// and press "Skip" if the button is there.

ClearTube.register({
  id: 'skip-video-ads',
  name: 'Skip video ads',

  AD_PLAYER: '.ad-showing, .ad-interrupting',
  SKIP_BUTTONS: [
    '.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-skip-ad-button',
    '.ytm-skip-ad-button',
    'button[class*="skip-ad"]',
  ],

  setup({ onTick, log }) {
    const skipSelector = this.SKIP_BUTTONS.join(', ');
    const adSelector = this.AD_PLAYER;

    onTick(() => {
      const player = document.querySelector(adSelector);
      if (!player) return;

      const video = player.querySelector('video') || document.querySelector('video');
      if (video) {
        if (!video.muted) {
          video.muted = true;
          video.dataset.cleartubeMuted = '1'; // so restore-audio knows WE muted it
        }
        if (isFinite(video.duration) && video.duration > 0 &&
            video.currentTime < video.duration - 0.1) {
          video.currentTime = video.duration;
          log('skipped a video ad');
        }
      }

      const skipBtn = document.querySelector(skipSelector);
      if (skipBtn) skipBtn.click();
    });
  },
});
