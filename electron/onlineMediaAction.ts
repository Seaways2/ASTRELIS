import { onlinePlayerSeekScript } from "./onlinePlayerTimeline";

/** Runs in the YouTube Music page: presses its own player controls, or drives its media element. */
export function onlineMediaActionScript(action: string, value?: number) {
  const safeAction = JSON.stringify(action);
  const safeValue = Number.isFinite(value) ? Number(value) : 0;
  return `
        (async () => {
          const action = ${safeAction};
          const mediaElements = Array.from(document.querySelectorAll('video, audio'));
          const findButton = selectors => {
            for (const selector of selectors) {
              const button = document.querySelector(selector);
              if (button) return button;
            }
            return null;
          };
          const selectMedia = () => {
            const elements = Array.from(document.querySelectorAll('video, audio'));
            return document.querySelector('video.video-stream.html5-main-video')
              || elements.find(item => !item.paused && !item.ended && !item.muted)
              || elements.find(item => Number.isFinite(item.currentTime) && item.currentTime > 0)
              || elements.find(item => Number.isFinite(item.duration) && item.duration > 0)
              || elements[elements.length - 1];
          };
          let media = selectMedia();
          const playPauseButton = () => findButton([
            'ytmusic-player-bar #play-pause-button',
            'ytmusic-player-bar .play-pause-button',
            '#play-pause-button',
            'tp-yt-paper-icon-button[title="Play"]',
            'tp-yt-paper-icon-button[aria-label*="Play"]',
            'tp-yt-paper-icon-button[aria-label*="播放"]'
          ]);
          if (action === 'play') {
            if (media && !media.paused && !media.ended) return { ok: true, playing: true };
            const button = playPauseButton();
            if (button) button.click();
            else if (media) await media.play();
            await new Promise(resolve => setTimeout(resolve, 80));
            media = selectMedia();
            if (!media || media.paused || media.ended) {
              // YouTube can replace its media element while handling the player
              // button. Re-select it and explicitly start the replacement.
              media = selectMedia();
              if (media) {
                try { await media.play(); } catch {}
              }
              await new Promise(resolve => setTimeout(resolve, 40));
              media = selectMedia();
            }
            return media && !media.paused && !media.ended
              ? { ok: true, playing: true }
              : { ok: false, error: 'YOUTUBE_PLAY_NOT_CONFIRMED' };
          }
          if (action === 'pause') {
            if (!media) return { ok: false, error: '没有活动媒体' };
            media.pause();
            return { ok: true, playing: false };
          }
          if (action === 'toggle') {
            if (!media) return { ok: false, error: '没有活动媒体' };
            if (media.paused) await media.play(); else media.pause();
            return { ok: true };
          }
          if (action === 'stop') {
            if (!media) return { ok: false, error: '没有活动媒体' };
            for (const item of mediaElements) {
              item.pause();
              if (Number.isFinite(item.duration)) item.currentTime = 0;
            }
            return { ok: true };
          }
          if (action === 'seek') {
            ${onlinePlayerSeekScript(safeValue)}
          }
          const selectors = {
            previous: [
              'ytmusic-player-bar .previous-button', '#previous-button',
              'tp-yt-paper-icon-button[aria-label*="Previous"]', 'tp-yt-paper-icon-button[aria-label*="上一"]'
            ],
            next: [
              'ytmusic-player-bar .next-button', '#next-button',
              'tp-yt-paper-icon-button[aria-label*="Next"]', 'tp-yt-paper-icon-button[aria-label*="下一"]'
            ],
            shuffle: [
              'ytmusic-player-bar .shuffle', '#shuffle',
              'tp-yt-paper-icon-button[aria-label*="Shuffle"]', 'tp-yt-paper-icon-button[aria-label*="随机"]'
            ],
            repeat: [
              'ytmusic-player-bar .repeat', '#repeat',
              'tp-yt-paper-icon-button[aria-label*="Repeat"]', 'tp-yt-paper-icon-button[aria-label*="循环"]'
            ]
          };
          const keywords = {
            previous: ['previous', '上一', 'vorheriger'],
            next: ['next', '下一', 'nächster'],
            shuffle: ['shuffle', '随机', 'zufällig'],
            repeat: ['repeat', '循环', 'wiederholen']
          };
          const fallback = Array.from(document.querySelectorAll('button, tp-yt-paper-icon-button')).find(item => {
            const label = (item.getAttribute('aria-label') || item.getAttribute('title') || '').toLowerCase();
            return (keywords[action] || []).some(keyword => label.includes(keyword));
          });
          const button = findButton(selectors[action] || []) || fallback;
          if (!button) return { ok: false, error: 'YouTube 当前页面没有找到对应控件' };
          button.click();
          return { ok: true };
        })()
      `;
}
