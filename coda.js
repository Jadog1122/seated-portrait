'use strict';

// Native video provides the cut. The recording is the only narrative clock.
const memory = document.querySelector('#memory');
const film = document.querySelector('#coda');
const proofs = document.querySelector('#proofs');
const heldFilm = document.querySelector('#held-coda');
const scene = document.querySelector('.scene');
const windows = document.querySelector('#far-windows');
function prelude(time) {
  const light = on && !reduced.matches
    ? .46 * easedBetween(time,146.5,174) * (1 - .40*easedBetween(time,191,212)) * (1 - easedBetween(time,225,237.4))
    : 0;
  const opacity = light.toFixed(3);
  if (windows.style.opacity !== opacity) windows.style.opacity = opacity;
}
const vertical = matchMedia('(max-aspect-ratio: 4/5)');
const riverDescription = scene.getAttribute('aria-label');
let activeShot = -1;
let memoryVisible = false;
let primedStills = false;
let stalledSong = false;
let filmPending = false;
let filmFailed = false;
let frameRequest;
let edgeTimer;
let clockWatch;
let leavingTimer;
let heldFrameTimer;

function warmStills() {
  if (primedStills) return;
  primedStills = true;
  for (const shot of portraitScore.shots) {
    const img = new Image();
    img.alt = '';
    img.decoding = 'async';
    img.style.setProperty('--shot-x', shot.x + '%');
    img.style.setProperty('--shot-y', (shot.y ?? 50) + '%');
    img.src = vertical.matches && shot.mobilePhoto ? shot.mobilePhoto : shot.photo;
    proofs.append(img);
  }
}

// Prefer native range playback. A local Blob supports servers that send whole MP4s.
const filmFiles = new Map();
const retryAfter = new Map();
let download = null;
let attachedPath = '';
let releaseTimer;

function targetFilm() {
  return vertical.matches && portraitScore.mobileMovie ? portraitScore.mobileMovie : portraitScore.movie;
}
function filmIsNeeded() {
  const time = on ? song.currentTime : firstListenAt;
  return time !== null && !finishedListening && !reduced.matches && !inactive()
    && time >= portraitScore.start - 34 && time < portraitScore.end;
}
function detachFilm() {
  film.pause();
  film.classList.remove('synced');
  if (frameRequest && film.cancelVideoFrameCallback) film.cancelVideoFrameCallback(frameRequest);
  frameRequest = 0;
  attachedPath = '';
  delete film.dataset.asset;
  if (film.hasAttribute('src')) { film.removeAttribute('src'); film.load(); }
}
function releaseFilms() {
  clearTimeout(releaseTimer);
  releaseTimer = 0;
  if (download) { download.control.abort(); download = null; }
  releaseHeldFrame();
  detachFilm();
  for (const url of filmFiles.values()) if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  filmFiles.clear();
  retryAfter.clear();
}
function manageMemory() {
  if (filmIsNeeded()) {
    clearTimeout(releaseTimer); releaseTimer = 0;
  } else if (!releaseTimer && (download || filmFiles.size)) {
    const hearingMayResume = !finishedListening && (!on || inactive()) && !reduced.matches;
    releaseTimer = setTimeout(releaseFilms, hearingMayResume ? 120000 : 1400);
  }
}
async function fetchFilm(path) {
  const control = new AbortController();
  const job = { path, control };
  download = job;
  const timeout = setTimeout(() => control.abort(), 70000);
  try {
    const response = await fetch(path, { signal: control.signal, credentials: 'same-origin', headers: {Range: 'bytes=0-0'} });
    // Give WebKit's media process native byte-range access. A blob remains the
    // fallback for static servers that send the complete movie with status 200.
    if (response.status === 206 && /^bytes 0-0\//i.test(response.headers.get('Content-Range') || '')) {
      await response.body?.cancel();
      if (download === job) { filmFiles.set(path, path); retryAfter.delete(path); }
      return;
    }
    if (!response.ok) throw new Error('Coda download unavailable');
    let blob = await response.blob();
    if (blob.size < 1024 || blob.type.includes('text/')) throw new Error('Invalid coda media');
    if (download !== job) return;
    if (blob.type !== 'video/mp4') blob = blob.slice(0, blob.size, 'video/mp4');
    filmFiles.set(path, URL.createObjectURL(blob));
    retryAfter.delete(path);
  } catch {
    if (download === job) retryAfter.set(path, performance.now() + 30000);
  } finally {
    clearTimeout(timeout);
    if (download === job) {
      download = null;
      if (filmIsNeeded()) { warmFilm(); syncCoda(); }
    }
  }
}
function warmFilm() {
  if (!filmIsNeeded()) return;
  const path = targetFilm();
  if (!path) return;
  if (attachedPath && attachedPath !== path) detachFilm();
  if (attachedPath === path) return;
  const file = filmFiles.get(path);
  if (file) {
    filmFailed = false;
    attachedPath = path;
    film.dataset.asset = path;
    film.preload = 'auto';
    film.src = file;
  } else if (!download && (retryAfter.get(path) || 0) <= performance.now()) {
    // Only one network transfer may run at once, including during a resize.
    fetchFilm(path);
  }
}

