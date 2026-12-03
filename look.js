'use strict';

window.seatLook = (() => {
  const stage = document.querySelector('#projection');
  const head = document.querySelector('#head');
  const surround = document.querySelector('#surround');
  const main = document.querySelector('main');
  const radians = Math.PI / 180;
  const degrees = 1 / radians;
  const latitude = -1.04393;
  const limit = (n, min, max) => Math.min(max, Math.max(min, n));
  const wrap = a => ((a + 180) % 360 + 360) % 360 - 180;
  const ease = t => t * t * (3 - 2 * t);
  const random = (a, b) => a + (b - a) * Math.random();
  const axes = {front: '', right: 'rotateY(-90deg)', back: 'rotateY(180deg)', left: 'rotateY(90deg)', up: 'rotateX(-90deg)', down: 'rotateX(90deg)'};
  let focal = 1;
  let ready = false;
  let raf = 0;
  let lastFrame = 0;
  let rendered = 0;
  let yaw = 0, pitch = 0, roll = 0;
  let targetYaw = 0, targetPitch = 0, targetRoll = 0;
  let lastManual = 0;
  let pointerPoint = null;
  let pointerHistory = [];
  let approachStart = null;
  let exitToward = null;
  let overButton = false;
  let pointerSettle;
  let source = 'rest';
  let displayedYaw = 0, displayedPitch = 0, displayedRoll = 0;
  let cutPose = null;
  let bodyYaw = 0, bodyPitch = 0, bodyRoll = 0;
  let lastDraw = '';
  let motionCount = 0;
  let idlePlan;
  let drag = null;
  let sensorBase = null;
  let sensorWait = 0;
  let asking = false;
  let permission = 'idle';
  let samples = 0;

  function size() {
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    // This is the same cover crop as the previous 022 film, including its phone framing.
    const filmWidth = Math.max(width, height * 16 / 9) * 1.023;
    const filmHeight = filmWidth * 9 / 16;
    focal = filmWidth * 17.5 / 36;
    const focusX = width / height < .8 ? .28 : .5;
    const focusY = width / height > 2 ? .52 : .51;
    const x = width / 2 + (.5 - focusX) * (filmWidth - width);
    const y = height / 2 + (.5 - focusY) * (filmHeight - height);
    stage.style.perspective = focal + 'px';
    stage.style.perspectiveOrigin = x + 'px ' + y + 'px';
    head.style.left = x + 'px';
    head.style.top = y + 'px';
    lastDraw = '';
  }

  async function loadFaces() {
    const faces = await Promise.all(Object.entries(axes).map(async ([name, rotation]) => {
      const image = new Image();
      image.alt = '';
      image.className = 'bank-face';
      image.src = 'media/look/' + name + '.jpg?v=038';
      image.style.transform = rotation + ' translateZ(-512px)';
      await image.decode();
      return image;
    }));
    surround.append(...faces, view);
    view.style.transform = 'rotateX(' + (-latitude) + 'deg) translateZ(-460.833333px)';
    size();
    ready = true;
    draw(0, 0, 0);
    stage.classList.add('loaded');
    resume();
  }

  function draw(y, p, r) {
    const transform = 'translateZ(' + focal.toFixed(3) + 'px) rotateZ(' + (-r).toFixed(4)
      + 'deg) rotateX(' + (latitude + p).toFixed(4) + 'deg) rotateY(' + y.toFixed(4) + 'deg)';
    if (transform !== lastDraw) {
      head.style.transform = transform;
      lastDraw = transform;
    }
    displayedYaw = y;
    displayedPitch = p;
    displayedRoll = r;
    rendered++;
  }

  function scheduleIdle(now, first = false) {
    const start = now + (first ? random(1300, 2600) : random(1300, 5100));
    const out = random(1250, 2350);
    const hold = random(540, 2400);
    const back = random(1800, 3400);
    idlePlan = { start, out, hold, back, yaw: random(.55, 1.8) * (Math.random() < .5 ? -1 : 1),
      pitch: random(-.62, .75), roll: random(-.38, .38) };
  }

  function idleMotion(now) {
    if (reduced.matches || now - lastManual < 560) return [0, 0, 0];
    if (!idlePlan) scheduleIdle(now, true);
    const elapsed = now - idlePlan.start;
    if (elapsed < 0) return [0, 0, 0];
    const {out, hold, back} = idlePlan;
    if (elapsed >= out + hold + back) {
      motionCount++;
      scheduleIdle(now);
      return [0, 0, 0];
    }
    const movement = lag => {
      if (elapsed < out) return ease(limit((elapsed / out - lag) / (1 - lag), 0, 1));
      if (elapsed < out + hold) return 1;
      return 1 - ease(limit(((elapsed - out - hold) / back - lag) / (1 - lag), 0, 1));
    };
    return [idlePlan.yaw * movement(0), idlePlan.pitch * movement(.10), idlePlan.roll * movement(.23)];
  }

  function input(y, p, r, kind) {
    if (cutPose || inactive()) return;
    const nextPitch = limit(p, -78, 78);
    const delta = Math.abs(wrap(y - targetYaw)) + Math.abs(nextPitch - targetPitch) + Math.abs(r - targetRoll);
    if (delta > (kind === 'sensor' ? .27 : .001)) {
      lastManual = performance.now();
      idlePlan = null;
    }
    targetYaw = wrap(y);
    targetPitch = nextPitch;
    targetRoll = limit(r, -12, 12);
    source = kind;
  }

  function render(now) {
    raf = 0;
    if (inactive() || !ready) return;
    raf = requestAnimationFrame(render);
    const dt = lastFrame ? Math.min(100, now - lastFrame) : 16.67;
    lastFrame = now;
    const time = song.currentTime;
    const extent = Math.max(Math.abs(wrap(displayedYaw)) / 180, Math.abs(displayedPitch) / 78);
    const lead = 1.15 + 9.85 * limit(extent, 0, 1);
    const coda = on && !finishedListening && time < portraitScore.end
      && (cutPose ? time >= cutPose.at - .1 : time >= portraitScore.start - lead);
    if (coda && !cutPose) cutPose = {yaw: wrap(displayedYaw), pitch: displayedPitch, roll: displayedRoll, at: time, wall: now};
    if (coda) {
      const span = Math.max(.35, portraitScore.start - cutPose.at - .6);
      const keep = cutPose.at >= portraitScore.start
        ? 1 - ease(limit((now - cutPose.wall) / 950, 0, 1))
        : 1 - ease(limit((time - cutPose.at) / span, 0, 1));
      draw(cutPose.yaw * keep, cutPose.pitch * keep, cutPose.roll * keep);
      return;
    }
    if (cutPose) {
      yaw = targetYaw = displayedYaw;
      pitch = targetPitch = displayedPitch;
      roll = targetRoll = displayedRoll;
      cutPose = null;
      bodyYaw = bodyPitch = bodyRoll = 0;
      sensorBase = null;
      idlePlan = null;
      lastManual = now;
    }
    const alpha = 1 - Math.exp(-dt / (source === 'mouse' ? 150 : 95));
    yaw = wrap(yaw + alpha * wrap(targetYaw - yaw));
    pitch += alpha * (targetPitch - pitch);
    roll += alpha * (targetRoll - roll);
    const body = idleMotion(now);
    const follow = reduced.matches ? 1 : 1 - Math.exp(-dt / 180);
    bodyYaw += follow * (body[0] - bodyYaw);
    bodyPitch += follow * (body[1] - bodyPitch);
    bodyRoll += follow * (body[2] - bodyRoll);
    draw(yaw + bodyYaw, pitch + bodyPitch, roll + bodyRoll);
  }

  function resume() {
    lastFrame = 0;
    sensorBase = null;
    drag = null;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (!inactive() && ready) raf = requestAnimationFrame(render);
  }

  // The centre admits small, precise adjustments. Either edge reaches the seat back.
  function mouseAxis(t, fine, wide, power) {
    const v = limit(t, -1, 1);
    return Math.sign(v) * (fine * Math.abs(v) + (wide - fine) * Math.pow(Math.abs(v), power));
  }
  function lookAtPoint(point) {
    const x = 2 * point.x / main.clientWidth - 1;
    const y = 1 - 2 * point.y / main.clientHeight;
    input(mouseAxis(x, 20, 180, 2.75), mouseAxis(y, 15, 70, 2.05), 0, 'mouse');
  }

  function aimsAt(from, to, rect, pad) {
    const dx = to.x - from.x, dy = to.y - from.y;
    const distance = Math.hypot(dx, dy);
    if (distance < .15) return false;
    const vx = dx / distance, vy = dy / distance;
    const x = (rect.left + rect.right) / 2 - to.x;
    const y = (rect.top + rect.bottom) / 2 - to.y;
    if (x * vx + y * vy < 0) return false;
    const tolerance = Math.abs(vy) * (rect.right - rect.left) / 2
      + Math.abs(vx) * (rect.bottom - rect.top) / 2 + pad;
    return Math.abs(x * vy - y * vx) < tolerance;
  }

  main.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse') {
      clearTimeout(pointerSettle);
      const point = {x: e.clientX, y: e.clientY, at: performance.now()};
      const previous = pointerPoint;
      pointerPoint = point;
      if (button.contains(e.target)) {
        if (!overButton && !approachStart) approachStart = previous;
        overButton = true;
        pointerHistory = [point];
        return;
      }
      if (cutPose) return;
      if (overButton) {
        overButton = false;
        exitToward = approachStart || {x: main.clientWidth / 2, y: main.clientHeight / 2};
        approachStart = null;
      }
      pointerHistory = pointerHistory.filter(p => point.at - p.at < 115);
      const from = pointerHistory[0] || previous;
      pointerHistory.push(point);
      const box = button.getBoundingClientRect();
      const approaching = from && aimsAt(from, point, box, 13);
      const returning = from && exitToward && aimsAt(from, point,
        {left: exitToward.x - 28, right: exitToward.x + 28, top: exitToward.y - 28, bottom: exitToward.y + 28}, 12);
      if (approaching || returning) {
        if (approaching && !approachStart) {
          approachStart = previous || point;
        }
        // Commit to looking here only if the pointer actually settles off the control.
        pointerSettle = setTimeout(() => {
          approachStart = exitToward = null;
          if (!overButton) lookAtPoint(point);
        }, 230);
        return;
      }
      approachStart = exitToward = null;
      lookAtPoint(point);
    } else if (drag?.id === e.pointerId) {
      const perPixel = 69 / Math.min(main.clientWidth, main.clientHeight);
      input(drag.yaw + (drag.x - e.clientX) * perPixel, drag.pitch + (e.clientY - drag.y) * perPixel, 0, 'touch');
    }
  });
  main.addEventListener('pointerleave', e => {
    if (e.pointerType !== 'mouse') return;
    clearTimeout(pointerSettle);
    pointerPoint = approachStart = exitToward = null;
    pointerHistory = [];
    overButton = false;
  });
  button.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || cutPose) return;
    clearTimeout(pointerSettle);
    // Activating the control keeps the current gaze, including a click without a preceding path.
  });
  main.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || !e.isPrimary || button.contains(e.target) || cutPose) return;
    drag = {id: e.pointerId, x: e.clientX, y: e.clientY, yaw: targetYaw, pitch: targetPitch};
    main.setPointerCapture(e.pointerId);
  });
  function release(e) {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    sensorBase = null;
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) main.addEventListener(type, release);
  main.addEventListener('keydown', e => {
    const byKey = { ArrowLeft: [-9,0], ArrowRight: [9,0], ArrowUp: [0,6], ArrowDown: [0,-6] };
    const turn = byKey[e.key];
    if (!turn || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    input(targetYaw + turn[0], targetPitch + turn[1], 0, 'keyboard');
    sensorBase = null;
  });

  function screenAngle() { return screen.orientation?.angle ?? window.orientation ?? 0; }
  // W3C intrinsic Z-X'-Y'' rotation. A level virtual sightline at calibration
  // lets a phone held flat, diagonally or upright use the same relative controls.
  function orientation(e) {
    if (drag || cutPose || inactive() || performance.now() < sensorWait) return;
    if (![e.alpha, e.beta, e.gamma].every(Number.isFinite)) return;
    const a = e.alpha * radians, b = e.beta * radians, g = e.gamma * radians;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
    const x = [ca*cg - sa*sb*sg, sa*cg + ca*sb*sg, -cb*sg];
    const y = [-sa*cb, ca*cb, sb];
    const forward = [-ca*sg - sa*sb*cg, -sa*sg + ca*sb*cg, -cb*cg];
    // Local display-up at screen angle 90° points toward device +X.
    const angle = screenAngle() * radians;
    const up = y.map((value, i) => value * Math.cos(angle) + x[i] * Math.sin(angle));
    const rightZ = x[2] * Math.cos(angle) - y[2] * Math.sin(angle);
    if (!sensorBase) {
      let adjustment = Math.atan2(-forward[2], up[2]);
      if (adjustment > Math.PI / 2) adjustment -= Math.PI;
      if (adjustment < -Math.PI / 2) adjustment += Math.PI;
      sensorBase = { adjustment, y: targetYaw, p: targetPitch, r: targetRoll };
    }
    const {adjustment} = sensorBase;
    const vector = forward.map((n, i) => n * Math.cos(adjustment) + up[i] * Math.sin(adjustment));
    const bearing = Math.atan2(vector[0], vector[1]) * degrees;
    const elevation = Math.asin(limit(vector[2], -1, 1)) * degrees;
    const bank = Math.atan2(rightZ, -forward[2] * Math.sin(adjustment) + up[2] * Math.cos(adjustment)) * degrees;
    if (sensorBase.heading === undefined) Object.assign(sensorBase, {heading: bearing, elevation, bank});
    samples++;
    input(sensorBase.y + wrap(bearing - sensorBase.heading), sensorBase.p + elevation - sensorBase.elevation,
      sensorBase.r + .35 * wrap(bank - sensorBase.bank), 'sensor');
  }

  function subscribe() {
    permission = 'listening';
    window.addEventListener('deviceorientation', orientation);
  }
  function requestOrientation() {
    const Sensor = window.DeviceOrientationEvent;
    if (!window.isSecureContext || !Sensor || !navigator.maxTouchPoints) return;
    if (permission === 'listening' || permission === 'denied' || asking) return;
    if (typeof Sensor.requestPermission !== 'function') { subscribe(); return; }
    asking = true;
    // Called synchronously in the same click as play(), without waiting on consent.
    try {
      Sensor.requestPermission().then(value => {
        if (value === 'granted') subscribe();
        else permission = 'denied';
      }).catch(() => { permission = 'unavailable'; }).finally(() => { asking = false; });
    } catch { asking = false; permission = 'unavailable'; }
  }
  if (window.isSecureContext && window.DeviceOrientationEvent && navigator.maxTouchPoints
      && !window.DeviceOrientationEvent.requestPermission) subscribe();
  function orientScreen() {
    sensorWait = performance.now() + 320;
    sensorBase = null;
    size();
  }
  screen.orientation?.addEventListener('change', orientScreen);
  window.addEventListener('orientationchange', orientScreen);
  window.addEventListener('resize', size);
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('pageshow', resume);
  window.addEventListener('pagehide', resume);
  reduced.addEventListener('change', () => { idlePlan = null; });
  loadFaces().catch(() => { stage.classList.remove('loaded'); });
  return {requestOrientation, state: () => ({ready, source, yaw: displayedYaw, pitch: displayedPitch,
    roll: displayedRoll, targetYaw, targetPitch, cut: !!cutPose, samples, permission, rendered, motionCount, focal})};
})();
