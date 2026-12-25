// Both languages of the landing page video need every file, and captions must stay in order.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const file = name => new URL('../site/video/' + name, import.meta.url);
const seconds = text => text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);

for (const lang of ['en', 'pt']) test(`the ${lang} video has a poster and ordered captions`, () => {
  assert.ok(fs.statSync(file(`pencilwright-${lang}.mp4`)).size < 5e6, 'keep the video light');
  assert.ok(fs.existsSync(file(`poster-${lang}.jpg`)));
  let last = 0;
  const cues = [...fs.readFileSync(file(`captions-${lang}.vtt`), 'utf8').matchAll(/(\S+) --> (\S+)/g)];
  assert.ok(cues.length > 10);
  for (const [line, start, end] of cues) {
    assert.ok(seconds(start) >= last && seconds(end) - seconds(start) > .5, line);
    last = seconds(end);
  }
});