function shotAt(second) {
  let index = 0;
  while (index + 1 < portraitScore.shots.length && portraitScore.shots[index + 1].at <= second) index++;
  return index;
}

function selectShot(index) {
  const shot = portraitScore.shots[index];
  if (!shot) return;
  if (index === activeShot) {
    if (scene.getAttribute('aria-label') !== shot.description) scene.setAttribute('aria-label', shot.description);
    return;
  }
  if (activeShot >= 0) proofs.children[activeShot]?.classList.remove('current');
  activeShot = index;
  proofs.children[index]?.classList.add('current');
  film.style.setProperty('--shot-x', shot.x + '%');
  film.style.setProperty('--shot-y', (shot.y ?? 50) + '%');
  scene.setAttribute('aria-label', shot.description);
}

function releaseHeldFrame() {
  clearTimeout(heldFrameTimer);
  if (!memory.classList.contains('holding')) return;
  memory.classList.remove('holding');
  heldFilm.width = heldFilm.height = 1;
}

function holdRotatingFrame() {
  if (!memoryVisible || reduced.matches || !film.classList.contains('synced') || film.readyState < 2) return;
  const ctx = heldFilm.getContext('2d');
  if (!ctx || !film.videoWidth) return;
  heldFilm.width = film.videoWidth;
  heldFilm.height = film.videoHeight;
  ctx.drawImage(film, 0, 0);
  memory.classList.add('holding');
  clearTimeout(heldFrameTimer);
  heldFrameTimer = setTimeout(releaseHeldFrame, 1000);
}

function presentSyncedFrame(second) {
  selectShot(shotAt(second));
  film.classList.add('synced');
  memory.classList.remove('matching');
  releaseHeldFrame();
}

function matchScreenToFrame() {
  if (frameRequest || !film.requestVideoFrameCallback || !memoryVisible || reduced.matches) return;
  frameRequest = film.requestVideoFrameCallback((_, frame) => {
    frameRequest = 0;
    if (!memoryVisible || inactive() || reduced.matches) return;
    const wanted = song.currentTime - portraitScore.start;
    if (!film.seeking && Math.abs(frame.mediaTime - wanted) < .32) {
      presentSyncedFrame(frame.mediaTime);
    }
    if (!film.paused) matchScreenToFrame();
  });
}

function alignFilm(second) {
  if (reduced.matches || filmFailed || !film.src) { film.pause(); film.classList.remove('synced'); return; }
  if (song.paused || song.seeking || stalledSong) { film.pause(); return; }
  if (film.paused && !filmPending) {
    filmPending = true;
    film.play().then(() => {
      if (memoryVisible && !inactive() && !reduced.matches) matchScreenToFrame();
      else film.pause();
    }).catch(() => {}).finally(() => { filmPending = false; });
  }
  if (film.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || filmPending || film.seeking) return;
  const wanted = Math.min(second, Number.isFinite(film.duration) ? Math.max(0, film.duration - 1/30) : second);
  const difference = wanted - film.currentTime;
  if (Math.abs(difference) > .25) {
    // One seek completes before the next correction or play attempt.
    film.currentTime = Math.min(wanted + .10, film.duration - 1 / 30);
    return;
  }
  // Keep both clocks running at the recording rate. Repeated tiny rate
  // changes rebuffer AVFoundation and can introduce a quarter-second lag.
  const effective = song.playbackRate;
  if (Math.abs(film.playbackRate - effective) > .002) film.playbackRate = effective;
  if (film.readyState >= 2 && !film.paused && !film.seeking && !filmPending &&
      Math.abs(difference) < .26 && (!film.requestVideoFrameCallback || film.currentTime > 0)) {
    presentSyncedFrame(film.currentTime);
  }
}

