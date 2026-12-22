// Speaks John's replies a sentence at a time and moves his mouth with the sound.
export function createVoice({ button, tags, setMouth, show, complain }) {
  const t = tags.talk.from;
  const SHAPES = { shut: tags.idle.from, small: t, big: t + 1, mid: t + 2, oh: t + 3, ee: t + 5 };
  let on = false, ac, an, wave, bands, source = null, peak = 0.05, held = 0, mouth = null;

  const post = (body, signal) => fetch("/api/voice", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  const quiet = () => { try { source?.stop(); } catch { /* already finished */ } };
  function set(state) {
    on = state; button.textContent = on ? "Voice on" : "Voice off"; button.setAttribute("aria-pressed", on);
    localStorage.setItem("voice", on ? "on" : "off");
  }
  function turnOff() { quiet(); set(false); post({ off: true }).catch(() => {}); }

  async function turnOn() {
    if (!ac) {
      ac = new AudioContext(); an = ac.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = 0.3; an.connect(ac.destination);
      wave = new Float32Array(an.fftSize); bands = new Float32Array(an.frequencyBinCount);
    }
    ac.resume(); set(true);
    let problem;
    try {
      const r = await post({}), m = await r.json();
      if (!r.ok) problem = m.error;
      else if (m.ratio > 2.5) problem = `My voice works, but this computer needs about ${Math.round(m.ratio)} seconds to make one second of it. Something else may be using the graphics card.`;
    } catch { problem = "I can't reach my server."; }
    if (problem && on) { turnOff(); complain(problem); }
  }
  button.onclick = () => (on ? turnOff() : turnOn());
  // Get the voice ready as John opens, and leave it how it was last time.
  if (localStorage.getItem("voice") === "on") turnOn(); else post({ idle: true }).catch(() => {});

  // Plays one sentence, revealing its words over the same time.
  function perform(text, audio, signal) {
    return new Promise((done) => {
      source = ac.createBufferSource(); source.buffer = audio; source.connect(an);
      const from = ac.currentTime; let shown = 0;
      const timer = setInterval(() => { const n = Math.ceil(Math.min(1, (ac.currentTime - from) / audio.duration) * text.length); show(text.slice(shown, n)); shown = n; }, 40);
      signal.addEventListener("abort", quiet, { once: true });
      source.onended = () => {
        clearInterval(timer); signal.removeEventListener("abort", quiet);
        source = null; setMouth((mouth = null));
        if (!signal.aborted) show(text.slice(shown));
        done();
      };
      source.start();
    });
  }

  return {
    get on() { return on; },
    quiet,
    wake() { ac?.resume(); }, // browsers only allow sound after a click or key press
    // Call every frame.
    lips(now) {
      if (!source || now - held < 60) return;
      an.getFloatTimeDomainData(wave); an.getFloatFrequencyData(bands);
      let e = 0; for (const x of wave) e += x * x;
      e = Math.sqrt(e / wave.length); peak = Math.max(peak * 0.995, e, 0.05);
      const hz = ac.sampleRate / an.fftSize;
      const band = (a, b) => { let s = 0; for (let k = (a / hz) | 0; k < b / hz; k++) s += 10 ** (bands[k] / 10); return s; };
      const loud = e / peak, bright = band(1800, 4500) / (band(300, 1000) + 1e-12);
      const next = SHAPES[loud < 0.1 ? "shut" : loud < 0.3 ? "small" : bright > 0.6 ? "ee" : loud > 0.68 ? "big" : bright < 0.08 ? "oh" : "mid"];
      if (next !== mouth) { setMouth((mouth = next)); held = now; }
    },
    // For one reply: add() text as it streams in, then end() resolves once it has all been said.
    // The next sentence is prepared while the current one plays.
    reply(signal) {
      let rest = "", said = 0, making = Promise.resolve(), playing = Promise.resolve(), broke = "";
      const line = (text) => {
        const audio = (making = making.then(async () => {
          if (!on || broke || signal.aborted) return null;
          try {
            const r = await post({ text: text.trim() }, signal);
            if (!r.ok) throw new Error((await r.json()).error);
            return await ac.decodeAudioData(await r.arrayBuffer());
          } catch (e) { if (!signal.aborted) broke = e.message; return null; }
        }));
        playing = playing.then(async () => {
          const a = await audio;
          if (signal.aborted) return;
          if (a && on) await perform(text, a, signal); else show(text);
        });
      };
      return {
        add(more) {
          rest += more;
          // Open with a short phrase so he starts talking quickly, then a medium one, then whole sentences:
          // each piece plays for long enough to make the next.
          const next = () => rest.match([/^[\s\S]{12,}?([.!?…]["')\]]*|[,;:])\s+(?=\S)/, /^[\s\S]{25,}?([.!?…]["')\]]*|[,;:])\s+(?=\S)/][said] ?? /^[\s\S]{12,}?[.!?…]["')\]]*\s+(?=\S)/);
          for (let m; (m = next()); rest = rest.slice(m[0].length)) { line(m[0]); said++; }
        },
        async end() {
          if (rest.trim()) line(rest);
          await playing;
          if (broke && on) { turnOff(); complain(`I lost my voice. ${broke}`); }
        },
      };
    },
  };
}
