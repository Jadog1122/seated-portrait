'use strict';

const view = document.querySelector('#view');
const water = document.querySelector('#water');
const song = document.querySelector('#song');
const button = document.querySelector('#headphones');
const label = document.querySelector('#action');
const message = document.querySelector('#message');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const requestedStart = Number(new URLSearchParams(location.search).get('t'));
let firstListenAt = requestedStart > 0 && requestedStart < portraitScore.end ? requestedStart : null;
if (firstListenAt !== null) {
  song.preload = 'metadata';
  document.querySelector('#work-title').hidden = true;
}

let pageDormant = false;
const inactive = () => document.hidden || pageDormant;
let visualGeneration = 0;
let reverseActive = false;

function renderFirstFrame(generation) {
  const shown = () => {
    if (generation === visualGeneration && !reduced.matches && !inactive()) water.classList.add('ready');
  };
  if (water.requestVideoFrameCallback) water.requestVideoFrameCallback(shown);
  else if (water.readyState >= 2) shown();
  else water.addEventListener('loadeddata', shown, { once: true });
}

function syncPicture() {
  const generation = ++visualGeneration;
  if (inactive() || reduced.matches || reverseActive) {
    water.pause();
    if (reduced.matches) water.classList.remove('ready');
    return;
  }
  if (water.dataset.movie) {
    if (!water.getAttribute('src')) water.src = water.dataset.movie;
    water.play().then(() => renderFirstFrame(generation)).catch(() => {
      if (generation === visualGeneration) water.classList.remove('ready');
    });
  }
}

let sound;
let songLevel;
let muffle;
let environmentLoading;
let on = false;
let finishedListening = false;
let interacted = false;
let restoreAmbient = false;
let mixRevision = 0;
let pauseSongTimer;
const envelopes = new WeakMap();
const stemLevels = new Map();

function fade(parameter, target, seconds) {
  const now = sound.currentTime;
  const previous = envelopes.get(parameter);
  let current = parameter.value;
  if (previous?.to === target) return;
  if (previous && now < previous.end) {
    const factor = Math.max(0, (now - previous.start) / (previous.end - previous.start));
    current = previous.from + (previous.to - previous.from) * factor;
  }
  parameter.cancelScheduledValues(now);
  parameter.setValueAtTime(current, now);
  parameter.linearRampToValueAtTime(target, now + seconds);
  envelopes.set(parameter, { start: now, end: now + seconds, from: current, to: target });
}

const layers = [
  { name: 'river', pan: -.12, gain: 1.25, enter: 0, settle: .86, atEnd: .9 },
  { name: 'wind', pan: .26, gain: 1.25, enter: .14, settle: .95, atEnd: .84 },
  { name: 'traffic', pan: -.56, gain: .94, enter: .32, settle: 1, atEnd: .68 },
  { name: 'bell', pan: .78, gain: .94, enter: .40, settle: 1, atEnd: .82 }
];

function easedBetween(at, start, end) {
  const fraction = Math.max(0, Math.min(1, (at - start) / (end - start)));
  return fraction * fraction * (3 - 2 * fraction);
}

function returningAt(time) {
  return (time - portraitScore.returnStart) / (portraitScore.end - portraitScore.returnStart);
}

function stemGain(layer, returning) {
  if (returning === null) return layer.gain;
  const progress = easedBetween(returning, layer.enter, layer.settle);
  return layer.gain * (.26 + (layer.atEnd - .26) * progress);
}

async function loadEnvironment() {
  const stems = await Promise.all(layers.map(async layer => {
    const response = await fetch('media/' + layer.name + '.m4a');
    if (!response.ok) throw new Error('Ambient track unavailable');
    return { ...layer, buffer: await sound.decodeAudioData(await response.arrayBuffer()) };
  }));
  const start = sound.currentTime + .03;
  const returning = on && !finishedListening ? returningAt(song.currentTime) : null;
  for (const layer of stems) {
    const source = sound.createBufferSource();
    source.buffer = layer.buffer;
    source.loop = true;
    source.loopEnd = Math.min(48, layer.buffer.duration);
    const volume = sound.createGain();
    volume.gain.value = stemGain(layer, returning);
    stemLevels.set(layer.name, volume.gain);
    const position = sound.createStereoPanner();
    position.pan.value = layer.pan;
    source.connect(volume).connect(position).connect(muffle);
    source.start(start);
  }
}

