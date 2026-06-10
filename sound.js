/* Subtle UI sound — WebAudio, no assets. Gated by a global flag the Tweaks panel
   toggles. Browsers block audio until a user gesture, so we lazily create/resume
   the context on the first sound after an interaction. */
(function () {
  "use strict";
  var ctx = null;
  var enabled = true;     // master (tweak)
  var unlocked = false;   // user-gesture gate

  function ac() {
    if (!ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }

  // unlock on first interaction
  ["pointerdown", "keydown"].forEach(function (ev) {
    window.addEventListener(ev, function () { unlocked = true; ac(); }, { once: true });
  });

  function blip(freq, dur, type, gain, slideTo) {
    if (!enabled || !unlocked) return;
    var c = ac(); if (!c) return;
    var t = c.currentTime;
    var osc = c.createOscillator();
    var g = c.createGain();
    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain || 0.05, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(c.destination);
    osc.start(t); osc.stop(t + dur + 0.02);
  }

  var Sound = {
    setEnabled: function (v) { enabled = !!v; },
    isEnabled: function () { return enabled; },
    // a single maker getting consumed on the tape
    tick: function (up) { blip(up ? 660 : 560, 0.05, "sine", 0.018); },
    // user order placed / resting
    place: function () { blip(520, 0.07, "triangle", 0.04, 720); },
    // fill on the user's order
    fill: function (up) { blip(up ? 720 : 600, 0.09, "sine", 0.05, up ? 960 : 480); },
    // tx confirmed (two-tone up)
    confirm: function () { blip(560, 0.08, "triangle", 0.05, 840); setTimeout(function () { blip(840, 0.12, "triangle", 0.055, 1180); }, 70); },
    error: function () { blip(220, 0.18, "sawtooth", 0.05, 140); },
    cancel: function () { blip(440, 0.08, "sine", 0.035, 300); },
    connect: function () { blip(480, 0.06, "sine", 0.04, 700); setTimeout(function () { blip(720, 0.1, "sine", 0.045, 980); }, 80); },
  };

  window.Sound = Sound;
})();
