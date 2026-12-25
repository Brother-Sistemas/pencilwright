const button = document.getElementById('copy');
button.addEventListener('click', async () => {
  const command = document.getElementById('command');
  try {
    await navigator.clipboard.writeText(command.textContent);
    button.textContent = 'Copied';
  } catch {
    getSelection().selectAllChildren(command);
    button.textContent = 'Press Ctrl+C';
  }
  setTimeout(() => { button.textContent = 'Copy'; }, 2000);
});

// One player, two languages. It opens in the visitor's language and only downloads the video on play.
const film = document.getElementById('film'), langs = document.querySelector('.langs');
const pick = lang => {
  for (const b of langs.children) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
  if (film.getAttribute('src') === `video/pencilwright-${lang}.mp4`) return;
  const playing = !film.paused, captions = film.textTracks[0]?.mode === 'showing';
  const track = document.createElement('track');
  Object.assign(track, { kind: 'captions', srclang: lang, label: lang === 'pt' ? 'Português' : 'English', src: `video/captions-${lang}.vtt` });
  film.querySelector('track').replaceWith(track);
  film.poster = `video/poster-${lang}.jpg`;
  film.src = `video/pencilwright-${lang}.mp4`;
  if (captions) track.track.mode = 'showing';
  if (playing) film.play().catch(() => {});
};
langs.addEventListener('click', event => { if (event.target.dataset.lang) pick(event.target.dataset.lang); });
langs.hidden = false;
pick(/^pt\b/i.test(navigator.language) ? 'pt' : 'en');