function prepareSound() {
  if (!sound) {
    sound = new AudioContext({ latencyHint: 'playback' });
    muffle = sound.createBiquadFilter();
    muffle.type = 'lowpass';
    muffle.frequency.value = 19000;
    muffle.Q.value = .5;
    muffle.connect(sound.destination);
    songLevel = sound.createGain();
    songLevel.gain.value = 0;
    sound.createMediaElementSource(song).connect(songLevel).connect(sound.destination);
  }
  if (!environmentLoading) {
    environmentLoading = loadEnvironment().catch(() => {
      environmentLoading = null;
      message.textContent = '现场声音暂时未能加载。';
    });
  }
}

function showHeadphones(active, feedback = '') {
  on = active;
  button.dataset.on = String(on);
  if (window.portraitReady) syncCoda();
  label.textContent = feedback || (on ? '摘下耳机' : '戴上耳机');
  message.textContent = feedback || (on ? '已戴上耳机' : '已摘下耳机');
}

function mixEnvironment(active, seconds) {
  const returning = active ? returningAt(song.currentTime) : null;
  for (const layer of layers) {
    const level = stemLevels.get(layer.name);
    if (level) fade(level, stemGain(layer, returning), seconds);
  }
  const brightness = active ? 3600 + 12400 * easedBetween(returning, .02, 1) : 19000;
  fade(muffle.frequency, brightness, seconds);
}

function mix(active) {
  fade(songLevel.gain, active ? .47 : 0, active ? 1.3 : .52);
  mixEnvironment(active, active ? 1.5 : finishedListening ? 2.1 : .85);
}

function tryPlaying(revision) {
  if (finishedListening || song.ended) return Promise.resolve();
  // Call play and resume in the activating gesture on browsers that gate audible media.
  if (song.error) song.load();
  if (firstListenAt !== null) song.currentTime = firstListenAt;
  return Promise.all([sound.resume(), song.play()]).then(() => {
    firstListenAt = null;
  }).catch(() => {
    if (revision !== mixRevision || inactive() || !on) return;
    song.pause();
    mix(false);
    showHeadphones(false, '重试戴耳机');
  });
}

button.addEventListener('click', () => {
  interacted = true;
  const revision = ++mixRevision;
  clearTimeout(pauseSongTimer);
  try { prepareSound(); } catch { showHeadphones(false, '重试戴耳机'); return; }
  if (on) {
    showHeadphones(false);
    mix(false);
    // Finish the audible release, then freeze the playhead exactly where listening stopped.
    pauseSongTimer = setTimeout(() => { if (!on && revision === mixRevision) song.pause(); }, 550);
  } else {
    if (finishedListening || song.ended) {
      song.currentTime = 0;
      finishedListening = false;
    }
    showHeadphones(true);
    mix(true);
    tryPlaying(revision);
    window.seatLook?.requestOrientation();
  }
  if (!document.hidden && !reduced.matches && !reverseActive && water.paused && water.dataset.movie) syncPicture();
});

function syncPage() {
  syncPicture();
  clearTimeout(pauseSongTimer);
  mixRevision += 1;
  if (inactive()) {
    if (sound?.state === 'running') restoreAmbient = true;
    song.pause();
    if (sound && sound.state !== 'closed') sound.suspend().catch(() => {});
  } else if (sound && (interacted || restoreAmbient)) {
    if (on && !finishedListening && !song.ended) tryPlaying(mixRevision);
    else sound.resume().catch(() => {});
  }
  if (window.portraitReady) syncCoda();
}

for (const event of ['playing', 'seeked', 'timeupdate']) {
  song.addEventListener(event, () => {
    if (on && !finishedListening && !inactive() && !song.paused && song.currentTime >= portraitScore.returnStart) {
      mixEnvironment(true, .34);
    }
  });
}

song.addEventListener('ended', () => {
  finishedListening = true;
  if (sound) mix(false);
  if (on) message.textContent = '乐曲已结束。耳机仍戴着，河岸的声音继续。';
  if (window.portraitReady) syncCoda();
});
document.addEventListener('visibilitychange', syncPage);
function hibernate() { pageDormant = true; syncPage(); }
function wake() { pageDormant = false; syncPage(); }
window.addEventListener('pagehide', hibernate);
window.addEventListener('pageshow', wake);
document.addEventListener('freeze', hibernate);
document.addEventListener('resume', wake);
reduced.addEventListener('change', () => { syncPicture(); if (window.portraitReady) syncCoda(); });
water.addEventListener('error', () => water.classList.remove('ready'));
syncPicture();
// A browser that permits unprompted audio can open directly on the river ambience.
// Other browsers leave this context suspended until the headphone gesture.
try { prepareSound(); } catch { /* The button retries inside a user gesture. */ }