function leaveMemory() {
  if (!memoryVisible) return;
  memoryVisible = false;
  reverseActive = false;
  memory.classList.remove('visible');
  releaseHeldFrame();
  scene.setAttribute('aria-label', riverDescription);
  film.pause();
  if (frameRequest && film.cancelVideoFrameCallback) film.cancelVideoFrameCallback(frameRequest);
  frameRequest = 0;
  clearInterval(clockWatch);
  clockWatch = null;
  // Keep the last decoded image on screen while the live river returns underneath.
  leavingTimer = setTimeout(() => {
    if (memoryVisible) return;
    film.classList.remove('synced');
    proofs.children[activeShot]?.classList.remove('current');
    activeShot = -1;
  }, 880);
  syncPicture();
}

function syncCoda() {
  clearTimeout(edgeTimer);
  if (inactive()) {
    manageMemory();
    film.pause();
    clearInterval(clockWatch); clockWatch = null;
    return;
  }
  const time = song.currentTime;
  const score = portraitScore;
  prelude(finishedListening ? 0 : time);
  manageMemory();
  warmFilm();
  if (!on || finishedListening || !score.shots.length || time < score.start || time >= score.end) {
    leaveMemory();
    if (!on || finishedListening || !score.shots.length || song.paused || stalledSong) return;
    const remaining = score.start - time;
    if (remaining < 34 && remaining > 0) warmStills();
    if (remaining > 0 && remaining < 2) edgeTimer = setTimeout(syncCoda, Math.max(15, 1000 * remaining / song.playbackRate));
    return;
  }
  warmStills();
  if (!memoryVisible) {
    clearTimeout(leavingTimer);
    memoryVisible = true;
    reverseActive = true;
    film.classList.remove('synced');
    // Pause the river before the first motion frame of the reverse shot.
    syncPicture();
    memory.classList.add('visible');
  }
  const stillMode = reduced.matches || filmFailed || retryAfter.has(targetFilm());
  if (stillMode) releaseHeldFrame();
  memory.classList.toggle('matching', !stillMode && !film.classList.contains('synced'));
  if (!clockWatch) clockWatch = setInterval(syncCoda, 125);
  const second = time - score.start;
  if (!film.classList.contains('synced') || reduced.matches || song.seeking) selectShot(shotAt(second));
  alignFilm(second);
}

for (const evt of ['timeupdate','playing','seeked','pause','seeking','ratechange','ended']) {
  song.addEventListener(evt, () => {
    if (evt === 'playing' || evt === 'seeked') stalledSong = false;
    syncCoda();
  });
}
song.addEventListener('waiting', () => { stalledSong = true; syncCoda(); });
song.addEventListener('error', () => {
  if (on && !finishedListening) { song.pause(); mix(false); showHeadphones(false, '重试戴耳机'); }
  syncCoda();
});
for (const evt of ['loadedmetadata','loadeddata','canplay','seeked']) film.addEventListener(evt, syncCoda);
film.addEventListener('error', () => {
  if (!attachedPath || film.error?.code === 1) return;
  const rejected = attachedPath;
  const file = filmFiles.get(rejected);
  filmFailed = true;
  detachFilm();
  if (file?.startsWith('blob:')) URL.revokeObjectURL(file);
  filmFiles.delete(rejected);
  retryAfter.set(rejected, performance.now() + 30000);
});
window.addEventListener('online', () => { retryAfter.clear(); if (filmIsNeeded()) syncCoda(); });
window.addEventListener('pagehide', event => {
  if (!event.persisted) releaseFilms();
});

vertical.addEventListener('change', () => {
  holdRotatingFrame();
  if (primedStills) {
    portraitScore.shots.forEach((shot, index) => {
      proofs.children[index].src = vertical.matches && shot.mobilePhoto ? shot.mobilePhoto : shot.photo;
    });
  }
  filmFailed = false;
  if (film.getAttribute('src')) warmFilm();
  syncCoda();
});

window.portraitReady = true;
syncCoda();
