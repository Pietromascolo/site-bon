'use strict';
/* =====================================================================
   BON'S BURGERS — TURNO DA NOITE
   Fan game não oficial, estilo FNAF 1, no universo de The Walten Files.
   Tudo é procedural: gráficos em canvas + sons em WebAudio.
   ===================================================================== */

const W = 640, H = 360;          // resolução interna (baixa = cara de fita)
const OW = 900;                  // largura do escritório (panorâmica)
const HOUR = 40;                 // segundos reais por hora do jogo (noite = 4 min)
const PACE = 1;                  // multiplicador do gasto de energia (1 = gasto padrão por segundo)
const FONT = '"VT323", "Courier New", monospace';
const DEBUG = /[?&]debug/.test(location.search);
const RAW = DEBUG && /[?&]raw/.test(location.search);   // depuração: pula o filtro VHS

const screen = document.getElementById('screen');
screen.width = W; screen.height = H;
// filtro VHS na placa de vídeo (WebGL). Sem WebGL (ou com ?cpu), cai no filtro antigo em JavaScript.
const GLX = /[?&]cpu/.test(location.search) ? null
  : screen.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
const out = GLX ? null : screen.getContext('2d');
// se a placa de vídeo reiniciar, recarrega a página para recriar o filtro
if (GLX) { screen.addEventListener('webglcontextlost', e => e.preventDefault()); screen.addEventListener('webglcontextrestored', () => location.reload()); }
const buf = document.createElement('canvas');
buf.width = W; buf.height = H;
const G0 = buf.getContext('2d', GLX ? { alpha: false } : { willReadFrequently: true });
let g = G0;                      // trocado temporariamente para desenhar os monitores da mesa

/* ---------------------------------------------------------------- utils */
const rand = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
const randi = (a, b) => Math.floor(rand(a, b + 1));
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;

function mulberry(seed) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem storage */ } },
};

/* =====================================================================
   ÁUDIO (WebAudio procedural)
   ===================================================================== */
const AU = {
  a: null,

  init() {
    if (this.a) { if (this.a.state === 'suspended') this.a.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const a = this.a = new AC();
    const comp = a.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 6; comp.ratio.value = 5;
    const out = this.out = a.createGain(); out.gain.value = SND.geral / 10;   // volume geral
    comp.connect(out); out.connect(a.destination);
    const mix = a.createGain(); mix.gain.value = 0.9; mix.connect(comp);
    // um barramento por tipo de som, cada um com seu volume no menu SOM
    const bus = v => { const n = a.createGain(); n.gain.value = v / 10; n.connect(mix); return n; };
    this.master = bus(SND.efeitos);           // efeitos: passos, portas, sustos, servos
    this.busAmb = bus(SND.ambiente);          // ambiente: drone, prédio, tom das salas
    this.busVoice = bus(SND.vozes);           // fitas da Susan e a voz do Bon
    this.busNoise = bus(SND.chuvisco);        // chiado, estática, zumbido da lâmpada

    const len = a.sampleRate * 2;
    this.white = a.createBuffer(1, len, a.sampleRate);
    let d = this.white.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.brown = a.createBuffer(1, len, a.sampleRate);
    d = this.brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }

    this.dist = this.curve(40);
    this.hard = this.curve(500);
    this.buildBeds();
  },

  curve(k) {
    const n = 2048, c = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = i * 2 / n - 1; c[i] = (1 + k) * x / (1 + k * Math.abs(x)); }
    return c;
  },
  get now() { return this.a.currentTime; },
  src(b, loop) { const s = this.a.createBufferSource(); s.buffer = b || this.white; s.loop = !!loop; return s; },
  filt(type, f, q = 1) { const n = this.a.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; },
  gain(v = 0) { const n = this.a.createGain(); n.gain.value = v; return n; },
  osc(type, f) { const o = this.a.createOscillator(); o.type = type; o.frequency.value = f; return o; },
  pan(p) {
    if (!this.a.createStereoPanner) return this.gain(1);
    const n = this.a.createStereoPanner(); n.pan.value = p; return n;
  },
  chain(...nodes) { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes[nodes.length - 1]; },
  set(param, v, tc = 0.04) { if (this.a) param.setTargetAtTime(v, this.now, tc); },
  vol(name, v, tc = 0.04) { if (this.a) this.set(this[name].gain, v, tc); },

  // Camadas contínuas: zumbido elétrico, ar-condicionado industrial, estática, chiado, luz
  buildBeds() {
    this.amb = this.gain(0); this.amb.connect(this.busAmb);

    const h1 = this.osc('sawtooth', 50), h2 = this.osc('sine', 100), h3 = this.osc('sine', 150.6);
    const hl = this.filt('lowpass', 190, 0.7), hg = this.gain(0.07);
    this.chain(h1, hl, hg, this.amb);
    const h2g = this.gain(0.03), h3g = this.gain(0.012);
    this.chain(h2, h2g, hg); this.chain(h3, h3g, hg);

    const ac = this.src(this.brown, true), acf = this.filt('bandpass', 320, 0.6), acg = this.gain(0.22);
    this.chain(ac, acf, acg, this.amb);
    const lfo = this.osc('sine', 0.13), lfog = this.gain(0.06);
    lfo.connect(lfog); lfog.connect(acg.gain);

    const rt = this.src(this.white, true), rtf = this.filt('bandpass', 2400, 12), rtg = this.gain(0.012);
    this.chain(rt, rtf, rtg, this.amb);
    const lfo2 = this.osc('square', 7.3), lfo2g = this.gain(0.008);
    lfo2.connect(lfo2g); lfo2g.connect(rtg.gain);

    const st = this.src(this.white, true), stf = this.filt('highpass', 700, 0.5);
    this.staticG = this.gain(0); this.chain(st, stf, this.staticG, this.busNoise);

    const hs = this.src(this.white, true), hsf = this.filt('highpass', 5000, 0.7);
    this.hissG = this.gain(0); this.chain(hs, hsf, this.hissG, this.busNoise);

    const lb = this.osc('sawtooth', 120), lbf = this.filt('bandpass', 1100, 2);
    this.buzzG = this.gain(0); this.chain(lb, lbf, this.buzzG, this.busNoise);

    this.voiceG = this.gain(1); this.voiceG.connect(this.busVoice);

    // reverb de salão vazio (resposta ao impulso gerada)
    const irLen = this.a.sampleRate * 3.2, ir = this.a.createBuffer(2, irLen, this.a.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < irLen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 3.4);
    }
    this.verb = this.a.createConvolver(); this.verb.buffer = ir;
    const vr = this.gain(0.75); this.verb.connect(vr); vr.connect(this.master);
    const vs = this.gain(0.35); this.voiceG.connect(vs); vs.connect(this.verb);

    // drone grave e dissonante que respira devagar (nunca para)
    const drf = this.filt('lowpass', 240, 3), drg = this.gain(0.9);
    [55, 58.27, 82.41, 110.3, 164.8].forEach((f, i) => {
      const o = this.osc(i > 2 ? 'triangle' : 'sawtooth', f), og = this.gain([0.03, 0.022, 0.018, 0.01, 0.005][i]);
      o.detune.value = rand(-9, 9);
      this.chain(o, og, drf); o.start();
    });
    const dl = this.osc('sine', 0.045), dlg = this.gain(140);
    this.chain(dl, dlg, drf.frequency); dl.start();
    this.chain(drf, drg, this.amb);
    const dsend = this.gain(0.4); drg.connect(dsend); dsend.connect(this.verb);

    this.room = this.gain(1); this.room.connect(this.busAmb);
    const rsend = this.gain(0.25); this.room.connect(rsend); rsend.connect(this.verb);

    [h1, h2, h3, ac, lfo, rt, lfo2, st, hs, lb].forEach(n => n.start());
  },

  burst({ f = 1000, type = 'bandpass', q = 1, dur = 0.2, vol = 0.3, pan = 0, atk = 0.002, b, t = 0, dist, wet = 0 } = {}) {
    if (!this.a) return;
    const t0 = this.now + t;
    const s = this.src(b || this.white, false), fl = this.filt(type, f, q), gn = this.gain(0), p = this.pan(pan);
    let last = this.chain(s, fl);
    if (dist) { const ws = this.a.createWaveShaper(); ws.curve = dist; last.connect(ws); last = ws; }
    this.chain(last, gn, p, this.master);
    if (wet && this.verb) { const ws = this.gain(wet); p.connect(ws); ws.connect(this.verb); }
    gn.gain.setValueAtTime(0, t0);
    gn.gain.linearRampToValueAtTime(vol, t0 + atk);
    gn.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.start(t0, Math.random() * 1.5);
    s.stop(t0 + dur + 0.05);
  },

  tone({ f = 440, f2, type = 'sine', dur = 0.3, vol = 0.2, pan = 0, atk = 0.005, t = 0, detune = 0, dist, lp, wet = 0 } = {}) {
    if (!this.a) return;
    const t0 = this.now + t;
    const o = this.osc(type, f);
    o.detune.value = detune;
    o.frequency.setValueAtTime(f, t0);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
    const gn = this.gain(0), p = this.pan(pan);
    let last = o;
    if (lp) { const fl = this.filt('lowpass', lp, 0.8); last.connect(fl); last = fl; }
    if (dist) { const ws = this.a.createWaveShaper(); ws.curve = dist; last.connect(ws); last = ws; }
    this.chain(last, gn, p, this.master);
    if (wet && this.verb) { const ws = this.gain(wet); p.connect(ws); ws.connect(this.verb); }
    gn.gain.setValueAtTime(0, t0);
    gn.gain.linearRampToValueAtTime(vol, t0 + atk);
    gn.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.start(t0); o.stop(t0 + dur + 0.05);
  },

  blip()      { this.tone({ f: 1400, type: 'square', dur: 0.05, vol: 0.04 }); },
  camSwitch() { this.burst({ f: 3000, type: 'highpass', dur: 0.3, vol: 0.25 }); this.tone({ f: 60, type: 'square', dur: 0.08, vol: 0.05 }); },
  monitor(up) {
    this.burst({ f: up ? 1800 : 900, q: 2, dur: 0.18, vol: 0.12 });
    this.tone({ f: up ? 220 : 180, f2: up ? 440 : 90, type: 'triangle', dur: 0.15, vol: 0.05 });
  },
  door(side) {
    const p = side === 'L' ? -0.8 : 0.8;
    this.burst({ f: 500, type: 'lowpass', dur: 0.35, vol: 0.55, pan: p });
    this.tone({ f: 90, f2: 35, dur: 0.3, vol: 0.5, pan: p });
    this.burst({ f: 1700, q: 14, dur: 0.5, vol: 0.18, pan: p, t: 0.03 });
  },
  lightClick() { this.tone({ f: 2200, type: 'square', dur: 0.02, vol: 0.05 }); },
  fail()       { this.tone({ f: 70, type: 'sawtooth', dur: 0.25, vol: 0.18, lp: 400 }); },
  step(pan = 0, vol = 0.3, metal = true, t = 0) {
    this.burst({ f: 220, type: 'lowpass', dur: 0.12, vol, pan, t });
    this.tone({ f: 70, f2: 40, dur: 0.12, vol: vol * 0.8, pan, t });
    if (metal) this.burst({ f: rand(700, 1300), q: 18, dur: 0.25, vol: vol * 0.5, pan, t: t + 0.01 });
  },
  walk(pan, vol, n = 4) { for (let i = 0; i < n; i++) this.step(pan, vol * rand(0.7, 1), true, i * rand(0.45, 0.6)); },
  run() { for (let i = 0; i < 10; i++) { const k = i / 9; this.step(-0.9, 0.12 + 0.6 * k, true, i * 0.15); } },
  bang() {
    for (let i = 0; i < 3; i++) {
      const t = i * 0.28;
      this.burst({ f: 300, type: 'lowpass', dur: 0.4, vol: 0.9, pan: -0.8, t });
      this.tone({ f: 60, f2: 30, dur: 0.35, vol: 0.8, pan: -0.8, t });
      this.burst({ f: 1100, q: 20, dur: 0.7, vol: 0.25, pan: -0.8, t });
    }
  },
  stinger() {
    [311, 330, 466, 622].forEach(f => this.tone({ f, type: 'sawtooth', dur: 0.9, vol: 0.08, atk: 0.01, detune: rand(-30, 30), lp: 2500 }));
    this.burst({ f: 2000, type: 'highpass', dur: 0.5, vol: 0.25 });
  },
  scream() {
    const d = this.hard;
    this.burst({ f: 1500, q: 0.4, dur: 1.4, vol: 1.0, dist: d });
    this.burst({ f: 4000, type: 'highpass', dur: 1.2, vol: 0.7 });
    [[900, 180], [1230, 240], [640, 90]].forEach(([a, b]) =>
      this.tone({ f: a, f2: b, type: 'sawtooth', dur: 1.3, vol: 0.5, dist: d, atk: 0.01 }));
    this.tone({ f: 55, type: 'square', dur: 1.2, vol: 0.6, dist: d });
  },
  chime() {
    for (let k = 0; k < 6; k++) {
      const t = k * 0.9, base = 392 * (k % 2 ? 1 : 1.26);
      [1, 2.76, 5.4].forEach((m, i) => this.tone({ f: base * m, dur: 2.5, vol: 0.12 / (i + 1), t, atk: 0.003 }));
    }
  },
  powerDown() {
    this.tone({ f: 120, f2: 18, type: 'sawtooth', dur: 2.2, vol: 0.3, lp: 600 });
    this.burst({ f: 400, type: 'lowpass', dur: 0.5, vol: 0.4 });
    this.vol("amb", 0, 0.4);
  },
  drone() {
    this.tone({ f: 41, type: 'sawtooth', dur: 2.5, vol: 0.25, dist: this.dist, lp: 300, atk: 0.3 });
    this.tone({ f: 43.5, type: 'sawtooth', dur: 2.5, vol: 0.2, lp: 250, atk: 0.3 });
  },
  groan(pan) {
    this.tone({ f: 95, f2: 70, type: 'sawtooth', dur: 1.6, vol: 0.12, pan, lp: 500, atk: 0.2, dist: this.dist });
    this.burst({ f: 900, q: 25, dur: 1.4, vol: 0.08, pan });
  },
  laugh(pan = 0) {
    for (let i = 0; i < 3; i++)
      this.tone({ f: 110 - i * 8, f2: 80 - i * 8, type: 'sawtooth', dur: 0.22, vol: 0.15, pan, t: i * 0.26, lp: 700, dist: this.dist });
  },
  servo(pan = 0) {
    this.tone({ f: 260, f2: 560, type: 'sawtooth', dur: 0.12, vol: 0.09, pan, lp: 1800 });
    this.burst({ f: 3200, q: 6, dur: 0.05, vol: 0.18, pan, t: 0.11 });
  },
  breath(pan) {
    this.burst({ f: 380, type: 'lowpass', dur: 1.4, vol: 0.09, pan, atk: 0.6, b: this.brown });
    this.tone({ f: 62, f2: 55, type: 'sawtooth', dur: 1.2, vol: 0.03, pan, lp: 200, atk: 0.4 });
  },
  // voz abafada de fita: sílabas com formantes, sem palavras reais
  speak(dur, pitch = 1) {
    if (!this.a) return;
    const V = [[730, 1090], [270, 2290], [530, 1840], [570, 840], [300, 870], [440, 1020]];
    let t = 0.05;
    while (t < dur) {
      const sl = rand(0.08, 0.22), [f1, f2] = pick(V), t0 = this.now + t, f0 = 150 * pitch * rand(0.92, 1.1);
      const o = this.osc('sawtooth', f0);
      o.frequency.setValueAtTime(f0, t0);
      o.frequency.linearRampToValueAtTime(f0 * rand(0.88, 1.05), t0 + sl);
      const b1 = this.filt('bandpass', f1, 5), b2 = this.filt('bandpass', f2, 7), gn = this.gain(0), tape = this.filt('bandpass', 1300, 0.5);
      o.connect(b1); o.connect(b2); b1.connect(gn); b2.connect(gn);
      this.chain(gn, tape, this.voiceG);
      gn.gain.setValueAtTime(0, t0);
      gn.gain.linearRampToValueAtTime(1.6, t0 + 0.02);
      gn.gain.linearRampToValueAtTime(0, t0 + sl);
      o.start(t0); o.stop(t0 + sl + 0.03);
      t += sl + rand(0.02, 0.07) + (Math.random() < 0.12 ? rand(0.2, 0.45) : 0);
    }
  },
  sob(pan) {
    for (let i = 0; i < 3; i++) {
      const t = i * rand(0.38, 0.5);
      this.tone({ f: rand(280, 330), f2: rand(190, 230), type: 'sawtooth', dur: 0.34, vol: 0.07, pan, t, lp: 1100, atk: 0.03 });
      this.burst({ f: 1200, q: 2, dur: 0.3, vol: 0.05, pan, t, atk: 0.05 });
    }
  },
  rattle(pan) {
    for (let i = 0; i < 6; i++) this.burst({ f: rand(2600, 3400), q: 9, dur: 0.05, vol: 0.32, pan, t: i * rand(0.06, 0.09) });
    this.tone({ f: 110, f2: 70, dur: 0.15, vol: 0.2, pan, t: 0.45 });
  },
  giggle() {
    const pan = rand(-0.6, 0.6);
    for (let i = 0; i < 4; i++) this.tone({ f: rand(900, 1250), f2: rand(700, 900), type: 'triangle', dur: 0.12, vol: 0.035, pan, t: i * 0.13 });
  },
  snap() {
    this.burst({ f: 2500, type: 'highpass', dur: 0.08, vol: 1 });
    this.tone({ f: 140, f2: 50, type: 'square', dur: 0.12, vol: 0.5 });
    this.burst({ f: 3000, type: 'highpass', dur: 2, vol: 0.4, t: 0.1 });
  },
  whisper(pan = 0) { this.burst({ f: 2600, q: 1.2, dur: 1.3, vol: 0.09, pan, atk: 0.35 }); },
  /* ---------- ambiente macabro ---------- */
  // madeira/metal rangendo em algum lugar do prédio
  creak(pan) {
    if (!this.a) return;
    const t0 = this.now, f0 = rand(240, 520);
    const s = this.src(this.white, true), f = this.filt('bandpass', f0, 28), gn = this.gain(0), p = this.pan(pan), ws = this.gain(0.8);
    this.chain(s, f, gn, p, this.master); p.connect(ws); ws.connect(this.verb);
    f.frequency.setValueAtTime(f0, t0);
    f.frequency.linearRampToValueAtTime(f0 * rand(0.55, 0.8), t0 + 1.6);
    gn.gain.setValueAtTime(0, t0);
    gn.gain.linearRampToValueAtTime(rand(0.5, 0.9), t0 + 0.35);
    gn.gain.linearRampToValueAtTime(0, t0 + 1.7);
    s.start(t0); s.stop(t0 + 1.8);
  },
  // a música do palco tocando sozinha, longe, desafinada
  farMelody() {
    const st = randi(0, MELODY.length - 1);
    for (let i = 0; i < 8; i++) {
      const semi = MELODY[(st + i) % MELODY.length], f = 523.25 * Math.pow(2, semi / 12);
      this.tone({ f, type: 'triangle', dur: 0.9, vol: 0.035, t: i * 0.5, detune: rand(-35, 35), lp: 1400, pan: -0.3, wet: 1 });
    }
  },
  heartbeat(vol = 0.4) {
    this.tone({ f: 58, f2: 38, dur: 0.16, vol, atk: 0.01 });
    this.tone({ f: 52, f2: 34, dur: 0.18, vol: vol * 0.7, atk: 0.01, t: 0.19 });
  },
  thump(pan) { this.step(pan, 0.12, false); this.burst({ f: 140, type: 'lowpass', dur: 0.5, vol: 0.25, pan, wet: 0.9 }); },
  scrape(pan) { this.burst({ f: rand(1200, 2200), q: 14, dur: rand(0.8, 1.6), vol: 0.06, pan, atk: 0.3, wet: 0.7 }); },
  drip() { this.tone({ f: rand(1500, 2200), f2: rand(700, 900), dur: 0.08, vol: 0.05, wet: 0.8, pan: rand(-0.5, 0.5) }); },
  beep() { this.tone({ f: pick([1200, 1600, 2400]), type: 'square', dur: 0.05, vol: 0.015, wet: 0.2 }); },
  chip(semi) { this.tone({ f: 440 * Math.pow(2, semi / 12), type: 'square', dur: 0.14, vol: 0.022, detune: rand(-25, 25), wet: 0.4, lp: 3000 }); },
  zap() { this.burst({ f: 3000, type: 'highpass', dur: 0.12, vol: 0.12 }); this.tone({ f: 60, type: 'square', dur: 0.1, vol: 0.06 }); },

  // tom de fundo de cada sala vista na câmera
  roomTone(kind) {
    if (!this.a || kind === this.rtKind) return;
    this.rtKind = kind;
    const t0 = this.now;
    if (this.rt) { this.rt.bus.gain.setTargetAtTime(0, t0, 0.12); this.rt.nodes.forEach(n => n.stop(t0 + 1)); }
    this.rt = null;
    if (!kind) return;
    const bus = this.gain(0), nodes = [];
    bus.connect(this.room);
    const go = (n, ...rest) => { nodes.push(n); this.chain(n, ...rest, bus); n.start(); return n; };
    let vol = 0.2;
    if (kind === 'GENERATOR') {
      go(this.osc('sawtooth', 31), this.filt('lowpass', 180, 2), this.gain(0.6));
      go(this.osc('square', 62), this.filt('lowpass', 260, 1), this.gain(0.15));
      go(this.src(this.brown, true), this.filt('lowpass', 600, 1), this.gain(0.8));
      vol = 0.4;
    } else if (kind === 'RAIN') {
      go(this.src(this.white, true), this.filt('highpass', 900, 0.7), this.filt('lowpass', 6000, 0.7), this.gain(0.5));
      go(this.src(this.brown, true), this.filt('lowpass', 320, 1), this.gain(0.9));
      vol = 0.3;
    } else if (kind === 'BUZZ') {
      go(this.osc('sawtooth', 120), this.filt('bandpass', 2400, 4), this.gain(0.4));
      vol = 0.08;
    } else if (kind === 'FRIDGE') {
      go(this.osc('sine', 118), this.gain(0.5));
      go(this.src(this.brown, true), this.filt('lowpass', 300, 1), this.gain(0.6));
      vol = 0.12;
    } else if (kind === 'COMPUTER') {
      go(this.src(this.white, true), this.filt('bandpass', 3800, 3), this.gain(0.4));
      go(this.osc('sine', 60), this.gain(0.4));
      vol = 0.1;
    } else if (kind === 'HUM') {
      go(this.src(this.brown, true), this.filt('bandpass', 160, 1), this.gain(0.7));
      vol = 0.12;
    }
    bus.gain.setTargetAtTime(vol, t0, 0.25);
    this.rt = { bus, nodes };
  },
  clatter() { for (let i = 0; i < 5; i++) this.burst({ f: rand(1500, 4000), q: 20, dur: rand(0.2, 0.5), vol: 0.15, t: rand(0, 0.4) }); },
  musicNote(semi, wob) {
    const f = 523.25 * Math.pow(2, semi / 12), det = rand(-wob, wob);
    this.tone({ f, type: 'triangle', dur: 0.6, vol: 0.13, detune: det, pan: -0.7, dist: this.dist });
    this.tone({ f: f * 2.01, type: 'sine', dur: 0.35, vol: 0.05, detune: det * 1.5, pan: -0.7 });
  },
  // Som de "travamento": um pedacinho de buffer repetindo em loop
  // caixinha de música do palco, lenta e desafinada (final)
  musicBoxSlow() {
    for (let i = 0; i < 9; i++) {
      const semi = MELODY[i % MELODY.length], f = 261.63 * Math.pow(2, semi / 12);
      this.tone({ f, f2: f * 0.94, type: 'triangle', dur: 1.3, vol: 0.07, t: i * 0.55, detune: rand(-90, 90), lp: 1200, wet: 1 });
    }
  },
  // o grito final: vários gritos empilhados, sirene subindo e descendo e trinado de fita
  bizarre() {
    const d = this.hard;
    for (let k = 0; k < 4; k++) this.burst({ f: 1400 + k * 300, q: 0.4, dur: 0.9, vol: 1, dist: d, t: k * 0.65 });
    this.burst({ f: 4000, type: 'highpass', dur: 2.6, vol: 0.8 });
    this.tone({ f: 110, f2: 2600, type: 'sawtooth', dur: 2.7, vol: 0.5, dist: d, atk: 0.01 });
    this.tone({ f: 2200, f2: 70, type: 'sawtooth', dur: 2.7, vol: 0.5, dist: d, atk: 0.01 });
    this.tone({ f: 48, type: 'square', dur: 2.7, vol: 0.7, dist: d });
    [[900, 180], [1230, 240], [640, 90]].forEach(([a, b]) => this.tone({ f: a, f2: b, type: 'sawtooth', dur: 1.2, vol: 0.4, dist: d, t: 1.3 }));
    for (let i = 0; i < 50; i++) this.tone({ f: rand(150, 3000), type: 'square', dur: 0.05, vol: 0.14, t: i * 0.053 });
  },
  crashBuzz(on) {
    if (!this.a) return;
    if (on) {
      const n = Math.floor(this.a.sampleRate * 0.07);
      const b = this.a.createBuffer(1, n, this.a.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * 0.5 + (Math.floor(i / 40) % 2 ? 0.5 : -0.5);
      const s = this.src(b, true), gn = this.gain(0.35);
      this.chain(s, gn, this.master); s.start();
      this.crashSrc = s;
      this.vol("amb", 0, 0.01);
    } else if (this.crashSrc) {
      this.crashSrc.stop(); this.crashSrc = null;
    }
  },
};

// Melodia original da caixa de música (menor, desafinando a cada nota)
const MELODY = [0, 3, 7, 12, 11, 7, 3, 2, 0, 3, 8, 7, 5, 3, 2, -1, 0, -5, -2, 0];

/* =====================================================================
   ASSETS (gerados por tools/build_assets.py a partir de images/)
   ===================================================================== */
const ASSETS = ['bon', 'suzie', 'sha', 'charles', 'gbon', 'shadow', 'billy', 'rocket',
  'face_bon', 'face_suzie', 'face_charles', 'face_gbon', 'stage', 'wall', 'hall', 'lobby',
  'outside', 'poster_logo', 'drawing_scream', 'js_bon', 'js_sha', 'lobby_color',
  'bg_staff.jpg', 'bg_generator.jpg', 'bg_offices.jpg', 'bg_backstage.jpg', 'bg_alley.jpg', 'bg_dining.jpg', 'bg_cyber.jpg', 'office_room.jpg',
  'cam_bath.jpg', 'cam_kitchen.jpg', 'cam_felix.jpg', 'cam_party.jpg', 'cam_lobby.jpg', 'cam_locker.jpg', 'cam_kids.jpg'];
const IMG = {};
let loaded = 0;
ASSETS.forEach(n => {
  const im = new Image();
  const key = n.replace(/\.\w+$/, '');
  im.onload = () => { IMG[key] = im; loaded++; };
  im.onerror = () => { loaded++; console.warn('asset ausente:', n); };
  im.src = (n.includes('.') ? `assets/${n}` : `assets/${n}.png`) + '?v=13';     // ?v força baixar a imagem nova (o site guarda cache por 7 dias)
});

// posição dos olhos (fração da largura/altura do sprite), medida nas referências
const EYES = {
  bon: [[0.45, 0.057], [0.56, 0.057]],
  suzie: [[0.48, 0.06], [0.58, 0.06]],
  sha: [[0.41, 0.083], [0.475, 0.083]],
  charles: [[0.44, 0.068], [0.57, 0.068]],
  shadow: [[0.66, 0.2], [0.73, 0.18]],
};

const silCache = {};
function silhouette(n) {
  if (silCache[n]) return silCache[n];
  const im = IMG[n], c = document.createElement('canvas');
  c.width = im.width; c.height = im.height;
  const x = c.getContext('2d');
  x.drawImage(im, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
  return (silCache[n] = c);
}

/* Desenha um sprite ancorado pelos pés (cx, fy) com altura h.
   o: a (alpha), dark (0..1 escurece), sil (silhueta pura), crop (fração de cima visível),
      rot, flip, flipY, eyes (brilho dos olhos 0..1) */
function sprite(n, cx, fy, h, o = {}) {
  const im = IMG[n];
  if (!im) return;
  const crop = o.crop || 1, w = h * im.width / im.height;
  g.save();
  g.translate(cx, fy);
  if (o.rot) g.rotate(o.rot);
  g.scale(o.flip ? -1 : 1, o.flipY ? -1 : 1);
  const a = o.a === undefined ? 1 : o.a;
  const draw = src => g.drawImage(src, 0, 0, im.width, im.height * crop, -w / 2, -h, w, h * crop);
  g.globalAlpha = a;
  if (!o.sil) draw(im);
  if (o.sil || o.dark) { g.globalAlpha = a * (o.sil ? 1 : o.dark); draw(silhouette(n)); }
  g.restore();
  if (o.eyes && EYES[n] && !o.rot) eyeGlints(n, cx, fy, h, w, o);
}

function eyeGlints(n, cx, fy, h, w, o) {
  const r = Math.max(1.6, h * 0.008);
  g.save();
  g.shadowColor = '#fff4c8'; g.shadowBlur = 8;
  g.fillStyle = `rgba(255,246,216,${o.eyes})`;
  for (const [fx, fyr] of EYES[n]) {
    const x = cx + (fx - 0.5) * w * (o.flip ? -1 : 1);
    const y = o.flipY ? fy + h - fyr * h : fy - h + fyr * h;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  g.restore();
}

/* =====================================================================
   ANIMATRÔNICOS: esqueleto simples sobre a arte de referência
   split = onde o pescoço corta (fração da altura); px = centro da cabeça (fração da largura)
   ===================================================================== */
const RIG = {
  bon: { split: 0.116, px: 0.5, er: 0.011, iris: '#7aa83a' },      // olhos verde-limão
  suzie: { split: 0.165, px: 0.53, er: 0.012, iris: '#6ac8d8' },   // Banny: turquesa
  sha: { split: 0.158, px: 0.445, er: 0.009, iris: '#8a3a1a' },    // castanho que parece vermelho
  charles: { split: 0.166, px: 0.505, er: 0.011, iris: '#3a74b0' }, // Boozoo: azul
};
const VAR = {}, VSIL = {};
function fillEllC(x, col, cx, cy, rx, ry) { x.fillStyle = col; x.beginPath(); x.ellipse(cx, cy, rx, ry, 0, 0, 6.28); x.fill(); }

// sangue só como easter egg (1 em 30 vezes, ou ?sangue)
const GORE_EGG = /[?&]sangue/.test(location.search) || Math.random() < 1 / 30;
// versão "1982": suja, rasgada, com endoesqueleto exposto
function buildVariants() {
  for (const id of Object.keys(RIG)) {
    const im = IMG[id];
    if (!im) continue;
    const iw = im.width, ih = im.height, R = RIG[id], ey = EYES[id];
    const c = document.createElement('canvas'); c.width = iw; c.height = ih;
    const x = c.getContext('2d');
    x.drawImage(im, 0, 0);
    if (GORE_EGG) {
    const r = mulberry(id.length * 97 + 13);
    x.globalCompositeOperation = 'source-atop';
    x.fillStyle = 'rgba(38,30,22,0.28)'; x.fillRect(0, 0, iw, ih);
    for (let i = 0; i < 70; i++) {
      const px = r() * iw, py = r() * ih, rr = 3 + r() * 16;
      const gr = x.createRadialGradient(px, py, 0, px, py, rr);
      gr.addColorStop(0, `rgba(20,12,6,${0.35 + r() * 0.4})`); gr.addColorStop(1, 'rgba(20,12,6,0)');
      x.fillStyle = gr; x.fillRect(px - rr, py - rr, rr * 2, rr * 2);
    }
    for (let i = 0; i < 5; i++) {
      const px = iw * (0.3 + r() * 0.4), py = ih * (R.split + 0.08 + r() * 0.6), rw = 6 + r() * 12, rh = 4 + r() * 10;
      x.fillStyle = '#0a0806'; x.beginPath(); x.ellipse(px, py, rw, rh, r() * 3, 0, 6.28); x.fill();
      x.strokeStyle = '#5a5a54'; x.lineWidth = 1.5;
      x.beginPath(); x.moveTo(px - rw * 0.7, py); x.lineTo(px + rw * 0.7, py + rh * 0.3); x.stroke();
      x.strokeStyle = GORE_EGG ? 'rgba(140,30,20,0.8)' : 'rgba(30,26,22,0.8)'; x.lineWidth = 1;
      x.beginPath(); x.moveTo(px - rw * 0.4, py - rh * 0.4); x.quadraticCurveTo(px, py + rh, px + rw * 0.5, py - rh * 0.2); x.stroke();
    }
    // lágrimas (sangue na Suzie e na Sha, óleo preto no Bon e no Boozoo) e sangue escorrendo da boca
    const GORE = { bon: [4, '18,10,8', 8], suzie: [8, '125,6,6', 3], sha: [6, '110,8,6', 14], charles: [2, '18,10,8', 8] }[id];
    const drip = (sx, sy, len, col, wdt) => {
      x.strokeStyle = `rgba(${col},${0.6 + r() * 0.35})`; x.lineWidth = wdt;
      x.beginPath(); x.moveTo(sx, sy);
      x.bezierCurveTo(sx + (r() - 0.5) * 6, sy + len * 0.4, sx + (r() - 0.5) * 8, sy + len * 0.7, sx + (r() - 0.5) * 6, sy + len);
      x.stroke();
      fillEllC(x, `rgba(${col},0.8)`, sx + (r() - 0.5) * 4, sy + len, wdt * 0.9, wdt * 1.3);
    };
    if (GORE_EGG) for (let i = 0; i < GORE[0]; i++) { const [fx, fy] = ey[i % 2]; drip(fx * iw + (r() - 0.5) * 6, fy * ih + 3, 50 + r() * 90, GORE[1], 1.2 + r() * 1.8); }
    const mx = (ey[0][0] + ey[1][0]) / 2 * iw, my = (ey[0][1] + 0.035) * ih;
    if (GORE_EGG) for (let i = 0; i < GORE[2]; i++) drip(mx + (r() - 0.5) * 26, my + r() * 8, 20 + r() * 80, `${90 + r() * 50 | 0},8,6`, 1 + r() * 2.5);
    // órbitas mais fundas
    ey.forEach(([fx, fy]) => {
      const gr = x.createRadialGradient(fx * iw, fy * ih, 0, fx * iw, fy * ih, ih * 0.03);
      gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = gr; x.fillRect(fx * iw - ih * 0.03, fy * ih - ih * 0.03, ih * 0.06, ih * 0.06);
    });
    if (id === 'bon') {   // cicatrizes no olho direito e no canto direito da boca
      const ex = ey[1][0] * iw, eyy = ey[1][1] * ih;
      x.strokeStyle = 'rgba(20,14,12,0.9)'; x.lineWidth = 2;
      x.beginPath(); x.moveTo(ex - 2, eyy - 12); x.lineTo(ex + 3, eyy + 12); x.stroke();
      x.beginPath(); x.moveTo(ex + 4, eyy + 30); x.lineTo(ex + 14, eyy + 14); x.stroke();
    }
    }
    x.globalCompositeOperation = 'source-over';
    VAR[id] = c;
    const s = document.createElement('canvas'); s.width = iw; s.height = ih;
    const sx2 = s.getContext('2d');
    sx2.drawImage(c, 0, 0);
    sx2.globalCompositeOperation = 'source-in';
    sx2.fillStyle = '#000'; sx2.fillRect(0, 0, iw, ih);
    VSIL[id] = s;
  }
}

/* Desenha um animatrônico com a cabeça articulada. Pés em (cx, fy), altura h.
   p: tilt, nod, turn (-1..1), lean, flip, a, dark, sil, jitter,
      eyes ('paint' | 'off' | 'glow' | 'human'), look [x,y], eyeA, hat (cartola), faceless (rosto riscado) */
function drawAnim(id, cx, fy, h, p = {}) {
  const im = VAR[id] || IMG[id], sil = VSIL[id];
  if (!im) return;
  const R = RIG[id], iw = im.width, ih = im.height, w = h * iw / ih, sp = R.split;
  const a = p.a === undefined ? 1 : p.a, dark = p.sil ? 1 : (p.dark || 0);
  const part = (sy, sh, dx, dy, dw, dh) => {
    g.globalAlpha = a;
    if (!p.sil) g.drawImage(im, 0, sy, iw, sh, dx, dy, dw, dh);
    if (dark && sil) { g.globalAlpha = a * dark; g.drawImage(sil, 0, sy, iw, sh, dx, dy, dw, dh); }
  };
  g.save();
  g.translate(cx, fy);
  if (p.lean) g.rotate(p.lean);
  if (p.flip) g.scale(-1, 1);
  part(ih * sp, ih * (1 - sp), -w / 2, -h + h * sp, w, h * (1 - sp));
  g.translate(w * (R.px - 0.5), -h + h * sp + (p.nod || 0) * h * 0.025);
  g.rotate((p.tilt || 0) + (p.jitter || 0));
  if (p.turn) g.scale(1 - 0.28 * Math.abs(p.turn), 1);
  const ov = 0.012;                                   // sobreposição para esconder a emenda do pescoço
  part(0, ih * (sp + ov), -w * R.px, -h * sp, w, h * (sp + ov));
  g.globalAlpha = 1;
  const er = R.er * h, ea = (p.eyeA === undefined ? 1 : p.eyeA) * a;
  EYES[id].forEach(([fx, fyy], i) => {
    eye(p.eyes || 'paint', (fx - R.px) * w + (p.turn || 0) * er * 0.8, (fyy - sp) * h, er, R.iris, p.look || [0, 0], ea, i);
  });
  if (p.faceless) scribbleFace(id, w, h);
  if (p.hat) topHat(id, w, h);
  g.restore();
}

function eye(mode, x, y, r, iris, look, a, seed) {
  if (!GORE_EGG) return;                        // a imagem do personagem não muda (só no easter egg)
  if (mode === 'paint') return;
  g.save(); g.globalAlpha = a;
  fillEll('#050303', x, y, r * 1.3, r * 1.15);                     // órbita funda
  if (mode === 'glow') {
    g.shadowColor = '#fff4c8'; g.shadowBlur = Math.max(4, r * 3);
    fillEll('#fffbe6', x + look[0] * r * 0.4, y + look[1] * r * 0.3, Math.max(1.2, r * 0.28), Math.max(1.2, r * 0.28));
  } else if (mode === 'human') {
    // olhos humanos, injetados, que o "Bon" deixa nos animatrônicos possuídos
    const blink = Math.sin(performance.now() / 1000 * 0.7 + seed * 2) > 0.985;
    if (blink) {
      g.strokeStyle = '#2a1a14'; g.lineWidth = r * 0.25;
      g.beginPath(); g.moveTo(x - r, y); g.lineTo(x + r, y); g.stroke();
    } else {
      const gr = g.createRadialGradient(x, y, r * 0.1, x, y, r);
      gr.addColorStop(0, '#efe6d6'); gr.addColorStop(0.75, '#d4bfae'); gr.addColorStop(1, '#8a4a40');
      g.fillStyle = gr; ell(x, y, r, r * 0.82); g.fill();
      const rv = mulberry(seed * 31 + 7);
      g.strokeStyle = 'rgba(150,20,20,0.75)'; g.lineWidth = Math.max(0.5, r * 0.07);
      for (let k = 0; k < 7; k++) {
        const an = rv() * 6.28;
        g.beginPath(); g.moveTo(x + Math.cos(an) * r, y + Math.sin(an) * r * 0.82);
        g.quadraticCurveTo(x + Math.cos(an + 0.4) * r * 0.7, y + Math.sin(an + 0.4) * r * 0.6, x + Math.cos(an) * r * 0.45, y + Math.sin(an) * r * 0.4);
        g.stroke();
      }
      const ix = x + look[0] * r * 0.35, iy = y + look[1] * r * 0.25;
      fillEll(iris, ix, iy, r * 0.42, r * 0.42);
      fillEll('#000', ix, iy, r * 0.14, r * 0.14);                   // pupila contraída
      fillEll('rgba(255,255,255,0.8)', ix - r * 0.15, iy - r * 0.15, r * 0.08, r * 0.08);
    }
  }
  g.restore();
}

/* Coloca um animatrônico numa sala da câmera.
   pose 0: parado · 1: colado na lente · 2: cabeça quebrada de lado.
   Às vezes ele está de costas para a câmera e vira a cabeça de uma vez quando você olha. */
function place(a, x, fy, h, o = {}) {
  const stare = S.camT > 6;                                     // olhou demais: os olhos acendem
  const p = { dark: 0.55, eyes: 'glow', ...o, tilt: o.tilt === undefined ? a.tilt : o.tilt, turn: o.turn || 0 };
  if (o.dark !== undefined) p.dark = Math.max(0.5, o.dark);
  if (stare) { p.eyes = 'human'; p.look = [0, 0]; }
  if (a.pose === 2 && !o.noPose) p.tilt += a.id === 'sha' ? 1.5 : 1.05;
  if (a.pose === 1 && !o.noPose) {
    const R = RIG[a.id];
    h = 175 / R.split;
    fy = 175 + h - h * R.split * 0.5;
    x = (o.cx || 380) - h * (VAR[a.id] ? VAR[a.id].width / VAR[a.id].height : 0.4) * (R.px - 0.5);
    p.eyes = 'human'; p.dark = 0.45;
  }
  drawAnim(a.id, x, fy, h, p);
}

function snap(a) {
  if (a.snapD === undefined || !camUp()) return { turn: 0, tilt: 0 };
  if (S.camT < a.snapD) return { turn: 0.9, tilt: 0.28 };
  if (!a.snapped && g === G0) {
    a.snapped = true;
    AU.servo(a.side === 'L' ? -0.3 : 0.3);
    fx.glitch = Math.max(fx.glitch, 0.4);
  }
  const k = clamp((S.camT - a.snapD) / 0.1, 0, 1);
  return { turn: 0.9 * (1 - k), tilt: 0.28 * (1 - k) };
}

// tremor de stop-motion, como se faltassem quadros na fita
function twitch(a) {
  const sd = a.id.length * 7.3;
  const on = Math.sin(S.time * 2.3 + sd) * Math.sin(S.time * 3.7 + sd * 0.5) > 0.8;
  return { on, dx: on ? rand(-7, 7) : 0, tilt: on ? rand(-0.3, 0.3) : 0 };
}

// "não consigo lembrar do meu rosto": rabisco preto que se mexe sobre a cara
function scribbleFace(id, w, h) {
  const R = RIG[id], r = mulberry(Math.floor(performance.now() / 120));
  const cy = (EYES[id][0][1] - R.split) * h + h * 0.02, fw = w * 0.2, fh = h * 0.045;
  g.strokeStyle = 'rgba(8,4,4,0.92)'; g.lineWidth = Math.max(1, h * 0.004);
  g.beginPath();
  for (let i = 0; i < 26; i++) {
    const px = (r() - 0.5) * fw * 2, py = cy + (r() - 0.5) * fh * 2;
    if (i) g.lineTo(px, py); else g.moveTo(px, py);
  }
  g.stroke();
}

// cartola de mágico do Boozoo
function topHat(id, w, h) {
  const y = -h * RIG[id].split + h * 0.014, hw = w * 0.3, hh = h * 0.07;
  g.fillStyle = '#0c0a0a';
  g.fillRect(-hw * 0.5, y - hh, hw, hh);
  g.fillRect(-hw * 0.85, y - h * 0.006, hw * 1.7, h * 0.012);
  g.fillStyle = '#5a1010'; g.fillRect(-hw * 0.5, y - hh * 0.32, hw, hh * 0.18);
}

// imagem "derretendo" em faixas horizontais (desenhos infantis distorcidos)
function wavy(n, x, y, w, h, amp, rot = 0) {
  const im = IMG[n];
  if (!im) return;
  const strips = 8, t = performance.now() / 1000;
  g.save(); g.translate(x + w / 2, y + h / 2); g.rotate(rot);
  for (let i = 0; i < strips; i++) {
    const dx = Math.sin(t * 2.3 + i * 1.7) * amp + (Math.random() < 0.02 ? rand(-8, 8) : 0);
    g.drawImage(im, 0, im.height * i / strips, im.width, im.height / strips + 1,
      -w / 2 + dx, -h / 2 + h * i / strips, w, h / strips + 1);
  }
  g.restore();
}

// "cobre" a área com a imagem (como object-fit: cover), com deslocamento vertical
function cover(n, w, h, dy = 0, flip = false) {
  const im = IMG[n];
  if (!im) return false;
  const k = Math.max(w / im.width, h / im.height), iw = im.width * k, ih = im.height * k;
  g.save();
  if (flip) { g.translate(w, 0); g.scale(-1, 1); }
  g.drawImage(im, (w - iw) / 2, (h - ih) / 2 + dy, iw, ih);
  g.restore();
  return true;
}

/* ------------------------------------------- iluminação: breu + poças de luz */
const LM = document.createElement('canvas');
LM.width = OW; LM.height = H;
const lm = LM.getContext('2d');
function lighting(amb, lights, tint = '10,7,6') {
  amb = Math.min(1, amb * (camUp() && g === G0 ? 0.68 : g === G0 ? 0.9 : 0.75));
  lm.globalCompositeOperation = 'source-over';
  lm.clearRect(0, 0, OW, H);
  lm.fillStyle = `rgba(${tint},${amb})`;
  lm.fillRect(0, 0, OW, H);
  lm.globalCompositeOperation = 'destination-out';
  if (S && S.extraLight) { lights = lights.concat(S.extraLight); S.extraLight = null; }
  for (const L of lights) {
    lm.save(); lm.translate(L.x, L.y);
    if (L.rot) lm.rotate(L.rot);
    lm.scale(L.sx || 1, L.sy || 1);
    const gr = lm.createRadialGradient(0, 0, 0, 0, 0, L.r);
    gr.addColorStop(0, `rgba(0,0,0,${L.a})`);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    lm.fillStyle = gr; lm.fillRect(-L.r, -L.r, L.r * 2, L.r * 2);
    lm.restore();
  }
  g.drawImage(LM, 0, 0);
  // brilho colorido fraco das lâmpadas
  g.save(); g.globalCompositeOperation = 'lighter';
  for (const L of lights) {
    if (!L.col) continue;
    const gr = g.createRadialGradient(L.x, L.y, 0, L.x, L.y, L.r * 0.6);
    gr.addColorStop(0, L.col); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(L.x - L.r, L.y - L.r, L.r * 2, L.r * 2);
  }
  g.restore();
}
const flick = (p = 0.08) => Math.random() > p;

// baixa resolução real de câmera de segurança
const LR = document.createElement('canvas');
LR.width = 336; LR.height = 189;
const lr = LR.getContext('2d');
function lowres() {
  lr.drawImage(buf, 0, 0, LR.width, LR.height);
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
  g.imageSmoothingEnabled = true;
  g.drawImage(LR, 0, 0, W, H);
  g.restore();
}

/* =====================================================================
   ESTADO
   ===================================================================== */
// câmeras seguindo a planta de construcao.png ("FLOOR PLAN / FAN RECONSTRUCTION")
// r = retângulos da sala nas coordenadas da planta (1536x1024), usados no mapa e no clique
const CAMS = [
  { n: 1, id: 'STAGE', name: 'SHOWSTOPPERS STAGE', r: [[507, 220, 1029, 355]] },
  { n: 2, id: 'DINING', name: 'DINING AREA', r: [[437, 355, 1031, 622], [437, 242, 507, 355], [370, 522, 437, 685], [437, 622, 510, 685]] },
  { n: 3, id: 'BACKSTAGE', name: 'BACKSTAGE / MAINTENANCE', r: [[569, 24, 960, 218]] },
  { n: 4, id: 'STAFF', name: 'EMPLOYEES ONLY / LOCKER ROOM', r: [[962, 83, 1157, 220], [1029, 220, 1157, 304]] },
  { n: 5, id: 'OFFICES', name: "FELIX'S OFFICE", r: [[147, 522, 368, 658]] },
  { n: 6, id: 'CYBER', name: 'COMPUTER & TECHNICALS', r: [[912, 627, 1112, 685]] },
  { n: 7, id: 'BUNNY', name: 'KIDS AREA', r: [[452, 688, 741, 843]] },
  { n: 8, id: 'LOBBY', name: 'LOBBY', r: [[743, 688, 1015, 865]] },
  { n: 9, id: 'HALLB', name: 'HALLWAY B', r: [[1033, 437, 1181, 520], [1033, 520, 1112, 625], [1033, 306, 1117, 437]] },
  { n: 10, id: 'HALLA', name: 'HALLWAY A', r: [[510, 625, 910, 685]] },
  { n: 11, id: 'GAME', name: 'GAME ZONE / POKER MAZE', r: [[147, 296, 435, 520]] },
  { n: 12, id: 'GENERATOR', name: 'GENERATOR ROOM', r: [[1249, 90, 1459, 263]] },
  { n: 13, id: 'KITCHEN', name: 'KITCHEN', r: [[1181, 357, 1398, 622]] },
  { n: 14, id: 'BATH', name: 'RESTROOMS', r: [[263, 692, 450, 843]] },
  { n: 15, id: 'ALLEY', name: 'BACK ALLEY', r: [[1404, 440, 1500, 590]] },
  { n: 16, id: 'PARKING', name: 'ENTRANCE / PARKING', r: [[743, 870, 1015, 940]] },
];
const OFFICE_R = [1017, 690, 1250, 843];   // SECURITY (você)
// paredes da planta: [x0, y0, x1, y1, ...] em linha contínua (vãos = portas)
const WALLS = [
  [569, 218, 569, 24, 960, 24, 960, 115], [960, 150, 960, 218],                                       // backstage
  [960, 83, 1157, 83, 1157, 183], [1157, 215, 1157, 304, 1097, 304], [1057, 304, 1029, 304],            // employees only
  [1157, 183, 1249, 183], [1157, 215, 1249, 215],                                                       // passagem do gerador
  [1249, 183, 1249, 90, 1459, 90, 1459, 263, 1249, 263, 1249, 215],                                     // generator
  [507, 270, 507, 220, 1029, 220, 1029, 355, 995, 355], [507, 295, 507, 355, 545, 355],                   // palco
  [583, 222, 583, 296, 640, 318, 768, 330, 896, 318, 956, 296, 956, 222],                                // borda do palco
  [507, 242, 435, 242, 435, 400], [435, 430, 435, 520, 147, 520], [147, 395, 147, 296, 435, 296], [147, 425, 147, 658], // game zone
  [147, 658, 368, 658], [368, 520, 368, 560], [368, 590, 368, 685],                                      // felix
  [1031, 355, 1031, 622, 890, 622], [855, 622, 480, 622],                                                // salão
  [1117, 304, 1117, 435], [1031, 435, 1057, 435], [1097, 435, 1181, 435], [1031, 520, 1057, 520], [1097, 520, 1181, 520], // hallway b
  [1112, 520, 1112, 688],
  [1181, 460, 1181, 357, 1398, 357, 1398, 500], [1398, 530, 1398, 622, 1112, 622], [1181, 500, 1181, 622], // kitchen
  [1250, 622, 1250, 690],
  [510, 622, 510, 685], [910, 622, 910, 685], [350, 688, 515, 688], [545, 688, 780, 688], [875, 685, 1112, 685], // hallway a
  [263, 692, 263, 843, 765, 843], [263, 692, 450, 692, 450, 710], [450, 740, 450, 843], [352, 692, 352, 735],  // banheiros
  [741, 688, 741, 843],                                                                                    // art department
  [765, 843, 765, 866, 833, 866, 833, 836, 918, 836, 918, 866, 988, 866, 988, 843, 1250, 843],             // entrada
  [1015, 685, 1015, 843], [1112, 690, 1250, 690, 1250, 843],                                               // security
];
// câmeras marcadas na planta: [x, y, ângulo em graus da direção que apontam]
const CAM_MARKS = [[530, 250, 35], [1008, 270, 145], [398, 626, 40], [784, 709, 130], [966, 820, 235], [1220, 722, 150]];
const CAMLOC = {}, CAM_NAMES = {}, CAM = {};
CAMS.forEach(c => { CAMLOC[c.n] = c.id; CAM_NAMES[c.n] = c.name; CAM[c.id] = c.n; });
const NIGHT_AI = [null,
  { bon: 1, suzie: 3, sha: 2, ch: 1 },
  { bon: 3, suzie: 5, sha: 4, ch: 4 },
  { bon: 8, suzie: 10, sha: 10, ch: 10 },     // da noite 3 em diante, o jogo aperta de verdade
  { bon: 12, suzie: 14, sha: 14, ch: 15 },
  { bon: 16, suzie: 18, sha: 18, ch: 19 },
];
const DIFFS = [{ name: 'FÁCIL', ai: 0.65, drain: 0.85 }, { name: 'NORMAL', ai: 1, drain: 1 }, { name: 'DIFÍCIL', ai: 1.3, drain: 1.12 }, { name: 'PESADELO', ai: 1.65, drain: 1.25 }];
const NIGHT_LINES = [null,
  'Richie, zelador do turno da noite. A Bon\'s Burgers não tem guarda: só você e as câmeras. Vigie o palco do Boozoo. Feche as portas. Poupe energia.',
  'Se a Sha parar na sua porta, mantenha a porta fechada. Ela tem paciência. Você não precisa ter.',
  'Se ouvir passos na cozinha, não é o cozinheiro. O Wade não aparece desde o dia 30.',
  'O homem branco do salão não é um animatrônico. Se ele sumir da mesa, levante o monitor.',
  'Última noite antes de fecharem tudo. A Rosemary disse que vinha buscar umas coisas no backstage.',
];
// noite 1 = 15/07/1974 ... noite 5 = 19/07/1974 (a Bon's Burgers fecha no dia 20)
const tapeDate = () => `JUL. ${14 + Math.min(S ? S.night : 1, 5)} 1974`;
const DEATH_LINES = {
  bon: 'Bon te encontrou no escuro.',
  suzie: 'Banny entrou pela porta da esquerda.',
  sha: 'Sha cansou de esperar.',
  charles: 'Boozoo atravessou o Hallway B.',
  gbon: '',
};

const fx = { static: 0, floor: 0, glitch: 0, shake: 0, sat: 0.6 };
const mouse = { x: W / 2, y: H / 2, inBar: false };
let mode = 'loading';        // loading | menu | intro | play | jumpscare | over | win | crash
let S = null;
let menuBtns = [];
// volumes do menu SOM: 0 a 10, salvos no navegador
const SND_ROWS = [['geral', 'VOLUME GERAL'], ['efeitos', 'EFEITOS E SUSTOS'], ['ambiente', 'AMBIENTE DO PRÉDIO'], ['vozes', 'FITAS E VOZES'], ['chuvisco', 'CHUVISCO / ESTÁTICA']];
const SND = Object.assign({ geral: store.get('bonVol', 4), efeitos: 10, ambiente: 10, vozes: 10, chuvisco: 5 }, store.get('bonSnd', {}));
const SND_NODE = { geral: 'out', efeitos: 'master', ambiente: 'busAmb', vozes: 'busVoice', chuvisco: 'busNoise' };
function setSnd(k, v) {
  SND[k] = clamp(Math.round(v), 0, 10);
  store.set('bonSnd', SND);
  const n = AU[SND_NODE[k]];
  if (n) n.gain.setTargetAtTime(SND[k] / 10, AU.a.currentTime, 0.03);
  if (mode === 'play') caption(`VOLUME ${SND.geral * 10}%`, '#e8dcc8', 1.2);
  else if (AU.a && k !== 'chuvisco' && k !== 'ambiente') AU.blip();
}
const setVol = v => setSnd('geral', v);
const CFG = { diff: clamp(store.get('bonDiff', 1), 0, DIFFS.length - 1), from: 'menu' };
function openConfig(from) { CFG.from = from; setMode('config'); AU.blip(); }
const VOL = { get step() { return SND.geral; } };
let modeT = 0;
let postOff = false;         // canvas "contaminado" (aberto via file://) → sem filtro por pixel

function setMode(m) { mode = m; modeT = 0; }

function newNight(n) {
  const base = NIGHT_AI[Math.min(n, 5)], dm = DIFFS[CFG.diff].ai, ai = {};
  for (const k in base) ai[k] = Math.min(20, Math.round(base[k] * dm));
  const mk = (id, path, side, ai, iv, back) => ({ id, loc: path[0], path, side, ai, iv, back, tm: rand(2, 6), inside: false, inT: 0, seen: false, wait: 0, need: 0, breT: 2, sobT: 3, tilt: 0 });
  S = {
    night: n, time: 0, hour: 0, power: 100, usage: 1, drain: 0,
    doors: { L: false, R: false }, doorA: { L: 0, R: 0 }, lights: { L: false, R: false },
    monitor: false, monA: 0, cam: 1, pan: (OW - W) / 2, camBlack: 0,
    po: null, js: null, flick: 0,
    anims: [
      // todos começam no palco. Bon vai pelos bastidores, Suzie pela cozinha (porta esquerda),
      // Sha pelo salão e pelos banheiros até o corredor A (porta direita)
      mk('bon', ['STAGE', 'BACKSTAGE', 'STAFF', 'HALLB', 'LDOOR'], 'L', ai.bon, 6.2, 'BACKSTAGE'),
      mk('suzie', ['STAGE', 'DINING', 'KITCHEN', 'HALLB', 'LDOOR'], 'L', ai.suzie, 4.6, 'DINING'),
      mk('sha', ['STAGE', 'DINING', 'BATH', 'HALLA', 'RDOOR'], 'R', ai.sha, 5.5, 'DINING'),
    ],
    ch: { ai: ai.ch, stage: 0, tm: 5, lock: 0, outT: 0, run: false, runT: 0, runDur: 1.5, bangs: 0 },
    gb: { active: false, t: 0, cd: 1, done: false },
    sh: { cam: -1, t: 0, cd: rand(8, 15), drained: false, spot: null },
    rocketTilt: 0.3, deskRocket: 0.2, kitchenT: 1,
    tape: { on: true, i: -1, t: 2.5, line: '', who: '' },
    cap: null, watchT: 0, peek: null,
    hal: { cd: rand(40, 80), type: null, t: 0 },
  };
}

function startNight(n) {
  AU.init();
  AU.vol('voiceG', 1, 0.01);
  newNight(n);
  setMode('intro');
  fx.static = 1;
}

const anim = id => S.anims.find(a => a.id === id);
const animsAt = loc => S.anims.filter(a => a.loc === loc && !a.inside);
const camUp = () => S.monitor && S.monA >= 1;
const doorOf = side => side === 'L' ? 'LDOOR' : 'RDOOR';

/* =====================================================================
   CONTROLES DO ESCRITÓRIO
   ===================================================================== */
function sideBlocked(side) { return S.anims.some(a => a.inside && a.side === side); }

function toggleDoor(side) {
  if (S.po || S.monitor) return;
  if (sideBlocked(side)) { AU.fail(); return; }
  S.doors[side] = !S.doors[side];
  AU.door(side);
}

function toggleLight(side) {
  if (S.po || S.monitor) return;
  if (sideBlocked(side)) { AU.fail(); S.flick = 0.3; return; }
  const other = side === 'L' ? 'R' : 'L';
  const was = S.lights[side];
  S.lights[side] = !was;
  S.lights[other] = false;
  AU.lightClick();
  if (S.lights[side]) checkStinger(side);
  // "o Shadow Man me vê quando as luzes apagam"
  else if (was && !S.anims.some(a => a.loc === doorOf(side)) && Math.random() < 0.08) {
    S.peek = { side, t: 0.6 };
    AU.whisper(side === 'L' ? -0.8 : 0.8);
    caption('ELE ME VÊ QUANDO AS LUZES APAGAM', '#9a9a90', 2);
  }
}

function checkStinger(side) {
  const a = S.anims.find(a => a.loc === doorOf(side));
  if (!a || a.seen) return;
  a.seen = true;
  AU.stinger();
  fx.glitch = Math.max(fx.glitch, 0.6);
  if (a.id === 'sha') { caption('VOCÊ ME ACHOU.', '#c83a2a'); AU.whisper(0.8); }
}

function caption(text, col = '#e8dcc8', t = 2.5) { S.cap = { text, col, t }; }

function setMonitor(up) {
  if (S.po || mode !== 'play' || S.monitor === up) return;
  S.monitor = up;
  AU.monitor(up);
  fx.static = Math.max(fx.static, 0.25);
  fx.glitch = Math.max(fx.glitch, 0.25);
  if (up) {
    S.lights.L = S.lights.R = false;
    S.deskRocket = rand(-0.7, 0.7);                 // a pelúcia nunca está como você deixou
    armSnaps();
    if (S.gb.active) {
      // levantou a tempo: o Gbon Man some do escritório e volta pra mesa
      S.gb.active = false; S.gb.done = true;
      fx.static = 1; fx.glitch = 1;
    }
  }
}

function armSnaps() {
  S.camT = 0;
  S.anims.forEach(a => { a.snapped = false; a.snapD = Math.random() < 0.55 ? rand(0.35, 1.3) : undefined; });
  if (S.monitor) rollOdd(S.cam);
}

function switchCam(c) {
  if (!camUp() || c === S.cam) return;
  S.cam = c;
  armSnaps();
  AU.camSwitch();
  fx.static = Math.max(fx.static, 0.3);
  fx.glitch = Math.max(fx.glitch, 0.35);
  rollOdd(c);
  if (c === CAM.BACKSTAGE) S.rocketTilt = rand(-0.5, 0.6);     // ele nunca está na mesma posição
}

/* =====================================================================
   IA
   ===================================================================== */
function moveTo(a, loc) {
  const from = a.loc;
  a.loc = loc;
  a.seen = false;
  a.tilt = rand(-0.18, 0.18);
  const pr = Math.random();
  a.pose = pr < 0.55 ? 0 : pr < 0.75 ? 1 : 2;
  // Sha espera muito; Suzie tenta a maçaneta um pouco e desiste chorando
  if (loc === 'RDOOR' || loc === 'LDOOR') { a.wait = 0; a.need = a.id === 'sha' ? rand(22, 40) : a.id === 'suzie' ? rand(9, 15) : 0; a.sobT = 1; }
  fx.glitch = Math.max(fx.glitch, 0.45);
  if (S.monitor) fx.static = Math.max(fx.static, 0.3);
  if (camUp() && (CAMLOC[S.cam] === from || CAMLOC[S.cam] === loc)) {
    S.camBlack = rand(0.8, 1.6);
    fx.static = 1;
  }
  const pan = a.side === 'L' ? -0.7 : 0.7;
  if (loc === 'HALLA' || loc === 'HALLB') AU.walk(pan, 0.18, 3);
  else if (loc === 'LDOOR' || loc === 'RDOOR') AU.walk(pan, 0.4, 2);
  else AU.walk(pan * 0.3, 0.07, 2);
  if (a.id === 'bon') AU.laugh(pan * 0.5);
}

function tryMove(a) {
  if (rand(20) >= a.ai) return;
  if (a.id === 'bon' && camUp() && CAMLOC[S.cam] === a.loc) return;   // Bon congela quando observado
  const doorLoc = a.path[a.path.length - 1];
  if (a.loc === doorLoc) {
    if (S.doors[a.side]) {
      if (a.id === 'sha' && a.wait < a.need) return;                   // a Sha demora a sair
      moveTo(a, a.back);
    } else if (S.monitor) {
      a.inside = true; a.inT = 0; a.loc = 'OFFICE';
      S.lights[a.side] = false;
      AU.groan(a.side === 'L' ? -0.4 : 0.4);
    }
    return;
  }
  let idx = a.path.indexOf(a.loc);
  if (a.id === 'suzie' && idx > 1 && Math.random() < 0.15) idx -= 2;
  const next = a.path[idx + 1];
  if (next === doorLoc && S.anims.some(b => b !== a && (b.loc === next || (b.inside && b.side === a.side)))) return;
  moveTo(a, next);
}

function rampAI(h) {
  const inc = ids => ids.forEach(id => { if (id === 'ch') S.ch.ai++; else anim(id).ai++; });
  if (h === 2) inc(['suzie', 'sha', 'ch']);
  if (h === 3 || h === 4) inc(['bon', 'suzie', 'sha', 'ch']);
}

function updateCharles(dt) {
  const c = S.ch;
  if (c.run) {
    c.runT += dt;
    if (c.runT >= c.runDur) {
      if (S.doors.L) {
        AU.bang();
        S.power -= 1 + c.bangs * 5;
        c.bangs++;
        c.run = false; c.stage = randi(0, 1); c.outT = 0;
        fx.shake = 0.6; fx.glitch = 1;
      } else jumpscare('charles');
    }
    return;
  }
  if (c.stage >= 3) {
    c.outT += dt;
    if (c.outT > 7 || (camUp() && S.cam === CAM.HALLB)) {
      c.run = true; c.runT = 0;
      AU.run();
      fx.glitch = Math.max(fx.glitch, 0.7);
    }
    return;
  }
  // olhar as câmeras com frequência segura o Charles no palco
  if (S.monitor) c.lock = rand(0.8, 5); else c.lock -= dt;
  c.tm -= dt;
  if (c.tm <= 0) {
    c.tm = 5;
    if (!S.monitor && c.lock <= 0 && rand(20) < c.ai) {
      c.stage++; c.outT = 0;
      fx.glitch = Math.max(fx.glitch, 0.4);
      if (c.stage === 3) AU.groan(-0.6);
    }
  }
}

function updateGbon(dt) {
  const gb = S.gb;
  if (gb.active) {
    gb.t += dt;
    fx.static = Math.max(fx.static, Math.random() < 0.12 ? 0.7 : 0.18);
    fx.glitch = Math.max(fx.glitch, 0.45);
    if (gb.t > 2.0 && !gb.hold) jumpscare('gbon');
    return;
  }
  if (gb.done) return;
  gb.cd -= dt;
  if (gb.cd <= 0) {
    gb.cd = 1;
    if (!S.monitor && S.hour >= 1 && Math.random() < 0.0009 * (1 + S.night * 0.3)) spawnGbon();
  }
}
function spawnGbon() { S.gb.active = true; S.gb.t = 0; fx.static = 1; }

// lugares do Shadow: fundo do corredor ou grudado no teto
const SH_SPOTS = {
  9: [{ x: 392, fy: 238, h: 62, a: 0.5 }, { x: 300, fy: 6, h: 70, a: 0.4, flipY: true }],
  10: [{ x: 368, fy: 238, h: 62, a: 0.5 }, { x: 470, fy: 4, h: 70, a: 0.4, flipY: true }],
  3: [{ x: 228, fy: 250, h: 120, a: 0.5 }],
  4: [{ x: 700, fy: 262, h: 140, a: 0.45 }],
  7: [{ x: 538, fy: 240, h: 120, a: 0.5 }],
  5: [{ x: 92, fy: 300, h: 170, a: 0.45 }],
  2: [{ x: 650, fy: 290, h: 120, a: 0.5 }],
  13: [{ x: 232, fy: 218, h: 140, a: 0.5 }],
  12: [{ x: 160, fy: 300, h: 120, a: 0.45 }, { x: 380, fy: 74, h: 80, a: 0.35, flipY: true }],
  15: [{ x: 380, fy: 258, h: 70, a: 0.55 }],
};
function spawnShadow(cam) {
  const sh = S.sh;
  sh.cam = cam; sh.spot = pick(SH_SPOTS[cam]);
  sh.t = rand(7, 14); sh.drained = false;
}
function updateShadow(dt) {
  const sh = S.sh;
  if (sh.cam < 0) {
    sh.cd -= dt;
    if (sh.cd <= 0) {
      sh.cd = rand(12, 28);
      if (Math.random() < 0.5) spawnShadow(pick([9, 9, 10, 3, 4, 5, 12, 15]));
    }
    return;
  }
  sh.t -= dt;
  if (sh.t <= 0) { sh.cam = -1; return; }
  if (camUp() && S.cam === sh.cam) {
    fx.glitch = Math.max(fx.glitch, 0.25 + Math.random() * 0.3);
    if (Math.random() < 0.02) { fx.static = Math.max(fx.static, 0.6); fx.glitch = 1; }
    if (!sh.drained) { sh.drained = true; S.power -= 2; AU.drone(); }
  }
}

/* -------------------------------------------------------- queda de energia */
function startPowerOut() {
  S.power = 0;
  S.po = { ph: 1, t: 0, dur: rand(3, 7), beat: 0, note: 0, wob: 8, eye: 0 };
  ['L', 'R'].forEach(s => { if (S.doors[s]) AU.door(s); S.doors[s] = false; S.lights[s] = false; });
  S.monitor = false;
  S.tape.on = false; S.tape.line = ''; AU.vol('voiceG', 0, 0.05);
  AU.powerDown();
  fx.glitch = 1;
}

function updatePowerOut(dt) {
  const po = S.po;
  po.t += dt;
  if (po.ph === 1 && po.t > po.dur) {
    po.ph = 2; po.t = 0; po.dur = rand(6, 16);
  } else if (po.ph === 2) {
    po.beat -= dt;
    if (po.beat <= 0) {
      AU.musicNote(MELODY[po.note % MELODY.length], po.wob);
      po.note++; po.wob += 5;
      po.beat = 0.3 + rand(0.15);
      po.eye = 1;
    }
    po.eye = Math.max(0, po.eye - dt * 2.5);
    if (po.t > po.dur) { po.ph = 3; po.t = 0; po.dur = rand(1.5, 4); }
  } else if (po.ph === 3 && po.t > po.dur) {
    jumpscare('bon');
  }
}

/* -------------------------------------------------------- jumpscare & fim */
function jumpscare(who) {
  if (mode !== 'play') return;
  S.js = { who, t: 0 };
  S.monitor = false;
  setMode('jumpscare');
  AU.scream();
  if (who === 'gbon') { AU.drone(); AU.burst({ f: 3000, type: 'highpass', dur: 1.5, vol: 1 }); }
  AU.vol('amb', 0, 0.05); AU.vol('buzzG', 0); AU.vol('hissG', 0);
  AU.roomTone(null);
}

function winNight() {
  setMode('win');
  AU.vol('amb', 0, 0.3); AU.vol('buzzG', 0); AU.vol('hissG', 0);
  AU.roomTone(null);
  AU.chime();
  store.set('bonNight', Math.min(5, Math.max(store.get('bonNight', 1), S.night + 1)));
}

/* =====================================================================
   UPDATE
   ===================================================================== */
function update(dt) {
  modeT += dt;
  fx.static = Math.max(fx.floor, fx.static - dt * 2.2);
  fx.glitch = Math.max(0, fx.glitch - dt * 1.6);
  fx.shake = Math.max(0, fx.shake - dt);
  fx.floor = 0.012;
  fx.sat = 1.08;

  if (mode === 'loading') {
    if (loaded >= ASSETS.length) { buildVariants(); setMode('menu'); if (DEBUG) debugScene(); }
  } else if (mode === 'pause') {
    fx.floor = 0; fx.static = 0; fx.glitch = 0;
  } else if (mode === 'menu' || mode === 'config') {
    fx.floor = 0.03; fx.sat = 0.95;
    if (Math.random() < 0.004) fx.glitch = 0.6;
    if (AU.a) AU.vol('amb', 0.35, 0.5);
  } else if (mode === 'intro') {
    if (modeT > 4.5) { setMode('play'); AU.vol('amb', 1, 0.8); fx.static = 1; }
  } else if (mode === 'play') {
    updatePlay(dt);
  } else if (mode === 'jumpscare') {
    S.js.t += dt;
    if (S.js.hold) S.js.t = Math.min(S.js.t, 0.45);
    fx.glitch = S.js.t < 0.2 ? 1 : 0.5;
    fx.static = S.js.who === 'gbon' ? 0.12 + Math.random() * 0.3 : 0.03 + Math.random() * 0.08;
    fx.shake = 0.3;
    if (S.js.t > 1.3) {
      if (S.js.who === 'gbon') {
        setMode('crash');
        AU.crashBuzz(true);
        document.title = 'bonsburgers.exe (Não está respondendo)';
      } else { setMode('over'); fx.static = 1; }
    }
  } else if (mode === 'win') {
    if (S.night >= 5 && modeT > 5.5) startFinale();
  } else if (mode === 'finale') {
    updateFinale(dt);
  } else if (mode === 'over') {
    fx.floor = modeT < 2 ? 0.75 : 0.45;
    AU.vol('staticG', fx.static * 0.3);
  } else if (mode === 'crash') {
    if (modeT < 2.4) { fx.glitch = 0.8; fx.floor = 0; fx.static = 0; }
    else if (AU.crashSrc) AU.crashBuzz(false);
    if (modeT > 12) exitCrash();
  }

  if (AU.a && mode !== 'over') {
    const loud = mode === 'play' && S.gb.active ? 0.9 : 0;
    AU.vol('staticG', Math.min(1, fx.static * 0.3 + loud));
  }
}

function updatePlay(dt) {
  S.time += dt;
  const h = Math.floor(S.time / HOUR);
  if (h > S.hour) { S.hour = h; rampAI(h); }
  if (S.time >= 6 * HOUR) { winNight(); return; }

  if (!S.po) {
    S.usage = 1 + (S.doors.L ? 1 : 0) + (S.doors.R ? 1 : 0) + (S.lights.L || S.lights.R ? 1 : 0) + (S.monitor ? 1 : 0);
    S.drain = (0.16 + (S.usage - 1) * 0.14 + (S.night - 1) * 0.02) * DIFFS[CFG.diff].drain * PACE;
    S.power -= S.drain * dt;
    if (S.power <= 0) startPowerOut();
  }

  if (!S.monitor) {
    if (mouse.x < 150) S.pan -= (150 - mouse.x) / 150 * 420 * dt;
    if (mouse.x > W - 150) S.pan += (mouse.x - (W - 150)) / 150 * 420 * dt;
    if (keys.ArrowLeft) S.pan -= 380 * dt;
    if (keys.ArrowRight) S.pan += 380 * dt;
    S.pan = clamp(S.pan, 0, OW - W);
  }

  ['L', 'R'].forEach(s => { S.doorA[s] = clamp(S.doorA[s] + (S.doors[s] ? 5 : -5) * dt, 0, 1); });
  S.monA = clamp(S.monA + (S.monitor ? 4 : -4) * dt, 0, 1);
  S.camBlack = Math.max(0, S.camBlack - dt);
  if (camUp()) S.camT = (S.camT || 0) + dt;
  S.flick = Math.max(0, S.flick - dt);

  if (S.cap && (S.cap.t -= dt) <= 0) S.cap = null;
  if (S.po) { updatePowerOut(dt); ambience(dt); updateAudioBeds(); return; }
  updateTape(dt);

  for (const a of S.anims) {
    if (a.inside) {
      a.inT += dt;
      if (!S.monitor && S.monA <= 0) { jumpscare(a.id); return; }
      if (a.inT > 18) setMonitor(false);
      continue;
    }
    if (a.loc === doorOf(a.side)) {
      if (S.doors[a.side]) a.wait += dt;
      if (a.id === 'sha' && (a.breT -= dt) <= 0) { a.breT = rand(2.5, 5); AU.breath(0.75); }
      if (a.id === 'bon' && (a.sobT -= dt) <= 0) { a.sobT = rand(4, 8); AU.sob(-0.8); }          // o Bon chora
      if (a.id === 'suzie' && S.doors.R && (a.sobT -= dt) <= 0) { a.sobT = rand(1.4, 2.8); AU.rattle(0.8); }
      if (a.need && a.wait >= a.need && S.doors[a.side]) {                                       // desistiu
        if (a.id === 'suzie') AU.sob(0.8);
        moveTo(a, a.back);
        continue;
      }
    }
    a.tm -= dt;
    if (a.tm <= 0) { a.tm = a.iv; tryMove(a); }
  }
  updateEvents(dt);
  updateCharles(dt);
  if (mode !== 'play') return;
  updateGbon(dt);
  if (mode !== 'play') return;
  updateShadow(dt);

  if (camUp()) {
    fx.sat = 1.08;                      // fita colorida, cor escorrendo
    fx.floor = 0.005 + S.hour * 0.005;  // quase limpo; o chuvisco forte é só nos sustos
    if (S.cam === CAM.KITCHEN) {
      fx.floor = 0.05;                  // câmera velha da cozinha, a pior do prédio
      S.kitchenT -= dt;
      if (S.kitchenT <= 0) {
        S.kitchenT = rand(0.5, 1.3);
        if (animsAt('KITCHEN').length) { AU.step(0.25, 0.4, true); if (Math.random() < 0.25) AU.clatter(); }
        else if (Math.random() < 0.15) AU.burst({ f: rand(800, 2000), q: 30, dur: 0.6, vol: 0.05 });
      }
    }
  }
  if (S.camBlack > 0) fx.floor = 0.6;
  ['L', 'R'].forEach(s => { if (S.lights[s]) checkStinger(s); });
  updateAudioBeds();
}

function updateEvents(dt) {
  ambience(dt);
  S.watchT = camUp() && S.cam === CAM.STAGE ? S.watchT + dt : 0;
  if (S.peek && (S.peek.t -= dt) <= 0) S.peek = null;
  updateOdd(dt);
  if (!camUp() && !S.po && (!S.odd || !S.odd.office) && Math.random() < dt / 70) { S.odd = { office: true, t: 0, dur: 4.5, cam: -1, type: 'office' }; AU.servo(0.8); }
  if (S.odd && S.odd.office) { S.odd.t += dt; if (S.odd.t > S.odd.dur) S.odd = null; }
  if (camUp() && S.cam === CAM.BACKSTAGE && Math.random() < dt * 0.1) AU.giggle();         // Edd e Molly no Rocket
  const h = S.hal;
  if (h.type) { if ((h.t -= dt) <= 0) h.type = null; }
  else if (!S.monitor && (h.cd -= dt) <= 0) {
    h.cd = rand(35, 80);
    h.type = pick(['poster', 'clock']);
    h.t = h.type === 'clock' ? 1.4 : rand(0.25, 0.5);
    fx.glitch = Math.max(fx.glitch, 0.5);
    AU.whisper(rand(-0.5, 0.5));
  }
}

// som de cada sala quando vista na câmera
const ROOMTONE = { GENERATOR: 'GENERATOR', ALLEY: 'RAIN', PARKING: 'RAIN', BATH: 'BUZZ', KITCHEN: 'FRIDGE', CYBER: 'COMPUTER', BACKSTAGE: 'HUM', STAFF: 'HUM', OFFICES: 'HUM' };
// tema de "atração" do fliperama BUNNYFARM
const CHIPTUNE = [0, 4, 7, 12, 7, 4, 0, -5, -3, 0, 4, 2, 0, -1, 0, null, 0, 3, 7, 3, 0, -2, -5, null];

// o prédio nunca fica em silêncio
function ambience(dt) {
  const A = S.amb || (S.amb = { creak: rand(4, 9), thump: rand(10, 20), mel: rand(40, 80), whisper: rand(25, 50), kids: rand(60, 120), scrape: rand(15, 30), heart: 0, room: 0, chip: 0 });
  if ((A.creak -= dt) <= 0) { A.creak = rand(6, 16); AU.creak(rand(-1, 1)); }
  if ((A.thump -= dt) <= 0) { A.thump = rand(12, 28); AU.thump(rand(-1, 1)); }
  if ((A.mel -= dt) <= 0) { A.mel = rand(50, 110); AU.farMelody(); }
  if ((A.whisper -= dt) <= 0) { A.whisper = rand(30, 70); AU.whisper(rand(-1, 1)); }
  if ((A.kids -= dt) <= 0) { A.kids = rand(70, 140); AU.giggle(); }
  if ((A.scrape -= dt) <= 0) { A.scrape = rand(18, 40); AU.scrape(rand(-1, 1)); }
  // o coração acelera com alguém na porta, o Boozoo correndo ou a energia no fim
  const danger = (S.anims.some(a => a.inside || a.loc === 'LDOOR' || a.loc === 'RDOOR') ? 0.6 : 0)
    + (S.power < 20 ? 0.4 : 0) + (S.ch.run ? 0.6 : 0) + (S.po ? 0.5 : 0);
  if (danger > 0 && (A.heart -= dt) <= 0) { A.heart = lerp(1.1, 0.45, clamp(danger, 0, 1)); AU.heartbeat(0.25 + Math.min(1, danger) * 0.2); }
  if (!camUp() || (A.room -= dt) > 0) return;
  A.room = 0.15;
  const id = CAMLOC[S.cam];
  if (id === 'BATH' && Math.random() < 0.25) AU.drip();
  if (id === 'CYBER' && Math.random() < 0.2) AU.beep();
  if (id === 'GENERATOR' && Math.random() < 0.04) AU.zap();
  if (id === 'BUNNY' && Math.random() < 0.02) AU.giggle();
  if (id === 'GAME') { const n = CHIPTUNE[A.chip++ % CHIPTUNE.length]; if (n !== null) AU.chip(n); }
}

// fitas deixadas pela engenheira Susan Woodings (CyberFun Tech)
const TAPES = [null,
  ['Alô? Aqui é Susan Woodings, engenharia da CyberFun Tech.',
    'Richie, se você está ouvindo isso, é o seu primeiro turno na Bon\'s Burgers.',
    'Os Showstoppers ficam em modo livre à noite. Se não andarem, os servos travam.',
    'Às vezes eles param na porta da sua sala. É um defeito no reconhecimento facial.',
    'Feche a porta e eles voltam para o palco. Quase sempre.',
    'Fique de olho no palco do Boozoo. Ele corre quando ninguém está olhando.',
    'E não gaste energia à toa. O gerador é de 1973. Boa noite.'],
  ['Oi de novo. Susan.',
    'A Sha está com um defeito. Quando ela para na porta, ela não vai embora.',
    'Ela fica ali, esperando. Como se fosse esconde-esconde.',
    'Deixe a porta fechada até ela desistir. Ela sempre desiste. Uma hora.',
    'A Banny mexe na maçaneta. E chora quando não consegue abrir.',
    'Eu programei o choro. Tenho quase certeza de que fui eu.'],
  ['Noite três. Achei a fita de manutenção do Boozoo.',
    'Tem uma voz nela. Repetindo um nome. Charles.',
    'O Charles Brook cuida dos computadores. Ele diz que o Boozoo chama o nome dele à noite.',
    'Se você vir o Boozoo sem rosto... esquece. Não tem como ele ficar sem rosto.',
    'O Bon chorou hoje no palco. Animatrônicos não choram. Não existe essa função.'],
  ['O homem de branco no salão não está no nosso inventário.',
    'Ninguém sabe quem colocou ele naquela mesa. Ele só fica sentado.',
    'Se a cadeira dele estiver vazia, levante o monitor. Não olhe para ele.',
    'E se as luzes apagarem e você vir alguém todo de preto... ele só observa.',
    'Ele estava aqui quando o Jack sumiu. Ele sempre está.'],
  ['Vou deixar esta fita gravando. Estou nos bastidores.',
    'O Bon saiu do palco sozinho. Ele está andando atrás de mim.',
    'Bon? Você não devia estar aqui. Volte para o palco.',
    'Hoje é dia 30. Tem festa de aniversário amanhã cedo.',
    'Ele disse que vai me deixar bonita.',
    '#SNAP'],
  ['@Você ficou.', '@Eu posso te deixar bonito.', '@Igual a eles.'],
];

function updateTape(dt) {
  const tp = S.tape;
  if (!tp.on || (tp.t -= dt) > 0) return;
  const lines = TAPES[Math.min(S.night, 5)];
  if (++tp.i >= lines.length) { tp.on = false; tp.line = ''; return; }
  const L = lines[tp.i];
  if (L === '#SNAP') {
    AU.snap(); AU.vol('voiceG', 0, 0.01);
    fx.glitch = 1; fx.static = 1;
    tp.line = ''; tp.t = 3;
    return;
  }
  const bonVoice = L[0] === '@';
  tp.line = bonVoice ? L.slice(1) : L;
  tp.who = bonVoice ? '? ? ?' : 'FITA · S. WOODINGS · JUN. 1974';
  tp.t = 1.4 + tp.line.length * 0.055;
  AU.speak(tp.t - 0.7, bonVoice ? 0.55 : 1.3);
}

function stopTape() {
  if (!S.tape.on) return;
  S.tape.on = false; S.tape.line = '';
  AU.vol('voiceG', 0, 0.02);
  AU.blip();
}

function updateAudioBeds() {
  if (!AU.a) return;
  const lit = !S.po && (S.lights.L || S.lights.R);
  AU.vol('buzzG', lit ? 0.05 + Math.random() * 0.02 : 0);
  AU.vol('hissG', camUp() ? 0.035 : 0);
  AU.roomTone(camUp() && !S.po ? ROOMTONE[CAMLOC[S.cam]] || null : null);
}

// ?debug&cena=cam1..cam8 | luzL | luzR | gbon | low | js_bon/js_suzie/js_sha/js_charles (&ch=0..3, &olhar)
function debugScene() {
  const sc = new URLSearchParams(location.search).get('cena');
  if (!sc) return;
  if (sc === 'menu') return;
  if (sc === 'som') { setMode('config'); return; }
  if (sc === 'pausa') { newNight(2); setMode('pause'); return; }
  newNight(1); setMode('play');
  S.tape.on = false;
  if (/[?&]olhar/.test(location.search)) S.watchT = 12;
  S.anims.forEach(a => { a.ai = 0; }); S.ch.ai = 0;
  anim('bon').loc = 'HALLB'; anim('suzie').loc = 'LOBBY';
  Object.assign(anim('sha'), { loc: 'RDOOR', need: 1e9 });
  if (sc.startsWith('cam')) {
    const c = +sc.slice(3);
    S.monitor = true; S.monA = 1; S.cam = c;
    if (c === CAM.STAGE) anim('bon').loc = anim('suzie').loc = anim('sha').loc = 'STAGE';
    if (c === CAM.DINING) anim('suzie').loc = anim('sha').loc = 'DINING';
    if (c === CAM.STAFF) anim('bon').loc = 'STAFF';
    if (c === CAM.CYBER) anim('suzie').loc = 'CYBER';
    if (c === CAM.BUNNY) anim('suzie').loc = 'BUNNY';
    if (c === CAM.BATH) Object.assign(anim('sha'), { loc: 'BATH' });
    if (c === CAM.KITCHEN) anim('suzie').loc = 'KITCHEN';
    if (c === CAM.BACKSTAGE) anim('bon').loc = 'BACKSTAGE';
    if (c === CAM.HALLB && /[?&]suzie/.test(location.search)) anim('suzie').loc = 'HALLB';
    if (SH_SPOTS[c] && !/[?&]odd=/.test(location.search)) { spawnShadow(c); S.sh.t = 1e9; }
    const od = /[?&]odd=(\w+)/.exec(location.search);
    if (od) { rollOdd(c, od[1]); S.odd.t = 0.7; S.odd.dur = 999; S.odd.gone = false; }
  }
  if (sc === 'luzR') { S.lights.R = true; S.pan = OW - W; }
  if (sc === 'luzL') { anim('bon').loc = 'LDOOR'; S.lights.L = true; S.pan = 0; }
  if (sc === 'gbon') { spawnGbon(); S.gb.hold = true; }
  if (sc === 'final') { S.night = 5; startFinale(); const ft = /[?&]ft=([\d.]+)/.exec(location.search); if (ft) FIN.dbg = +ft[1]; }
  if (/[?&]fecha/.test(location.search)) { S.doors.L = true; S.doorA.L = 0.6; }
  const pn = /[?&]pan=(\d+)/.exec(location.search);
  if (pn) S.pan = +pn[1];
  if (sc === 'office' && /[?&]odd/.test(location.search)) S.odd = { office: true, t: 1, dur: 999, cam: -1, type: 'office' };
  if (sc === 'low') S.power = 20;
  const ch = /[?&]ch=(\d)/.exec(location.search);
  if (ch) S.ch.stage = +ch[1];
  if (sc.startsWith('js_')) { jumpscare(sc.slice(3)); S.js.hold = true; }
}

function exitCrash() {
  AU.crashBuzz(false);
  document.title = 'Bon\'s Burgers — Turno da Noite';
  setMode('menu');
  fx.static = 1;
}

/* =====================================================================
   DESENHO: helpers
   ===================================================================== */
function ell(x, y, rx, ry, rot = 0) { g.beginPath(); g.ellipse(x, y, Math.abs(rx), Math.abs(ry), rot, 0, Math.PI * 2); }
function fillEll(col, x, y, rx, ry, rot = 0) { g.fillStyle = col; ell(x, y, rx, ry, rot); g.fill(); }
function quad(pts, col) {
  g.fillStyle = col; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.closePath(); g.fill();
}
function txt(s, x, y, size, col, align = 'left', alpha = 1) {
  g.globalAlpha = alpha;
  g.font = `${size}px ${FONT}`;
  g.fillStyle = col; g.textAlign = align; g.textBaseline = 'alphabetic';
  g.fillText(s, x, y);
  g.globalAlpha = 1;
}
function grime(seed, n, rx, ry, cx = 0, cy = 0) {
  const r = mulberry(seed);
  for (let i = 0; i < n; i++) {
    const a = r() * 6.28, d = Math.sqrt(r());
    g.fillStyle = `rgba(20,10,5,${0.15 + r() * 0.4})`;
    ell(cx + Math.cos(a) * d * rx, cy + Math.sin(a) * d * ry, 2 + r() * 9, 1 + r() * 6, r() * 3);
    g.fill();
  }
}
function checkerFloor(vx, vy, bottom, tile, A, B, n = 18) {
  for (let k = 0; k < n; k++) {
    const z0 = 1 + k * 0.45, z1 = 1 + (k + 1) * 0.45;
    const t0 = 1 / z0, t1 = 1 / z1;
    const y0 = vy + (bottom - vy) * t0, y1 = vy + (bottom - vy) * t1;
    for (let i = -16; i < 16; i++) {
      const xa = i * tile, xb = (i + 1) * tile;
      quad([[vx + xa * t0, y0], [vx + xb * t0, y0], [vx + xb * t1, y1], [vx + xa * t1, y1]], ((i + k) & 1) ? A : B);
    }
  }
}
let wallPat = null;
function wallFill(x, y, w, h, oy = 0) {
  if (!wallPat && IMG.wall) wallPat = g.createPattern(IMG.wall, 'repeat');
  g.save();
  g.translate(0, oy);
  g.fillStyle = wallPat || '#8a8a84';
  g.fillRect(x, y - oy, w, h);
  g.restore();
}
// toalha xadrez vermelho e branco do salão
const GING = document.createElement('canvas');
GING.width = GING.height = 12;
(() => {
  const c = GING.getContext('2d');
  c.fillStyle = '#d8d0c0'; c.fillRect(0, 0, 12, 12);
  c.fillStyle = 'rgba(160,20,20,0.6)'; c.fillRect(0, 0, 6, 12); c.fillRect(0, 0, 12, 6);
})();
let gingPat = null;
// desenho infantil feito à mão (giz de cera)
function crayonSheet(x, y, w, h, seed, rot) {
  const r = mulberry(seed);
  g.save(); g.translate(x, y); g.rotate(rot);
  g.fillStyle = '#cfc7b2'; g.fillRect(0, 0, w, h);
  const cols = ['#2a3a8a', '#7a1a1a', '#1a1a1a', '#5a2a7a', '#2a6a3a'];
  g.lineWidth = 2;
  for (let k = 0; k < 2; k++) {
    g.strokeStyle = cols[Math.floor(r() * cols.length)];
    const cx = w * (0.3 + k * 0.4), cy = h * 0.4;
    g.beginPath(); g.arc(cx, cy, w * 0.12, 0, 6.28); g.stroke();
    g.beginPath();
    g.moveTo(cx - 3, cy - w * 0.12); g.lineTo(cx - 5, cy - w * 0.35);
    g.moveTo(cx + 3, cy - w * 0.12); g.lineTo(cx + 5, cy - w * 0.35);
    g.moveTo(cx, cy + w * 0.12); g.lineTo(cx, cy + h * 0.35);
    g.moveTo(cx - w * 0.12, cy + h * 0.2); g.lineTo(cx + w * 0.12, cy + h * 0.2);
    g.stroke();
  }
  if (r() < 0.6) { g.fillStyle = 'rgba(120,10,10,0.7)'; g.fillRect(w * 0.1, h * 0.75, w * 0.8, h * 0.1); }
  if (r() < 0.5) { g.fillStyle = '#000'; g.fillRect(w * 0.25, h * 0.32, w * 0.1, h * 0.06); g.fillRect(w * 0.65, h * 0.32, w * 0.1, h * 0.06); }
  g.restore();
}
function drawEndo(x, y, s, seed) {
  const r = mulberry(seed);
  g.save(); g.translate(x, y); g.scale(s, s);
  fillEll('#55554f', 0, 0, 30, 26);
  g.fillStyle = '#44443f'; g.fillRect(-22, 10, 44, 16);
  g.fillStyle = '#8a8a80';
  for (let i = 0; i < 6; i++) g.fillRect(-20 + i * 7.5, 12, 4, 10);
  const px = (r() - 0.5) * 6, py = (r() - 0.5) * 4;
  fillEll('#ddd8c8', -12, -4, 8, 8); fillEll('#ddd8c8', 12, -4, 8, 8);
  fillEll('#000', -12 + px, -4 + py, 3, 3); fillEll('#000', 12 + px, -4 + py, 3, 3);
  g.restore();
}

/* =====================================================================
   ESCRITÓRIO (sala de segurança)
   ===================================================================== */
// sala de segurança: foto da sala (parede do fundo + mesa) no meio, paredes laterais com as portas
const ROOM = { x: 130, w: 640 };
const DQ = { L: [[14, 40], [118, 66], [118, 322], [14, 346]], R: [[886, 40], [782, 66], [782, 322], [886, 346]] };
const DOOR = { L: { x: 14, cx: 66 }, R: { x: 782, cx: 834 }, w: 104, y0: 52, y1: 330 };
const BTN = { L: { door: [160, 165], light: [160, 222] }, R: { door: [744, 165], light: [744, 222] } };
const WIN = { L: [195, 92, 116, 123], R: [602, 92, 128, 123] };            // vidraças das janelas da foto
const SCR = [[267, 240, 68, 45], [357, 240, 62, 45], [437, 240, 64, 45]];   // telas das 3 TVs da foto
const LAMP = { x: 453, y: 45 };
const REC = { x: 622, y: 268, w: 66, h: 26 };      // gravador de rolo (na mesa)

// banco de monitores na mesa: câmeras "ao vivo" em miniatura
const BANK = [1, 2, 11];
const TH = document.createElement('canvas');
TH.width = 760; TH.height = H;
const thx = TH.getContext('2d');
const THUMB = BANK.map(() => { const c = document.createElement('canvas'); c.width = 128; c.height = 72; return c; });
let thumbF = 0, thumbI = 0;
function updateThumbs() {
  if (++thumbF % 3) return;
  thumbI = (thumbI + 1) % BANK.length;
  g = thx;
  try { g.setTransform(1, 0, 0, 1, 0, 0); ROOMS[BANK[thumbI]](); }
  finally { g = G0; }
  THUMB[thumbI].getContext('2d').drawImage(TH, 0, 0, 760, H, 0, 0, 128, 72);
}

const deskOffset = () => 0;                         // a mesa faz parte da foto

function drawOffice() {
  const p = Math.round(S.pan), off = !!S.po, t = performance.now() / 1000;
  g.save();
  g.translate(-p, Math.sin(t * 0.9) * 1.2);               // respiração

  // paredes laterais escuras em perspectiva
  g.fillStyle = '#060505'; g.fillRect(0, 0, OW, H);
  [[0, ROOM.x], [OW, ROOM.x + ROOM.w]].forEach(([xo, xi]) => {
    quad([[xo, 0], [xi, 0], [xi, 50], [xo, 14]], '#0a0908');                // teto
    quad([[xo, 14], [xi, 50], [xi, 300], [xo, 352]], '#1c1916');            // parede
    quad([[xo, 230], [xi, 222], [xi, 238], [xo, 250]], '#16201a');           // faixa xadrez continuando
    quad([[xo, 250], [xi, 238], [xi, 300], [xo, 352]], '#2a0c08');          // lambri vermelho
    const gr = g.createLinearGradient(xo, 0, xi, 0);
    gr.addColorStop(0, 'rgba(0,0,0,0.7)'); gr.addColorStop(1, 'rgba(0,0,0,0.15)');
    g.fillStyle = gr; g.fillRect(Math.min(xo, xi), 0, Math.abs(xi - xo), H);
  });
  if (S.odd && S.odd.office && S.odd.t < 3) glints(150, 12, 162, 13, 1.4, 0.8);            // algo no canto do teto

  // a sala (foto)
  if (IMG.office_room) g.drawImage(IMG.office_room, ROOM.x, 0, ROOM.w, H);
  const bulbOn = !off && flick(S.flick > 0 ? 0.5 : 0.04);
  if (!bulbOn) { fillEll('#100e0b', LAMP.x, LAMP.y, 22, 7); }              // lâmpada apagada
  const hal = S.hal.type;
  if (hal === 'poster' && IMG.js_bon) g.drawImage(IMG.js_bon, 433, 77, 96, 131);
  drawClock(570, 61);
  drawSecCam(842, 22, t);

  ['L', 'R'].forEach(drawWindow);
  ['L', 'R'].forEach(drawDoorway);
  ['L', 'R'].forEach(drawPanel);
  drawDesk(off);

  const lights = [];
  if (bulbOn) lights.push({ x: LAMP.x, y: 130, r: 330, a: S.flick > 0 ? 0.5 : 0.85, sy: 0.9, col: 'rgba(70,50,20,0.22)' });
  if (!off) SCR.forEach(([x, y, w, h]) => lights.push({ x: x + w / 2, y: y + h / 2, r: 70, a: 0.55, col: 'rgba(40,70,60,0.3)' }));
  ['L', 'R'].forEach(s => {
    if (!S.lights[s] || off) return;
    lights.push({ x: DOOR[s].cx, y: 200, r: 150, a: 0.95, sy: 1.4 });
    lights.push({ x: WIN[s][0] + WIN[s][2] / 2, y: WIN[s][1] + WIN[s][3] / 2, r: 90, a: 0.85 });
  });
  lighting(off ? (S.po.ph === 3 ? 0.995 : 0.96) : 0.62, off ? [] : lights);

  // olhos que brilham no escuro, mesmo sem luz
  const sha = anim('sha');
  if (!off && sha.loc === 'RDOOR' && !S.lights.R && S.doorA.R < 0.6 && Math.sin(S.time * 0.9) > 0.2)
    glints(DOOR.R.cx - 8, 112, DOOR.R.cx + 3, 112, 1.6, 0.55);
  if (S.peek) { const cx = DOOR[S.peek.side].cx; glints(cx - 10, 128, cx + 6, 125, 2.2, 0.8); }
  if (off && S.po.ph === 2 && flick(0.12)) glints(56, 104, 76, 104, 3.2, 0.4 + S.po.eye * 0.6, '#fff2b0', 18);
  g.restore();

  if (S.gb.active) {
    const jx = (Math.random() - 0.5) * 8 * (1 + S.gb.t);
    sprite('gbon', W / 2 + jx, H + 60, 400 + S.gb.t * 50, { a: Math.random() < 0.12 ? 0.35 : 1 });
  }
}

function glints(x1, y1, x2, y2, r, a, col = '#ffffff', blur = 6) {
  g.save(); g.fillStyle = `rgba(255,244,215,${a})`; g.shadowColor = col; g.shadowBlur = blur;
  g.beginPath(); g.arc(x1, y1, r, 0, 6.28); g.arc(x2, y2, r, 0, 6.28); g.fill();
  g.restore();
}

function paper(x, y, w, h, rot, fn) {
  g.save(); g.translate(x, y); g.rotate(rot);
  g.fillStyle = '#d2c8b0'; g.fillRect(0, 0, w, h);
  fn(w, h);
  fillEll('#a01a10', w / 2, 3, 2, 2);
  g.restore();
}
function scratchBox(x, y, w, h, seed) {
  const r = mulberry(seed);
  g.strokeStyle = 'rgba(10,5,5,0.9)'; g.lineWidth = 1.2; g.beginPath();
  for (let i = 0; i < 14; i++) { const px = x + r() * w, py = y + r() * h; if (i) g.lineTo(px, py); else g.moveTo(px, py); }
  g.stroke();
}

// mural: desaparecidos, recados, foto da equipe riscada
function drawCorkboard(x, y) {
  g.fillStyle = '#4a3018'; g.fillRect(x, y, 102, 140);
  g.fillStyle = '#7a5530'; g.fillRect(x + 4, y + 4, 94, 132);
  paper(x + 7, y + 8, 44, 60, -0.05, w => {
    txt('DESAPARECIDO', w / 2, 11, 9, '#6a1a14', 'center');
    if (IMG.face_charles) g.drawImage(IMG.face_charles, 8, 15, 28, 26);
    scratchBox(8, 15, 28, 26, 3);
    txt('CHARLES BROOK', w / 2, 50, 8, '#1a1a1a', 'center');
    txt('JUL. 1974', w / 2, 57, 7, '#3a3a3a', 'center');
  });
  paper(x + 54, y + 12, 42, 56, 0.06, w => {
    txt('PROCURA-SE', w / 2, 11, 9, '#6a1a14', 'center');
    g.fillStyle = '#8a8478'; g.fillRect(8, 15, 26, 24);
    txt('JACK WALTEN', w / 2, 49, 8, '#1a1a1a', 'center');
  });
  paper(x + 9, y + 76, 84, 26, 0.02, () => {
    txt('NÃO DEIXE A SHA', 42, 11, 9, '#1a2a6a', 'center');
    txt('ESPERANDO', 42, 21, 9, '#1a2a6a', 'center');
  });
  paper(x + 26, y + 106, 50, 30, -0.03, () => {
    g.fillStyle = '#5a5650'; g.fillRect(3, 6, 44, 20);
    for (let i = 0; i < 4; i++) { fillEll('#8a857a', 9 + i * 11, 13, 4, 4); scratchBox(5 + i * 11, 9, 8, 8, 10 + i); }
  });
}

// calendário de outubro de 1985: os dias riscados até hoje (e alguns que ainda não chegaram)
function drawCalendar(x, y) {
  g.fillStyle = '#d8d0b8'; g.fillRect(x, y, 52, 62);
  g.fillStyle = '#8a1a14'; g.fillRect(x, y, 52, 14);
  txt('JUL 1974', x + 26, y + 11, 9, '#f0e8d0', 'center');
  for (let d = 0; d < 31; d++) {
    const cx = x + 4 + (d % 7) * 7, cy = y + 18 + Math.floor(d / 7) * 8;
    g.fillStyle = '#6a665a'; g.fillRect(cx, cy, 5, 6);
    if (d < 13 + (S ? S.night : 1)) { g.strokeStyle = '#8a1a14'; g.lineWidth = 1; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + 5, cy + 6); g.stroke(); }
  }
  fillEll('#a01a10', x + 4 + 6 * 7 + 2, y + 18 + 3 * 8 + 3, 4.5, 4.5);   // dia 28 marcado em vermelho
}

// câmera de segurança no canto do teto. Ela filma você. Às vezes vira para te olhar.
function drawSecCam(x, y, t) {
  const watch = S.odd && S.odd.office && S.odd.t < 4;
  const a = watch ? 0.9 : 0.35 + Math.sin(t * 0.25) * 0.35;
  g.fillStyle = '#2a2824'; g.fillRect(x - 3, 0, 6, y);
  g.save(); g.translate(x, y); g.rotate(a);
  g.fillStyle = '#d0ccbc'; g.fillRect(-34, -9, 40, 18);
  g.fillStyle = '#8a867a'; g.fillRect(-40, -11, 8, 22);
  fillEll('#0a0a0a', -40, 0, 5, 7);
  if (watch) fillEll('rgba(255,240,200,0.5)', -40, 0, 2, 2.5);
  g.restore();
  if (Math.floor(t * 1.2) % 2) { g.save(); g.shadowColor = '#ff2010'; g.shadowBlur = 8; fillEll('#ff2a1a', x - 6, y + 12, 2.2, 2.2); g.restore(); }
}

function drawClock(cx, cy) {
  fillEll('#d8d0bc', cx, cy, 15, 15);
  g.strokeStyle = '#1a1612'; g.lineWidth = 2; g.beginPath(); g.arc(cx, cy, 15, 0, 6.28); g.stroke();
  const spin = S.hal.type === 'clock' ? performance.now() / 40 : 0;
  const hrs = S.time / HOUR;
  const ha = hrs / 12 * 6.283 - 1.5708 - spin * 0.05, ma = (hrs % 1) * 6.283 - 1.5708 - spin;
  g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(ha) * 8, cy + Math.sin(ha) * 8);
  g.moveTo(cx, cy); g.lineTo(cx + Math.cos(ma) * 12, cy + Math.sin(ma) * 12); g.stroke();
}

// janelas ao lado das portas: com luz, mostram quem vem pelo corredor
function drawWindow(side) {
  const [x0, y0, w, h] = WIN[side], lit = S.lights[side] && !S.po && flick(0.05);
  if (!lit) return;                                           // apagada: fica o vidro escuro da foto
  g.save(); g.beginPath(); g.rect(x0, y0, w, h); g.clip();
  g.fillStyle = '#0a0907'; g.fillRect(x0, y0, w, h);
  if (IMG.hall) {
    g.save(); g.globalAlpha = 0.6; g.translate(x0 + w / 2, 0);
    if (side === 'L') g.scale(-1, 1);
    g.drawImage(IMG.hall, -w * 0.8, y0 - 20, w * 1.6, h * 1.4);
    g.restore();
  }
  animsAt(side === 'L' ? 'HALLB' : 'HALLA').forEach(a =>
    drawAnim(a.id, x0 + w * 0.55, y0 + h - 2, 130, { dark: a.id === 'sha' ? 0.9 : 0.45, eyes: 'glow' }));
  if (side === 'L' && S.ch.run) drawAnim('charles', x0 + w / 2, y0 + h + 90, 300, { dark: 0.35, hat: true, faceless: true, eyes: 'human', lean: 0.2 });
  g.fillStyle = '#24180e'; g.fillRect(x0 + w / 2 - 2, y0, 4, h); g.fillRect(x0, y0 + h / 2 - 2, w, 4);   // caixilho
  g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(x0, y0, w, h);
  g.restore();
}

function drawDoorway(side) {
  const q = DQ[side], cx = DOOR[side].cx, y0 = DOOR.y0, y1 = DOOR.y1;
  const path = () => { g.beginPath(); q.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); };
  // batente vermelho grosso
  g.save(); path(); g.lineWidth = 16; g.strokeStyle = '#6a140e'; g.stroke(); g.lineWidth = 3; g.strokeStyle = '#2a0805'; g.stroke(); g.restore();
  // placa em cima da porta
  const sy = Math.min(q[0][1], q[1][1]) - 24;
  g.fillStyle = '#1a1612'; g.fillRect(cx - 40, sy, 80, 16);
  txt(side === 'L' ? '◀ HALLWAY B' : 'HALLWAY A ▶', cx, sy + 12, 10, flick(0.03) ? '#d84a3a' : '#5a1a14', 'center');
  const lit = S.lights[side] && !S.po && flick(0.05);
  g.save(); path(); g.clip();
  g.fillStyle = '#030303'; g.fillRect(cx - 90, 0, 180, H);
  if (lit) {
    const gr = g.createRadialGradient(cx, y1, 10, cx, y1 - 80, 220);
    gr.addColorStop(0, '#6d6248'); gr.addColorStop(1, '#0c0a07');
    g.fillStyle = gr; g.fillRect(cx - 90, 0, 180, H);
    g.save(); g.beginPath(); g.rect(cx - 90, y1 - 50, 180, 70); g.clip();
    checkerFloor(cx, y1 - 70, y1 + 40, 30, '#5a5444', '#16130f', 8);
    g.restore();
    const who = S.anims.find(a => a.loc === doorOf(side));
    const tw = Math.sin(S.time * 5) > 0.95 ? rand(-0.08, 0.08) : 0;
    if (who && who.id === 'bon') drawAnim('bon', cx, y1 + 6, 250, { dark: 0.3, eyes: 'human', look: [0, 0.2], tilt: who.tilt - 0.1, nod: 0.6, jitter: tw });
    if (who && who.id === 'suzie') drawAnim('suzie', cx - 4, y1 + 4, 232, { dark: 0.3, eyes: 'human', tilt: 0.28, nod: 1, jitter: tw });
    // Sha: só a silhueta contra a luz, encarando
    if (who && who.id === 'sha') drawAnim('sha', cx - 4, y1 + 4, 236, { dark: 0.9, eyes: 'glow', jitter: tw });
  }
  // persiana de aço descendo, acompanhando a perspectiva
  const a = S.doorA[side];
  if (a > 0) {
    const yl = q[0][1] + (q[3][1] - q[0][1]) * a, yr = q[1][1] + (q[2][1] - q[1][1]) * a;
    quad([q[0], q[1], [q[1][0], yr], [q[0][0], yl]], '#4a4a46');
    g.strokeStyle = '#2c2c29'; g.lineWidth = 2;
    for (let f = 0.06; f < a; f += 0.06) {
      g.beginPath(); g.moveTo(q[0][0], q[0][1] + (q[3][1] - q[0][1]) * f); g.lineTo(q[1][0], q[1][1] + (q[2][1] - q[1][1]) * f); g.stroke();
    }
    for (let k = 0; k < 8; k++) {
      const u0 = k / 8, u1 = (k + 1) / 8, X = u => q[0][0] + (q[1][0] - q[0][0]) * u, Y = u => yl + (yr - yl) * u;
      quad([[X(u0), Y(u0) - 10], [X(u1), Y(u1) - 10], [X(u1), Y(u1)], [X(u0), Y(u0)]], k % 2 ? '#1a1a18' : '#8a7420');
    }
  }
  g.restore();
}

function drawDesk(off) {
  // as 3 TVs da foto mostram câmeras ao vivo
  SCR.forEach(([x, y, w, h], i) => {
    if (off) return;
    g.drawImage(THUMB[i], x, y, w, h);
    g.fillStyle = 'rgba(120,160,140,0.14)'; g.fillRect(x, y, w, h);
    for (let k = 0; k < 4; k++) { g.fillStyle = `rgba(220,230,220,${Math.random() * 0.12})`; g.fillRect(x, y + Math.random() * h, w, 1); }
    txt(`CAM ${String(BANK[i]).padStart(2, '0')}`, x + 3, y + 9, 8, 'rgba(230,230,210,0.8)');
    if (Math.floor(performance.now() / 700 + i) % 3) fillEll('#c02010', x + w - 5, y + 5, 1.6, 1.6);
  });
  // ventilador da foto girando
  const fa = performance.now() / 1000 * (off ? 0.3 : 14);
  for (let k = 0; k < 3; k++) { const an = fa + k * 2.09; fillEll('rgba(150,150,140,0.22)', 183 + Math.cos(an) * 12, 237 + Math.sin(an) * 12, 12, 5, an); }
  // a cabeça do Bon em cima da TV do meio. Ela não estava aí quando você chegou.
  if (IMG.face_bon && (S.monitor || Math.sin(S.time * 0.12) > 0.55)) {
    g.save(); g.translate(388, 204);
    g.drawImage(IMG.face_bon, -26, 0, 52, 36);
    g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(-26, 0, 52, 36);
    g.restore();
    if (!off && Math.sin(S.time * 0.9) > 0.3) glints(379, 216, 395, 216, 1.1, 0.75);
  }
  // gravador de rolo com as fitas da Susan
  const tp = S.tape.on && !off, ang = performance.now() / 1000 * (tp ? 5 : 0);
  g.fillStyle = '#1e1b16'; g.fillRect(REC.x, REC.y, REC.w, REC.h);
  [REC.x + 17, REC.x + 49].forEach(cx => {
    fillEll('#0a0a0a', cx, REC.y + 12, 10, 10);
    g.strokeStyle = '#6a665a'; g.lineWidth = 1.5;
    for (let k = 0; k < 3; k++) { const an = ang + k * 2.09; g.beginPath(); g.moveTo(cx, REC.y + 12); g.lineTo(cx + Math.cos(an) * 8, REC.y + 12 + Math.sin(an) * 8); g.stroke(); }
  });
  fillEll(tp && Math.floor(performance.now() / 500) % 2 ? '#e02010' : '#3a0a08', REC.x + 33, REC.y + 22, 2, 2);
  // a pelúcia do Rocket nunca está como você deixou
  sprite('rocket', 716, 300, 44, { rot: S.deskRocket, dark: 0.3 });
}

function drawPanel(side) {
  const b = BTN[side], x = b.door[0] - 15;
  g.fillStyle = '#2b2a26'; g.fillRect(x, 140, 30, 110);
  g.strokeStyle = '#151412'; g.lineWidth = 2; g.strokeRect(x, 140, 30, 110);
  const pw = !S.po, dOn = S.doors[side] && pw, lOn = S.lights[side] && pw;
  if (dOn) { g.shadowColor = '#ff3020'; g.shadowBlur = 10; }
  fillEll(dOn ? '#e03020' : '#4a1410', b.door[0], b.door[1], 10, 10);
  g.shadowBlur = 0;
  if (lOn) { g.shadowColor = '#fff8d0'; g.shadowBlur = 10; }
  fillEll(lOn ? '#f0ecd0' : '#4a4a44', b.light[0], b.light[1], 10, 10);
  g.shadowBlur = 0;
  txt('PORTA', b.door[0], 188, 11, '#8a8676', 'center');
  txt('LUZ', b.light[0], 245, 11, '#8a8676', 'center');
}

function drawMonitorFlip() {
  const y = H * (1 - S.monA);
  g.fillStyle = '#121210'; g.fillRect(16, y, W - 32, H);
  g.strokeStyle = '#3a3a34'; g.lineWidth = 4; g.strokeRect(16, y, W - 32, H);
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(200,200,190,${Math.random() * 0.2})`;
    g.fillRect(24, y + Math.random() * (H - y), W - 48, 2);
  }
}

/* =====================================================================
   CÂMERAS (coordenadas de sala: 760 x 360, com pan lento)
   ===================================================================== */
function partyTable(x, y, w) {
  if (!gingPat) gingPat = g.createPattern(GING, 'repeat');
  quad([[x - w / 2, y], [x + w / 2, y], [x + w / 2 + 10, y + 22], [x - w / 2 - 10, y + 22]], gingPat);
  g.fillStyle = '#7a1a16'; g.fillRect(x - w / 2 - 10, y + 22, w + 20, 10);
  const cols = ['#7a2a2a', '#2a4a7a', '#7a6a2a', '#3a6a3a'];
  for (let i = 0; i < 4; i++) {
    const hx = x - w / 2 + 20 + i * (w - 40) / 3;
    quad([[hx - 7, y + 6], [hx + 7, y + 6], [hx, y - 14]], cols[i]);
  }
}

// CAM 01 — palco principal: Bon e Suzie desativados sob luz quase nenhuma
function roomStage() {
  g.fillStyle = '#060505'; g.fillRect(0, 0, 760, H);
  if (IMG.stage) g.drawImage(IMG.stage, 0, -40, 760, 760 * IMG.stage.height / IMG.stage.width);
  g.save(); g.beginPath(); g.rect(0, 318, 760, H - 318); g.clip();
  checkerFloor(380, 220, 620, 70, '#6a665a', '#121110');
  g.restore();
  // pedestal de microfone caído para o Bon
  g.strokeStyle = '#2e2e2a'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(236, 292); g.lineTo(240, 196); g.lineTo(256, 186); g.stroke();
  fillEll('#1a1a18', 258, 184, 4, 5);
  // desativados, cabeça caída... até você ficar olhando demais
  const k = clamp((S.watchT - 6) / 4, 0, 1);
  const lights = [];
  // palco próprio da Banny: tablado menor, cortina roxa e a placa com o nome dela
  g.fillStyle = '#1a0c1e'; g.fillRect(36, 120, 152, 182);
  for (let k = 0; k < 8; k++) { g.fillStyle = k % 2 ? '#3a1a44' : '#2c1236'; g.fillRect(36 + k * 19, 120, 19, 182); }
  g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(36, 120, 152, 182);
  quad([[28, 300], [196, 300], [204, 316], [20, 316]], '#4a3420');
  g.fillStyle = '#2a1c10'; g.fillRect(20, 316, 184, 14);
  g.fillStyle = '#d8c8e0'; g.fillRect(74, 104, 76, 16);
  txt('BANNY', 112, 117, 12, '#5a1a6a', 'center');
  animsAt('STAGE').forEach(a => {
    if (a.id === 'bon') {
      drawAnim('bon', 285, 292, 196, { tilt: lerp(0.22, 0, k), nod: lerp(1.3, 0, k), turn: lerp(0.45, 0, k), dark: 0.15, eyes: k > 0.85 ? 'glow' : 'off' });
      lights.push({ x: 285, y: 180, r: 135, a: flick(0.15) ? 0.92 : 0.35, sy: 1.5 });
    }
    if (a.id === 'suzie') {   // Banny no palco dela, separado, à esquerda
      drawAnim('suzie', 112, 300, 170, { tilt: -0.2, nod: 1.2, turn: 0.3, dark: 0.2, eyes: 'off' });
      lights.push({ x: 112, y: 210, r: 105, a: flick(0.2) ? 0.85 : 0.3, sy: 1.5, col: 'rgba(90,40,90,0.2)' });
    }
    if (a.id === 'sha') {
      drawAnim('sha', 392, 296, 186, { tilt: 0.12, nod: 1.1, turn: 0.2, dark: 0.2, eyes: k > 0.9 ? 'glow' : 'off' });
      lights.push({ x: 392, y: 190, r: 120, a: flick(0.12) ? 0.85 : 0.3, sy: 1.5 });
    }
  });
  partyTable(140, 324, 150); partyTable(620, 324, 150);
  lights.push({ x: 380, y: 140, r: 330, a: 0.35, sy: 0.7 });
  lighting(0.9, lights);
}

// CAM 02 — salão escuro (toalhas xadrez, cadeiras vermelhas, lanternas)
// CAM 02 — salão: cabines de lanchonete, xadrez, o Gbon Man sentado numa delas
// CAM 02 — salão de festas: mesa comprida, chapéus de festa, balões murchando
function roomDining() {
  photo('cam_party', { seed: 21, tint: 'rgba(30,20,14,0.22)' });
  // em pé atrás da mesa comprida, encostados na parede (a mesa esconde as pernas)
  const pos = { sha: [210, 330, 226], suzie: [340, 326, 220], bon: [455, 334, 236] };
  g.save(); g.beginPath(); g.rect(0, 0, 760, 292); g.clip();
  animsAt('DINING').forEach(a => { const q = pos[a.id]; if (q) place(a, q[0], q[1], q[2], { cx: q[0], noPose: true }); });
  g.restore();
  drawShadowSpot(2);
  const lights = [{ x: 200, y: 60, r: 260, a: flick(0.06) ? 0.75 : 0.3, sy: 0.9 }, { x: 560, y: 40, r: 240, a: flick(0.15) ? 0.7 : 0.25, sy: 0.9 }];
  lighting(0.84, lights);
}
// CAM 03 — palco secundário do Charles, paredes de desenhos infantis
function roomCharles() {
  const c = S.ch, st = c.run ? 3 : c.stage;
  wallFill(0, 0, 760, 250, 30);
  g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, 760, 250);
  // desenhos nas paredes, tortos e "derretendo" na fita
  const amp = 1 + st * 1.5;
  wavy('drawing_scream', 40, 40, 70, 124, amp, -0.08);
  wavy('poster_logo', 640, 46, 80, 106, amp, 0.06);
  paper(128, 64, 54, 72, 0.08, w => {                       // "você viu este homem?"
    txt('VOCÊ VIU', w / 2, 12, 10, '#6a1a14', 'center');
    txt('ESTE HOMEM?', w / 2, 22, 10, '#6a1a14', 'center');
    g.fillStyle = '#6a665e'; g.fillRect(10, 27, 34, 30);
    scratchBox(10, 27, 34, 30, 77);
    txt('C. BROOK', w / 2, 67, 9, '#1a1a1a', 'center');
  });
  crayonSheet(585, 150, 46, 56, 22, -0.12);
  crayonSheet(660, 170, 50, 60, 24, 0.14);
  // fliperamas do Game Zone (o BUNNYFARM ainda liga sozinho)
  arcade(14, 168, 0.9, 'BUNNYFARM', 0, '#5a8aff');
  arcade(76, 176, 0.85, 'ROCKET', 1, '#e0a020');
  arcade(134, 184, 0.8, 'BILLY', 2, '#c03030');
  // cortina vermelha rasgada ao fundo
  for (let x = 220; x < 540; x += 16) {
    const gr = g.createLinearGradient(x, 0, x + 16, 0);
    gr.addColorStop(0, '#1a0605'); gr.addColorStop(0.5, '#4a1210'); gr.addColorStop(1, '#1a0605');
    g.fillStyle = gr;
    g.fillRect(x, 30, 16, 170 + Math.sin(x * 0.7) * 14);
  }
  g.fillStyle = '#3a2a12'; g.fillRect(250, 22, 260, 22);
  txt("CHARLES' SHOW", 380, 39, 18, '#a8904a', 'center');
  // palco de madeira gasto
  g.fillStyle = '#2e1f12'; g.fillRect(200, 220, 360, 22);
  g.fillStyle = '#140d08'; g.fillRect(200, 242, 360, 12);
  g.save(); g.beginPath(); g.rect(0, 254, 760, H - 254); g.clip();
  checkerFloor(380, 170, 600, 60, '#5a5446', '#121110');
  g.restore();
  const lights = [
    { x: 380, y: 140, r: 170, a: flick(0.12) ? 0.92 : 0.4, sy: 1.4 },
    { x: 80, y: 110, r: 110, a: flick(0.3) ? 0.6 : 0.15 },            // os desenhos aparecem e somem
    { x: 42, y: 210, r: 70, a: 0.7, col: 'rgba(30,50,120,0.45)' },      // tela do BUNNYFARM
    { x: 680, y: 120, r: 110, a: flick(0.25) ? 0.55 : 0.1 },
  ];
  // Boozoo, o mágico. Dentro dele, alguém que não lembra do próprio rosto
  const tw = Math.sin(S.time * 4) > 0.94 ? rand(-0.1, 0.1) : 0;
  if (st === 0) drawAnim('charles', 380, 230, 190, { dark: 0.3, hat: true, tilt: 0.18, nod: 1.3, eyes: 'off' });
  if (st === 1) drawAnim('charles', 392, 236, 204, { dark: 0.22, hat: true, tilt: -0.05, eyes: 'glow', jitter: tw });
  if (st === 2) {
    drawAnim('charles', 420, 270, 236, { dark: 0.18, hat: true, faceless: true, eyes: 'human', lean: -0.08, jitter: tw });
    lights.push({ x: 420, y: 170, r: 130, a: 0.6 });
  }
  if (st === 3) {
    g.save(); g.translate(330, 262); g.rotate(-0.4);
    g.fillStyle = '#c8b88a'; g.fillRect(-46, -12, 92, 24);
    txt('VOLTO JÁ!', 0, 6, 16, '#5a1a14', 'center');
    g.restore();
  }
  lighting(0.9, lights);
}

// corredores: foto de referência (A) e a mesma espelhada (B)
function hallBase(flip) {
  g.fillStyle = '#000'; g.fillRect(0, 0, 760, H);
  cover('hall', 760, 480, -60, flip);
}
function drawShadowSpot(cam) {
  if (S.sh.cam !== cam || !S.sh.spot) return;
  const s = S.sh.spot;
  sprite('shadow', s.x, s.fy, s.h, { a: s.a * (0.7 + Math.random() * 0.3), flipY: s.flipY, sil: true, eyes: 0.35 });
}

// CAM 04 — Hallway B (esquerda): Bon, Charles correndo
function roomHallB() {
  hallBase(true);
  const lights = [{ x: 386, y: 170, r: 100, a: 0.6 }];
  if (flick(0.3)) lights.push({ x: 330, y: 290, r: 200, a: 0.75, sy: 0.7 });
  if (animsAt('HALLB').some(a => a.id === 'suzie')) place(anim('suzie'), 430, 300, 190, { cx: 430 });
  if (animsAt('HALLB').some(a => a.id === 'bon')) {
    place(anim('bon'), 330, 318, 220, { cx: 360 });
    lights.push({ x: 330, y: 220, r: 110, a: 0.4 });
  }
  drawShadowSpot(9);
  const c = S.ch;
  if (c.run) {
    const k = Math.pow(c.runT / c.runDur, 1.6);
    const fy = lerp(238, 620, k), h = lerp(100, 760, k), x = lerp(386, 380, k);
    drawAnim('charles', x + 20, fy - 8, h * 0.94, { a: 0.3, dark: 0.5, hat: true, lean: 0.12 });
    drawAnim('charles', x, fy, h, { dark: 0.3, hat: true, faceless: Math.random() < 0.7, eyes: 'human', lean: 0.12 });
    lights.push({ x, y: fy - h * 0.6, r: h * 0.6, a: 0.75 });
  }
  lighting(0.8, lights);
}

// CAM 05 — Hallway A (direita): Suzie, e a Sha encarando a lente
function roomHallA() {
  hallBase(false);
  const lights = [{ x: 374, y: 170, r: 100, a: 0.6 }];
  if (flick(0.2)) lights.push({ x: 450, y: 290, r: 200, a: 0.75, sy: 0.7 });
  if (animsAt('HALLA').some(a => a.id === 'suzie')) {
    place(anim('suzie'), 420, 322, 214, { dark: 0.3, eyes: 'glow', tilt: anim('suzie').tilt + 0.1, cx: 400 });
    lights.push({ x: 420, y: 230, r: 110, a: 0.5 });
  }
  const sha = anim('sha');
  if (sha.loc === 'HALLA') drawAnim('sha', 374, 240, 106, { sil: true, eyes: 'glow' });
  drawShadowSpot(10);
  lighting(0.8, lights);
  // parada na porta, colada na câmera, olhando fixo
  if (sha.loc === 'RDOOR') {
    // contraluz fraca atrás dela, para a silhueta recortar no breu
    const gr = g.createRadialGradient(600, 190, 20, 600, 190, 260);
    gr.addColorStop(0, 'rgba(120,114,98,0.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(300, 0, 460, H);
    const tw = Math.sin(S.time * 6) > 0.96 ? rand(-0.04, 0.04) : 0;
    drawAnim('sha', 600, 480, 450, { dark: 0.88, eyes: 'glow', jitter: tw * 3 });
  }
}

// CAM 06 — backstage: peças, cabeças, Billy e Rocket largados
// CAM 03 — backstage / manutenção: prateleiras com peças, cabeças guardadas, Billy e Rocket largados
// CAM 03 — bastidores / manutenção: peças, ferramentas, uma lâmpada pendurada
// CAM 03 — backstage / manutenção: atrás do palco principal (imagem do backstage da série)
function roomBackstage() {
  const t = performance.now() / 1000;
  photo('bg_backstage', { seed: 33, dy: -10, tint: 'rgba(20,16,12,0.18)' });
  // o Bon parado no meio da sala
  if (animsAt('BACKSTAGE').some(a => a.id === 'bon')) place(anim('bon'), 300, 332, 196, { cx: 300 });
  drawShadowSpot(3);
  const on = flick(0.06), sw = Math.sin(t * 0.7) * 10;
  lighting(0.72, [
    { x: 404 + sw, y: 140, r: 320, a: on ? 0.8 : 0.25, sy: 1.0, col: 'rgba(90,70,30,0.18)' },
    { x: 404, y: 60, r: 120, a: on ? 0.6 : 0.1 },
  ]);
}
// CAM 13 — cozinha: aço, panelas balançando, a geladeira que nunca fecha. A Sha começa aqui.
// CAM 13 — cozinha
function roomKitchen() {
  photo('cam_kitchen', { seed: 13, tint: 'rgba(24,22,18,0.2)' });
  const lights = [{ x: 350, y: 30, r: 300, a: flick(0.07) ? 0.8 : 0.3, sy: 0.8 }, { x: 640, y: 80, r: 180, a: 0.5 }];
  // a Suzie parada na porta dos fundos
  if (animsAt('KITCHEN').some(a => a.id === 'suzie')) place(anim('suzie'), 232, 218, 150, { dark: 0.6, cx: 232 });
  drawShadowSpot(13);
  lighting(0.84, lights);
}

// CAM 08 — lobby (foto de câmera de segurança)
// CAM 08 — entrada / balcão
function roomLobby() {
  photo('cam_lobby', { seed: 8, tint: 'rgba(24,20,16,0.2)' });
  if (animsAt('LOBBY').some(a => a.id === 'suzie')) place(anim('suzie'), 330, 270, 170, { cx: 330 });
  lighting(0.82, [{ x: 300, y: 50, r: 300, a: flick(0.08) ? 0.8 : 0.3, sy: 0.8 }, { x: 520, y: 30, r: 220, a: 0.55 }]);
}

/* ------------------------------------------------ foto de fundo (CC0 / domínio público, ver CREDITS.md) */
function photo(n, o = {}) {
  g.fillStyle = '#000'; g.fillRect(0, 0, 760, H);
  if (!IMG[n]) return false;
  g.save();
  if (o.vib) g.translate(o.vib, 0);
  if (o.flip) { g.translate(760, 0); g.scale(-1, 1); }
  g.drawImage(IMG[n], 0, o.dy || -34, 760, 428);
  g.restore();
  g.fillStyle = o.tint || 'rgba(40,24,12,0.28)'; g.fillRect(0, 0, 760, H);       // amarelado de fita velha
  grime(o.seed || 7, 26, 380, 180, 380, 180);
  return true;
}

/* ------------------------------------------------ peças de cenário */
// sala em perspectiva: b = parede do fundo [x0, y0, x1, y1] (simétrica em x)
function box(b, c) {
  const [x0, y0, x1, y1] = b;
  quad([[0, 0], [760, 0], [x1, y0], [x0, y0]], c.ceil || '#0c0b0a');
  quad([[0, 0], [x0, y0], [x0, y1], [0, H]], c.left || c.wall);
  quad([[760, 0], [x1, y0], [x1, y1], [760, H]], c.right || c.wall);
  g.fillStyle = c.back || c.wall; g.fillRect(x0, y0, x1 - x0, y1 - y0);
  g.save();
  g.beginPath(); g.moveTo(0, H); g.lineTo(x0, y1); g.lineTo(x1, y1); g.lineTo(760, H); g.closePath(); g.clip();
  g.fillStyle = c.f2 || '#111'; g.fillRect(0, y1, 760, H - y1);
  if (c.f1) checkerFloor(380, H - (H - y1) * 380 / x0, H, c.tile || 60, c.f1, c.f2);
  let gr = g.createLinearGradient(0, y1, 0, H);                         // chão some no escuro perto da lente
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.45)');
  g.fillStyle = gr; g.fillRect(0, y1, 760, H - y1);
  g.restore();
  // rodapé colorido (como o vermelho das paredes da Bon's Burgers)
  if (c.wain) {
    const k = 0.3, wy = y1 - (y1 - y0) * k;
    g.fillStyle = c.wain; g.fillRect(x0, wy, x1 - x0, y1 - wy);
    quad([[0, H], [x0, y1], [x0, wy], [0, H * (1 - k)]], c.wain);
    quad([[760, H], [x1, y1], [x1, wy], [760, H * (1 - k)]], c.wain);
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x0, wy, x1 - x0, 2);
  }
  // sombreamento: topo escuro, paredes laterais escurecendo para fora, cantos fundos
  gr = g.createLinearGradient(0, y0, 0, y1);
  gr.addColorStop(0, 'rgba(0,0,0,0.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(x0, y0, x1 - x0, y1 - y0);
  gr = g.createLinearGradient(x0, 0, 0, 0);
  gr.addColorStop(0, 'rgba(0,0,0,0.1)'); gr.addColorStop(1, 'rgba(0,0,0,0.6)');
  g.fillStyle = gr; quad([[0, 0], [x0, y0], [x0, y1], [0, H]], gr);
  gr = g.createLinearGradient(x1, 0, 760, 0);
  gr.addColorStop(0, 'rgba(0,0,0,0.1)'); gr.addColorStop(1, 'rgba(0,0,0,0.6)');
  quad([[760, 0], [x1, y0], [x1, y1], [760, H]], gr);
  g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(0, H); g.lineTo(x0, y1); g.lineTo(x1, y1); g.lineTo(760, H);
  g.moveTo(x0, y0); g.lineTo(x0, y1); g.moveTo(x1, y0); g.lineTo(x1, y1); g.stroke();
}

// estrelinhas douradas das paredes da Bon's Burgers
function stars(x0, y0, x1, y1, n, seed, a = 0.8) {
  const r = mulberry(seed);
  for (let i = 0; i < n; i++) {
    const sx = x0 + r() * (x1 - x0), sy = y0 + r() * (y1 - y0), sz = 3 + r() * 4;
    g.fillStyle = `rgba(214,180,70,${a})`;
    g.beginPath();
    for (let k = 0; k < 10; k++) { const rr = k % 2 ? sz * 0.4 : sz, an = k * 0.628 - 1.57; g.lineTo(sx + Math.cos(an) * rr, sy + Math.sin(an) * rr); }
    g.fill();
  }
}

function door(x, y, w, h, label, ajar = 0) {
  g.fillStyle = '#3a2a18'; g.fillRect(x - 3, y - 3, w + 6, h + 3);
  g.fillStyle = '#020202'; g.fillRect(x, y, w, h);
  g.fillStyle = '#4e3e2a'; g.fillRect(x + w * ajar, y, w * (1 - ajar), h);
  fillEll('#a89a70', x + w * (ajar ? Math.min(0.9, ajar + 0.12) : 0.85), y + h * 0.55, 2, 2);
  if (label) {
    g.fillStyle = '#c8c0a8'; g.fillRect(x + w * 0.1, y + 10, w * 0.8, 12);
    txt(label, x + w / 2, y + 19, 9, '#1a1a1a', 'center');
  }
}

function rain(n, a) {
  g.strokeStyle = `rgba(170,180,190,${a})`; g.lineWidth = 1;
  g.beginPath();
  for (let i = 0; i < n; i++) { const x = Math.random() * 780, y = Math.random() * H; g.moveTo(x, y); g.lineTo(x - 3, y + 14); }
  g.stroke();
}

const TERM = ['CYBERFUN MECH OS v1.3', '> STATUS DAS UNIDADES', 'BON ......... ATIVO', 'BANNY ....... ATIVO',
  'SHA ......... ERRO 0x1E', 'BOOZOO ...... ???', 'BILLY ....... OFFLINE', '> BUSCAR C.BROOK', 'ACESSO NEGADO',
  '> BUSCAR R.WALTEN', 'REGISTRO APAGADO', '> RECONHECIMENTO FACIAL', 'ROSTO NAO ENCONTRADO', 'ELE ESTA OUVINDO'];
function terminal(x, y, w, h, seed) {
  g.fillStyle = '#2e2c26'; g.fillRect(x - 5, y - 5, w + 10, h + 16);
  g.fillStyle = '#021006'; g.fillRect(x, y, w, h);
  const step = Math.floor(performance.now() / 700) + seed * 4, rows = Math.floor(h / 10);
  for (let i = 0; i < rows; i++) {
    const line = TERM[(step + i) % TERM.length];
    const bad = /NEGADO|APAGADO|OUVINDO|NAO/.test(line);
    txt(line, x + 3, y + 9 + i * 10, 9, bad ? '#d84a3a' : '#5ad86a');
  }
  if (Math.floor(performance.now() / 400) % 2) { g.fillStyle = '#5ad86a'; g.fillRect(x + 3, y + rows * 10 - 2, 5, 7); }
}

const BUNNY_PX = ['0100010', '0100010', '0111110', '1101011', '1111111', '0111110', '0010100'];
function arcade(x, y, s, title, seed, col) {
  g.save(); g.translate(x, y); g.scale(s, s);
  g.fillStyle = '#1a1418'; g.fillRect(0, 0, 60, 150);
  g.fillStyle = '#100c0e'; g.fillRect(56, 0, 8, 150);
  g.fillStyle = col; g.fillRect(4, 4, 52, 16);
  txt(title, 30, 16, 10, '#000', 'center');
  g.fillStyle = '#050505'; g.fillRect(6, 26, 48, 40);
  const t = performance.now() / 1000 + seed, bx = 8 + Math.floor((t * 10) % 30), by = 46;
  g.fillStyle = '#2a6a2a'; g.fillRect(6, 58, 48, 8);
  g.fillStyle = seed === 0 ? '#5a8aff' : '#e0d060';
  BUNNY_PX.forEach((row, ry) => [...row].forEach((c, rx) => { if (c === '1') g.fillRect(bx + rx * 2, by - 14 + ry * 2, 2, 2); }));
  if (seed === 0 && Math.floor(t * 2) % 7 === 0) txt('ME ACHE', 30, 36, 9, '#d84a3a', 'center');
  g.fillStyle = '#2a2a2e'; g.fillRect(4, 72, 52, 18);
  fillEll('#a01a10', 18, 81, 4, 4); fillEll('#a0a010', 30, 81, 4, 4);
  g.fillStyle = '#111'; g.fillRect(44, 76, 3, 8);
  g.restore();
}

/* ------------------------------------------------ CAM 04 — Staff Only Area */
/* ------------------------------------------------ CAM 04 — Employees Only (vestiário) */
// CAM 04 — employees only / vestiário
function roomStaff() {
  photo('cam_locker', { seed: 44, tint: 'rgba(22,20,16,0.2)' });
  // o Bon parado no vão escuro da porta
  if (animsAt('STAFF').some(a => a.id === 'bon')) place(anim('bon'), 262, 262, 162, { cx: 262 });
  drawShadowSpot(4);
  lighting(0.66, [{ x: 380, y: 40, r: 340, a: flick(0.08) ? 0.85 : 0.35, sy: 0.9 }, { x: 560, y: 140, r: 220, a: 0.5 }]);
}
/* ------------------------------------------------ CAM 05 — Felix's Office / contabilidade do Jack Walten */
/* ------------------------------------------------ CAM 05 — Felix's Office */
// CAM 05 — escritório do Felix
function roomOffices() {
  photo('cam_felix', { seed: 55, tint: 'rgba(40,24,10,0.22)' });
  lighting(0.84, [{ x: 330, y: 20, r: 260, a: flick(0.05) ? 0.8 : 0.3, sy: 0.8, col: 'rgba(60,50,30,0.2)' },
    { x: 505, y: 250, r: 120, a: 0.75, col: 'rgba(110,70,20,0.3)' }]);
  drawShadowSpot(5);
}
/* ------------------------------------------------ CAM 06 — Computer & Technicals / Art Department */
/* ------------------------------------------------ CAM 06 — Computer & Technicals (abandonada) */
function roomCyber() {
  photo('bg_cyber', { seed: 66, tint: 'rgba(20,40,24,0.25)' });
  terminal(40, 150, 118, 70, 0);
  txt('CYBERFUN TECH', 99, 140, 11, '#8a9aa0', 'center');
  const lights = [{ x: 99, y: 185, r: 120, a: 0.8, col: 'rgba(20,90,30,0.4)' }, { x: 420, y: 160, r: 240, a: flick(0.1) ? 0.75 : 0.2, sy: 1.1 }];
  if (animsAt('CYBER').some(a => a.id === 'suzie')) {
    place(anim('suzie'), 400, 350, 246, { dark: 0.3, eyes: 'human', tilt: 0.3, cx: 400 });
    lights.push({ x: 400, y: 220, r: 110, a: 0.5 });
  }
  lighting(0.88, lights);
}
/* ------------------------------------------------ CAM 07 — Bunny Smiles Area */
// CAM 07 — área infantil (kids area): escorregador, mesinha das crianças, mural da Bon's Burgers
function roomBunny() {
  photo('cam_kids', { seed: 7, tint: 'rgba(22,18,16,0.2)' });
  if (animsAt('BUNNY').some(a => a.id === 'suzie')) place(anim('suzie'), 300, 300, 190, { cx: 300 });
  drawShadowSpot(7);
  lighting(0.7, [{ x: 400, y: 30, r: 320, a: flick(0.09) ? 0.85 : 0.3, sy: 0.9 }, { x: 330, y: 170, r: 200, a: 0.45 }]);
}

/* ------------------------------------------------ CAM 12 — Generator */
/* ------------------------------------------------ CAM 12 — Generator Room */
function roomGenerator() {
  const vib = (Math.random() - 0.5) * (S.power > 0 ? 1.6 : 0);
  photo('bg_generator', { seed: 88, vib });
  // painel com o medidor de carga (é a sua energia)
  g.fillStyle = '#1e1e1a'; g.fillRect(560, 210, 120, 54);
  fillEll('#d8d0bc', 596, 242, 18, 18);
  const na = lerp(Math.PI * 1.15, Math.PI * 1.85, clamp(S.power / 100, 0, 1));
  g.strokeStyle = '#a01a10'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(596, 246); g.lineTo(596 + Math.cos(na) * 15, 246 + Math.sin(na) * 15); g.stroke();
  txt('CARGA', 596, 230, 8, '#1a1a1a', 'center');
  const warn = S.power < 30 && Math.floor(performance.now() / 300) % 2;
  fillEll(warn ? '#ff2a1a' : '#3a0a08', 650, 230, 6, 6);
  txt('KEEP OUT', 650, 256, 10, '#c8a020', 'center');
  const lights = [{ x: 300, y: 150, r: 300, a: flick(S.power < 30 ? 0.3 : 0.06) ? 0.88 : 0.2, sy: 0.9 }];
  if (warn) lights.push({ x: 650, y: 230, r: 140, a: 0.5, col: 'rgba(160,10,0,0.5)' });
  drawShadowSpot(12);
  lighting(0.82, lights);
}
/* ------------------------------------------------ CAM 14 — Restrooms */
// CAM 14 — banheiros: a cabine do meio está aberta
function roomBath() {
  photo('cam_bath', { seed: 14, tint: 'rgba(20,26,24,0.2)' });
  const sha = animsAt('BATH').find(a => a.id === 'sha');
  if (sha) {   // dentro da cabine aberta, só a silhueta e os olhos
    g.save(); g.beginPath(); g.rect(398, 74, 50, 210); g.clip();
    drawAnim('sha', 424, 300, 214, { dark: 0.75, eyes: 'glow', tilt: sha.tilt });
    g.restore();
  }
  lighting(0.82, [{ x: 330, y: 20, r: 320, a: flick(0.1) ? 0.85 : 0.3, sy: 0.8 }]);
}

/* ------------------------------------------------ CAM 15 — Back Alley */
/* ------------------------------------------------ CAM 15 — Back Alley */
function roomAlley() {
  photo('bg_alley', { seed: 15, tint: 'rgba(10,14,30,0.4)' });
  rain(160, 0.22);
  drawShadowSpot(15);
  const on = flick(0.12);
  lighting(0.84, [{ x: 270, y: 60, r: 260, a: on ? 0.9 : 0.3, sy: 1.4, col: 'rgba(120,60,10,0.35)' }, { x: 120, y: 160, r: 150, a: 0.5, col: 'rgba(140,10,10,0.3)' }]);
}
/* ------------------------------------------------ CAM 16 — Customer Parking */
function roomParking() {
  g.fillStyle = '#000'; g.fillRect(0, 0, 760, H);
  cover('outside', 760, 360, 0);
  // carro velho abandonado com farol quebrado
  g.fillStyle = '#0a0a0c'; g.fillRect(60, 280, 190, 50);
  quad([[90, 280], [220, 280], [200, 250], [110, 250]], '#0e0e12');
  fillEll('#000', 100, 332, 18, 18); fillEll('#000', 210, 332, 18, 18);
  fillEll(flick(0.5) ? 'rgba(230,220,180,0.6)' : '#111', 248, 300, 5, 4);
  rain(220, 0.25);
  lighting(0.72, [{ x: 600, y: 150, r: 280, a: 0.6 }, { x: 250, y: 300, r: 60, a: 0.4 }]);
}

/* ------------------------------------------------ vida na fita + coisas que não deviam estar lá */
const FRZ = document.createElement('canvas'); FRZ.width = W; FRZ.height = H;
const frx = FRZ.getContext('2d');
const DUST = Array.from({ length: 34 }, () => ({ x: Math.random() * 760, y: Math.random() * H, s: 0.4 + Math.random() * 1.4, v: 2 + Math.random() * 6 }));
function camLife(cam) {
  const t = performance.now() / 1000;
  g.fillStyle = 'rgba(230,220,190,0.22)';
  for (const d of DUST) {
    const x = (d.x + Math.sin(t * 0.3 + d.v) * 18) % 760, y = (d.y + t * d.v) % H;
    g.fillRect(x, y, d.s, d.s);
  }
}

const ODD_WORDS = ['SORRIA', 'ELE TE VÊ', 'NÃO OLHE', 'VOLTE PRA CASA', 'EU TE ACHEI', 'FIQUE', 'BRINQUE COMIGO', 'CADÊ VOCÊ?'];
const ODD_FACES = ['face_bon', 'face_suzie', 'face_charles', 'face_gbon'];
// toda vez que você olha uma câmera, há uma chance de algo estar errado nela
function rollOdd(cam, force) {
  if (!S || S.po) return;
  const p = force ? 1 : Math.min(0.45, 0.07 + S.night * 0.035 + S.hour * 0.025);
  if (S.odd && S.odd.cam === cam && S.odd.t < S.odd.dur) return;   // o que você viu continua lá
  if (Math.random() > p) { S.odd = null; return; }
  const pool = ['eyes', 'balloon', 'freeze'];
  const type = force || pick(pool);
  S.odd = { cam, type, t: 0, dur: { text: 99, eyes: 99, cross: 1.2, balloon: 99, peek: 99, freeze: 1.6, close: 0.32 }[type],
    seed: randi(1, 9999), word: pick(ODD_WORDS), face: pick(ODD_FACES), side: Math.random() < 0.5 ? -1 : 1,
    x: rand(140, 620), y: rand(60, 150), gone: false };
  if (type === 'close') { AU.zap(); fx.glitch = 1; fx.static = Math.max(fx.static, 0.4); }
  if (type === 'freeze') AU.blip();
}
function updateOdd(dt) {
  const o = S.odd;
  if (!o || o.office) return;
  if (!camUp() || S.cam !== o.cam) { if (o.t > 0.3) S.odd = null; return; }
  o.t += dt;
  if (o.type === 'freeze' && o.t > 1.1 && !o.done) {         // a fita volta... e algo mudou
    o.done = true; fx.glitch = 1; fx.static = 0.7; AU.servo(rand(-0.4, 0.4));
    Object.assign(o, { type: 'eyes', dur: 99 });
  }
  if (o.type === 'peek' && o.t > 1.4 && !o.gone) { o.gone = true; o.gt = o.t; fx.glitch = Math.max(fx.glitch, 0.5); AU.servo(o.side * 0.6); }
  if (o.t > o.dur) S.odd = null;
}
function drawOdd(cam) {
  const o = S.odd;
  if (!o || o.office || o.cam !== cam) return;
  const t = o.t, r = mulberry(o.seed);
  if (o.type === 'text') {                                       // escrito na parede, tremendo
    g.save(); g.translate(o.x, o.y); g.rotate((r() - 0.5) * 0.25);
    g.font = `${26 + r() * 14 | 0}px ${FONT}`; g.textAlign = 'center';
    for (let k = 0; k < 3; k++) { g.fillStyle = `rgba(120,10,8,${0.35 + k * 0.2})`; g.fillText(o.word, (r() - 0.5) * 2 + Math.sin(t * 9 + k) * 0.6, (r() - 0.5) * 2); }
    g.fillStyle = 'rgba(120,10,8,0.5)';
    for (let k = 0; k < 4; k++) g.fillRect(-60 + r() * 120, 4, 2, 8 + r() * 24 + Math.min(20, t * 3));   // escorrendo
    g.restore();
  } else if (o.type === 'eyes') {                                // olhos no escuro que piscam fora de sincronia
    for (let k = 0; k < 4; k++) {
      const ex = 40 + r() * 680, ey = 60 + r() * 220, on = Math.sin(t * (1 + k * 0.37) + k * 2) > -0.6;
      if (on) glints(ex, ey, ex + 9 + r() * 4, ey + (r() - 0.5) * 2, 1.6, 0.75);
    }
  } else if (o.type === 'cross') {                               // alguém atravessa o fundo
    const k = t / o.dur, x = o.side > 0 ? lerp(-60, 820, k) : lerp(820, -60, k);
    sprite('shadow', x, 262, 150, { sil: true, a: 0.85, flip: o.side < 0 });
  } else if (o.type === 'balloon') {                             // um balão sobe sozinho
    const bx = o.x + Math.sin(t * 0.9) * 10, by = 300 - t * 22;
    g.strokeStyle = 'rgba(200,200,190,0.6)'; g.lineWidth = 1; g.beginPath(); g.moveTo(bx, by + 18); g.quadraticCurveTo(bx + 6, by + 50, bx - 2, by + 80); g.stroke();
    fillEll('#b01a14', bx, by, 13, 16); fillEll('rgba(255,220,200,0.5)', bx - 4, by - 6, 3, 4);
  } else if (o.type === 'peek' && IMG[o.face]) {                 // espiando da borda, perto demais
    const im = IMG[o.face], h = 190, w = h * im.width / im.height;
    const k = o.gone ? clamp(1 - (t - o.gt) / 0.12, 0, 1) : clamp(t / 1.2, 0, 1) * 0.55;
    const x = o.side < 0 ? -w + w * k : 760 - w * k;
    g.save(); g.globalAlpha = 0.95; g.drawImage(im, x, 120, w, h); g.globalAlpha = 0.45;
    g.fillStyle = '#000'; g.fillRect(x, 120, w, h); g.restore();
  } else if (o.type === 'close' && IMG[o.face]) {                // colado na lente por um instante
    const im = IMG[o.face], h = 420, w = h * im.width / im.height;
    g.drawImage(im, 380 - w / 2 + rand(-8, 8), H / 2 - h / 2 + rand(-6, 6), w, h);
  }
}

const ROOMS = {
  1: roomStage, 2: roomDining, 3: roomBackstage, 4: roomStaff, 5: roomOffices, 6: roomCyber, 7: roomBunny, 8: roomLobby,
  9: roomHallB, 10: roomHallA, 11: roomCharles, 12: roomGenerator, 13: roomKitchen, 14: roomBath, 15: roomAlley, 16: roomParking,
};
// mapa: planta da pizzaria reduzida no canto do monitor
const MAP = { x: 407, y: 202, k: 0.163, ox: 130, oy: 15 };
const mp = (px, py) => [MAP.x + (px - MAP.ox) * MAP.k, MAP.y + (py - MAP.oy) * MAP.k];
function camAt(p) {
  for (const c of CAMS) for (const r of c.r) {
    const [x0, y0] = mp(r[0], r[1]), [x1, y1] = mp(r[2], r[3]);
    if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) return c;
  }
  return null;
}

function drawCamera() {
  const cam = S.cam;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  if (S.camBlack <= 0) {
    const off = -60 + Math.sin(performance.now() / 1000 * 0.35) * 60;
    const z = 1.03 + Math.sin(performance.now() / 1000 * 0.23) * 0.012;      // zoom "respirando"
    if (S.odd && S.odd.type === 'freeze' && S.odd.cam === cam && S.odd.t < 1.1 && FRZ.ok) g.drawImage(FRZ, 0, 0);   // fita pausada
    else {
      g.save(); g.translate(W / 2, H / 2); g.scale(z, z); g.translate(-W / 2 + off, -H / 2);
      ROOMS[cam](); camLife(cam); drawOdd(cam);
      g.restore();
      frx.drawImage(buf, 0, 0); FRZ.ok = true;
    }
    lowres();
  }
  if (S.camBlack > 0) txt('-- SEM SINAL --', W / 2, H / 2, 34, '#d8d4c0', 'center');
  if (S.odd && S.odd.type === 'freeze' && S.odd.cam === cam && S.odd.t < 1.1) osd('II PAUSE', W / 2, H / 2, 30, 'center');
  drawCamUI();
}

function clockStr() {
  const secs = Math.floor(S.time / HOUR * 3600);
  return [Math.floor(secs / 3600), Math.floor(secs / 60) % 60, secs % 60].map(v => String(v).padStart(2, '0')).join(':');
}

// texto de tela da fita: branco, contorno preto, como o OSD de um videocassete
function osd(s, x, y, size, align = 'left', col = '#f4f2ea') {
  txt(s, x + 1.5, y + 1.5, size, 'rgba(0,0,0,0.9)', align);
  txt(s, x, y, size, col, align);
}

function drawCamUI() {
  const cam = S.cam, blink = Math.floor(performance.now() / 650) % 2;
  osd('PLAY ▶', 26, 36, 26);
  osd(`CAM ${String(cam).padStart(2, '0')}`, 26, 60, 22);
  osd(CAM_NAMES[cam], 26, 78, 16, 'left', '#dcd8c8');
  if (blink) { fillEll('#e8180c', W - 176, 29, 5, 5); osd('REC', W - 166, 36, 22); }
  osd(`${tapeDate()}   ${clockStr()}   SP`, 26, H - 70, 16);
  drawMap();
}

function drawMap() {
  const [ax, ay] = mp(115, 5), [bx, by] = mp(1518, 948);
  g.fillStyle = 'rgba(0,0,0,0.72)'; g.fillRect(ax, ay - 13, bx - ax, by - ay + 13);
  g.strokeStyle = 'rgba(244,242,234,0.55)'; g.lineWidth = 1; g.strokeRect(ax + 0.5, ay - 12.5, bx - ax - 1, by - ay + 12);
  const hov = camAt(mouse);
  osd(hov ? `CAM ${String(hov.n).padStart(2, '0')}  ${hov.name}` : "BON'S BURGERS · FLOOR PLAN", ax + 4, ay - 3, 10);
  for (const c of CAMS) {
    const on = c.n === S.cam;
    g.fillStyle = on ? 'rgba(244,236,170,0.45)' : hov === c ? 'rgba(244,242,234,0.2)' : 'rgba(244,242,234,0.05)';
    for (const r of c.r) {
      const [x0, y0] = mp(r[0], r[1]), [x1, y1] = mp(r[2], r[3]);
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
  }
  // mesas do salão
  g.fillStyle = 'rgba(244,242,234,0.28)';
  for (const tx of [560, 648, 742, 842, 930]) for (const ty of [411, 486, 563]) {
    const [x, y] = mp(tx, ty); g.fillRect(x - 2, y - 2, 4, 4);
  }
  // paredes
  g.strokeStyle = 'rgba(244,242,234,0.85)'; g.lineWidth = 1;
  g.beginPath();
  for (const w of WALLS) for (let i = 0; i < w.length; i += 2) {
    const [x, y] = mp(w[i], w[i + 1]);
    if (i) g.lineTo(x, y); else g.moveTo(x, y);
  }
  g.stroke();
  // áreas externas tracejadas; depois, o aviso KEEP OUT do gerador
  g.save(); g.setLineDash([2, 2]); g.strokeStyle = 'rgba(244,242,234,0.5)';
  for (const c of CAMS) if (c.id === 'ALLEY' || c.id === 'PARKING') {
    const [x0, y0] = mp(c.r[0][0], c.r[0][1]), [x1, y1] = mp(c.r[0][2], c.r[0][3]);
    g.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1);
  }
  g.restore();
  const [kx, ky] = mp(1308, 212), [kx1, ky1] = mp(1408, 245);
  g.strokeStyle = '#b8403a'; g.strokeRect(kx, ky, kx1 - kx, ky1 - ky);
  const [ox0, oy0] = mp(OFFICE_R[0], OFFICE_R[1]), [ox1, oy1] = mp(OFFICE_R[2], OFFICE_R[3]);
  g.fillStyle = Math.floor(performance.now() / 600) % 2 ? 'rgba(200,48,30,0.85)' : 'rgba(106,20,12,0.85)';
  g.fillRect(ox0 + 1, oy0 + 1, ox1 - ox0 - 2, oy1 - oy0 - 2);
  txt('VOCÊ', (ox0 + ox1) / 2, (oy0 + oy1) / 2 + 3, 9, '#fff', 'center');
  // câmeras da planta
  g.fillStyle = '#f4f2ea';
  for (const [px, py, deg] of CAM_MARKS) {
    const [x, y] = mp(px, py), t = deg * Math.PI / 180;
    g.beginPath();
    for (const [d, l] of [[0, 3.2], [2.4, 2.8], [-2.4, 2.8]]) g.lineTo(x + Math.cos(t + d) * l, y + Math.sin(t + d) * l);
    g.fill();
  }
  for (const c of CAMS) {
    const [x0, y0] = mp(c.r[0][0], c.r[0][1]), [x1, y1] = mp(c.r[0][2], c.r[0][3]);
    osd(String(c.n).padStart(2, '0'), (x0 + x1) / 2, (y0 + y1) / 2 + 3, 10, 'center', c.n === S.cam ? '#fff8c0' : '#f4f2ea');
  }
}

/* =====================================================================
   HUD — sistema de segurança antigo
   ===================================================================== */
const BAR = { x: 120, y: 336, w: 250, h: 22 };

function drawBattery(x, y) {
  const p = Math.max(0, S.power);
  const critical = p < 35 || S.usage >= 3;
  const blink = Math.floor(performance.now() / (p < 15 ? 180 : 380)) % 2 === 0;
  const red = critical && blink;
  const col = red ? '#ff2a1a' : (critical ? '#6a1a12' : '#d8d4c0');
  g.strokeStyle = col; g.lineWidth = 2;
  g.strokeRect(x, y, 64, 22); g.fillStyle = col; g.fillRect(x + 64, y + 7, 4, 8);
  const segs = Math.ceil(p / 20);
  for (let i = 0; i < 5; i++) {
    g.fillStyle = i < segs ? (p < 35 ? (red ? '#ff2a1a' : '#5a1410') : '#c8c4a8') : 'rgba(255,255,255,0.06)';
    g.fillRect(x + 4 + i * 12, y + 4, 9, 14);
  }
  txt(`${Math.ceil(p)}%`, x + 76, y + 19, 26, red ? '#ff2a1a' : '#ece8d4');
  // velocidade da drenagem
  txt(`-${(S.drain * 60).toFixed(1)}%/MIN`, x, y + 38, 15, critical ? (blink ? '#ff4a3a' : '#7a2a20') : '#a8a490');
  if (p < 25 && blink) txt('!! ENERGIA ESGOTANDO !!', x, y - 8, 18, '#ff2a1a');
}

function drawSubs() {
  const tp = S.tape;
  if (tp.on && tp.line) {
    g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(110, 66, 420, 50);
    txt(tp.who, 118, 78, 12, tp.who.startsWith('FITA') ? '#c8b84a' : '#c83a2a');
    txt('[M] parar fita', 522, 78, 11, '#77735f', 'right');
    wrapText(tp.line, W / 2, 94, 400, 16, '#ece8d4', 1);
  }
  if (S.cap) txt(S.cap.text, W / 2, 150, 24, S.cap.col, 'center', Math.min(1, S.cap.t));
}

function drawHUD() {
  const hr = Math.min(5, Math.floor(S.time / HOUR));
  osd(`${hr === 0 ? 12 : hr} AM`, W - 24, 38, 34, 'right');
  osd(`NOITE ${S.night}`, W - 24, 58, 18, 'right', '#dcd8c8');
  txt('CYBERFUN TECH · SEG-73', W / 2, 20, 13, 'rgba(216,212,192,0.55)', 'center');
  if (mode === 'play') drawPauseBtn();
  if (!camUp()) osd(`${tapeDate()}   ${clockStr()}`, 20, 26, 15, 'left', 'rgba(244,242,234,0.75)');
  drawSubs();
  if (!S.po) drawBattery(20, camUp() ? H - 58 : H - 52);
  else txt('SEM ENERGIA', 20, H - 30, 24, Math.floor(performance.now() / 500) % 2 ? '#ff2a1a' : '#3a0a08');
  if (!S.po) {
    g.fillStyle = mouse.inBar ? 'rgba(220,220,200,0.35)' : 'rgba(220,220,200,0.15)';
    g.fillRect(BAR.x, BAR.y, BAR.w, BAR.h);
    g.strokeStyle = 'rgba(220,220,200,0.5)'; g.lineWidth = 1; g.strokeRect(BAR.x, BAR.y, BAR.w, BAR.h);
    txt(S.monitor ? '▼   ▼   ▼' : '▲   ▲   ▲', BAR.x + BAR.w / 2, BAR.y + 17, 18, '#ece8d4', 'center');
  }
}

/* =====================================================================
   TELAS
   ===================================================================== */
function drawLoading() {
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  txt(`CARREGANDO FITA... ${Math.floor(loaded / ASSETS.length * 100)}%`, W / 2, H / 2, 26, '#d8d4c0', 'center');
}

function drawMenu() {
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  // câmera externa: o letreiro da Bon's Burgers à noite
  if (IMG.outside) {
    g.save(); g.translate((Math.random() < 0.02 ? rand(-6, 6) : 0), 0);
    g.globalAlpha = 0.85; g.drawImage(IMG.outside, 140, -20, 520, 390); g.globalAlpha = 1;
    g.restore();
  }
  const gr = g.createLinearGradient(0, 0, W, 0);
  gr.addColorStop(0, 'rgba(0,0,0,0.97)'); gr.addColorStop(0.45, 'rgba(0,0,0,0.75)'); gr.addColorStop(1, 'rgba(0,0,0,0.25)');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  txt('CAM EXT  ·  ESTACIONAMENTO', W - 24, H - 18, 15, '#a8a490', 'right');
  txt("BON'S BURGERS", 34, 92, 56, '#e8e0c8');
  txt('TURNO DA NOITE', 36, 122, 28, '#a83a2a');
  txt('BRIGHTON, MICHIGAN · JULHO DE 1974', 36, 142, 12, '#77735f');
  const saved = store.get('bonNight', 1);
  // o Bon parado no estacionamento, olhando você escolher
  const tb = performance.now() / 1000;
  drawAnim('bon', 520, 372, 300, { dark: 0.45, tilt: Math.sin(tb * 0.4) * 0.12 + 0.1, nod: 0.6, eyes: Math.sin(tb * 0.3) > 0.7 ? 'human' : 'glow', look: [-0.6, 0.1] });
  const items = [{ label: 'NOVA NOITE', start: true, act: () => startNight(1) }];
  if (saved > 1) items.push({ label: `CONTINUAR  -  NOITE ${saved}`, start: true, act: () => startNight(saved) });
  items.push({ label: 'CONFIGURAÇÕES', act: () => openConfig('menu') });
  menuBtns = items.map((it, i) => ({ ...it, x: 36, y: 170 + i * 36, w: 260, h: 30 }));
  menuBtns.forEach(b => {
    const hov = mouse.x > b.x && mouse.x < b.x + b.w && mouse.y > b.y && mouse.y < b.y + b.h;
    txt((hov ? '> ' : '  ') + b.label, b.x, b.y + 22, 28, hov ? '#ffffff' : '#a8a490');
  });
  txt('Q/E portas · A/D luzes · ESPAÇO monitor · 1-9 câmeras · ESC pausa', 36, H - 58, 15, '#77735f');
  if (postOff) txt('Abra via http://localhost para o filtro VHS completo.', 36, H - 40, 14, '#a83a2a');
  txt('Fan game não oficial. The Walten Files © Martin Walls. Sem afiliação.', 36, H - 20, 14, '#55513f');
  if (Math.floor(performance.now() / 700) % 2) txt('PLAY ▶', W - 90, 30, 22, '#d8d4c0');
}

// o jogo congelado atrás dos menus
function drawPlayFrame() {
  if (!S) { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); return; }
  if (camUp()) drawCamera(); else { drawOffice(); if (S.monA > 0) drawMonitorFlip(); }
  drawHUD();
}
function pauseGame() {
  if (mode !== 'play' || S.po) return;
  setMode('pause'); AU.blip();
  if (AU.a) AU.a.suspend();
}
function resumeGame() {
  setMode('play');
  if (AU.a) { AU.a.resume(); AU.vol('amb', 1, 0.3); }
}
function drawPause() {
  drawPlayFrame();
  g.fillStyle = 'rgba(0,0,0,0.72)'; g.fillRect(0, 0, W, H);
  osd('II  PAUSE', 36, 70, 40);
  txt(`NOITE ${S.night}  ·  ${clockStr()}  ·  ${DIFFS[CFG.diff].name}`, 38, 96, 16, '#a8a490');
  const items = [
    ['CONTINUAR', resumeGame],
    ['CONFIGURAÇÕES', () => openConfig('pause')],
    ['REINICIAR NOITE', () => { if (AU.a) AU.a.resume(); startNight(S.night); }],
    ['SAIR PARA O MENU', () => { if (AU.a) AU.a.resume(); AU.vol('amb', 0.35, 0.3); AU.roomTone(null); setMode('menu'); fx.static = 1; }],
  ];
  menuBtns = items.map(([label, act], i) => ({ label, act, x: 36, y: 128 + i * 38, w: 300, h: 32 }));
  menuBtns.forEach(b => {
    const hov = mouse.x > b.x && mouse.x < b.x + b.w && mouse.y > b.y && mouse.y < b.y + b.h;
    txt((hov ? '> ' : '  ') + b.label, b.x, b.y + 24, 28, hov ? '#ffffff' : '#a8a490');
  });
  txt('ESC continua', 36, H - 20, 14, '#55513f');
}
// botão de menu no topo da tela durante a noite
const PBTN = { x: W / 2 - 46, y: 26, w: 92, h: 18 };
function drawPauseBtn() {
  const hov = mouse.x > PBTN.x && mouse.x < PBTN.x + PBTN.w && mouse.y > PBTN.y && mouse.y < PBTN.y + PBTN.h;
  g.fillStyle = hov ? 'rgba(220,220,200,0.35)' : 'rgba(0,0,0,0.45)'; g.fillRect(PBTN.x, PBTN.y, PBTN.w, PBTN.h);
  g.strokeStyle = 'rgba(220,220,200,0.5)'; g.lineWidth = 1; g.strokeRect(PBTN.x + 0.5, PBTN.y + 0.5, PBTN.w - 1, PBTN.h - 1);
  txt('II  MENU  [ESC]', W / 2, PBTN.y + 13, 11, '#ece8d4', 'center');
}

// menu SOM: um controle para cada tipo de som
function drawSound() {
  if (CFG.from === 'pause') drawPlayFrame();
  else if (IMG.outside) { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.globalAlpha = 0.25; g.drawImage(IMG.outside, 140, -20, 520, 390); g.globalAlpha = 1; }
  g.fillStyle = 'rgba(0,0,0,0.78)'; g.fillRect(0, 0, W, H);
  txt('CONFIGURAÇÕES', 36, 46, 36, '#e8e0c8');
  menuBtns = [];
  const hovOf = b => mouse.x > b.x && mouse.x < b.x + b.w && mouse.y > b.y && mouse.y < b.y + b.h;
  const row = (y, label, val, act, bars) => {
    const b = { x: 36, y, w: 568, h: 27, act };
    menuBtns.push(b);
    const c = hovOf(b) ? '#ffffff' : '#a8a490';
    txt(label, 36, y + 21, 20, c);
    txt('◀', 316, y + 21, 20, c);
    if (bars !== undefined) for (let n = 0; n < 10; n++) { g.fillStyle = n < bars ? (hovOf(b) ? '#fff' : '#d8d4c0') : 'rgba(216,212,192,0.16)'; g.fillRect(350 + n * 14, y + 8, 10, 15); }
    else txt(val, 420, y + 21, 20, c, 'center');
    txt(bars !== undefined ? `▶  ${val}` : '▶', 500, y + 21, 20, c);
  };
  txt('SOM', 36, 68, 14, '#77735f');
  SND_ROWS.forEach(([k, label], i) =>
    row(72 + i * 28, label, `${SND[k] * 10}%`, p => setSnd(k, p.x < 336 ? SND[k] - 1 : p.x > 500 ? SND[k] + 1 : Math.ceil((p.x - 350) / 14)), SND[k]));
  const dy = 72 + SND_ROWS.length * 28 + 20;
  txt('JOGO', 36, dy - 6, 14, '#77735f');
  row(dy, 'DIFICULDADE', DIFFS[CFG.diff].name, p => {
    CFG.diff = (CFG.diff + (p.x < 420 ? DIFFS.length - 1 : 1)) % DIFFS.length;
    store.set('bonDiff', CFG.diff); AU.blip();
  });
  txt(CFG.from === 'pause' ? 'vale a partir da próxima noite' : 'muda quantos se mexem e o gasto de energia', 36, dy + 46, 13, '#77735f');
  const back = { x: 36, y: dy + 54, w: 200, h: 30, act: () => { setMode(CFG.from); AU.blip(); } };
  menuBtns.push(back);
  txt((hovOf(back) ? '> ' : '  ') + 'VOLTAR', back.x, back.y + 22, 24, hovOf(back) ? '#fff' : '#a8a490');
  txt('ESC volta · - + mudam o volume geral', 36, H - 10, 14, '#55513f');
}

function drawIntro() {
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  const a = clamp(Math.min(modeT, 4.5 - modeT), 0, 1);
  txt('12:00 AM', W / 2, H / 2 - 20, 48, '#ece8d4', 'center', a);
  txt(`NOITE ${S.night}  ·  ${DIFFS[CFG.diff].name}`, W / 2, H / 2 + 16, 30, '#a83a2a', 'center', a);
  txt(`${tapeDate()}  ·  RICHIE, ZELADOR DO TURNO DA NOITE`, W / 2, H / 2 - 66, 13, '#77735f', 'center', a);
  wrapText(NIGHT_LINES[Math.min(S.night, 5)], W / 2, H / 2 + 60, 460, 18, '#a8a490', a);
}

function wrapText(s, x, y, maxW, size, col, a) {
  g.font = `${size}px ${FONT}`;
  let line = '', yy = y;
  for (const w of s.split(' ')) {
    const test = line ? line + ' ' + w : w;
    if (g.measureText(test).width > maxW && line) { txt(line, x, yy, size, col, 'center', a); line = w; yy += size + 2; }
    else line = test;
  }
  if (line) txt(line, x, yy, size, col, 'center', a);
}

const JS_IMG = { bon: 'js_bon', gbon: 'face_gbon' };
if (GORE_EGG) JS_IMG.sha = 'js_sha';
// jumpscare no estilo FNAF: vem do lado da porta, para na cara da câmera e sacode a cabeça gritando
function drawJumpscare() {
  const t = S.js.t, who = S.js.who, im = IMG[JS_IMG[who]];
  const a = S.anims.find(x => x.id === who), side = a ? (a.side === 'L' ? -1 : 1) : 0;
  const k = Math.min(1, t / 0.14), ease = 1 - Math.pow(1 - k, 3), thr = t > 0.14 ? 1 : 0;
  // a sala atrás dele, quase apagada
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  if (who !== 'gbon') {
    g.save(); try { drawOffice(); } catch (e) { /* sem sala */ } g.restore();
    g.fillStyle = 'rgba(0,0,0,0.78)'; g.fillRect(0, 0, W, H);
  }
  const amp = 4 + thr * 15;
  const jx = (Math.random() - 0.5) * 2 * amp + side * W * 0.45 * (1 - ease), jy = (Math.random() - 0.5) * amp;
  const rot = Math.sin(t * 47) * 0.07 * thr + (Math.random() - 0.5) * 0.04;
  if (!im && RIG[who] && VAR[who]) {
    const R = RIG[who];
    const hh = H * 1.15 / R.split * (0.4 + ease * 0.42 + Math.sin(t * 31) * 0.03 * thr);
    const w = hh * VAR[who].width / VAR[who].height;
    const fy = H * 0.56 + hh - hh * R.split * 0.5 + jy;
    const x = W / 2 - w * (R.px - 0.5) + jx;
    const o = { eyes: 'human', hat: who === 'charles', faceless: who === 'charles' && Math.random() < 0.4, tilt: rot, nod: Math.sin(t * 38) * 0.3 * thr };
    drawAnim(who, x + 18, fy, hh * 1.03, { ...o, a: 0.22 });                     // fantasma duplicado da fita
    drawAnim(who, x, fy, hh, { ...o, dark: 0.1 });
  } else if (im) {
    const base = Math.max(W / im.width, H / im.height);
    const sc = base * (0.6 + ease * 0.9 + Math.sin(t * 31) * 0.04 * thr);
    const w = im.width * sc, h = im.height * sc;
    g.save();
    g.translate(W / 2 + jx, H / 2 + jy); g.rotate(rot);
    g.drawImage(im, -w / 2, -h / 2, w, h);
    g.globalAlpha = 0.25; g.drawImage(im, -w / 2 + rand(-30, 30), -h / 2, w * 1.05, h * 1.05);
    g.restore();
  }
  // clarão no impacto e piscadas de fita
  if (t < 0.05 || (thr && Math.random() < 0.07)) { g.fillStyle = `rgba(235,235,225,${t < 0.05 ? 0.8 : 0.35})`; g.fillRect(0, 0, W, H); }
  if (GORE_EGG && Math.random() < 0.25) { g.fillStyle = 'rgba(140,0,0,0.3)'; g.fillRect(0, 0, W, H); }
  const vg = g.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, W * 0.65);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.75)');
  g.fillStyle = vg; g.fillRect(0, 0, W, H);
}

function drawOver() {
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  txt('FIM DA TRANSMISSÃO', W / 2, H / 2 - 10, 44, '#ece8d4', 'center');
  txt(DEATH_LINES[S.js.who] || '', W / 2, H / 2 + 22, 20, '#a83a2a', 'center');
  if (modeT > 2.5 && Math.floor(performance.now() / 600) % 2) txt('[ clique para rebobinar ]', W / 2, H - 40, 18, '#a8a490', 'center');
}

function drawWin() {
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  const k = clamp((modeT - 1) / 1.5, 0, 1);
  g.save(); g.beginPath(); g.rect(0, H / 2 - 40, W, 60); g.clip();
  txt('5', W / 2 - 40, H / 2 + 6 - k * 60, 64, '#ece8d4', 'center');
  txt('6', W / 2 - 40, H / 2 + 66 - k * 60, 64, '#ece8d4', 'center');
  g.restore();
  txt('AM', W / 2 + 30, H / 2 + 6, 64, '#ece8d4', 'center');
  if (modeT > 3) txt(S.night >= 5 ? 'Você sobreviveu à última noite.' : `Você sobreviveu à noite ${S.night}.`, W / 2, H / 2 + 60, 22, '#a8a490', 'center');
  if (S.night < 5 && modeT > 4.5 && Math.floor(performance.now() / 600) % 2) txt('[ clique para continuar ]', W / 2, H - 40, 18, '#a8a490', 'center');
}

const CRASH_LINES = [
  'bonsburgers.exe', '',
  'Ocorreu um erro fatal ao ler a fita.',
  'EXCEÇÃO 0x0000BB74 no endereço 0x00001974', '',
  'MEMÓRIA CORROMPIDA: setor 02 "DINING AREA"',
  '> a cadeira dele está vazia',
  '> a cadeira dele está vazia',
  '> a cadeira dele está vazia',
  '> você olhou', '',
  '[ pressione qualquer tecla para reiniciar ]',
];
function drawCrash() {
  if (modeT < 2.4) return;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  const n = Math.min(CRASH_LINES.length, Math.floor((modeT - 2.4) * 4));
  g.font = '15px "Courier New", monospace'; g.textAlign = 'left'; g.fillStyle = '#c8c8c8';
  for (let i = 0; i < n; i++) g.fillText(CRASH_LINES[i], 40, 50 + i * 20);
  if (Math.floor(performance.now() / 500) % 2) g.fillRect(40, 50 + n * 20 - 12, 9, 14);
}

/* ------------------------------------------------------------------
   FINAL (zerou a noite 5): 6 AM, a fita continua gravando...
   o Bon chega mais perto a cada piscada, silêncio, e o susto bizarro.
   ------------------------------------------------------------------ */
const FIN = { blink: 1.2, dark: 6.6, scare: 7.4, cut: 10.2, end: 11.4, dbg: 0 };
const FTMP = document.createElement('canvas'); FTMP.width = W; FTMP.height = H;
const FTX = FTMP.getContext('2d');
const FIN_POS = [null, [150, 300, 190], [255, 325, 250], [315, 370, 330], [320, 520, 520]];
function startFinale() {
  setMode('finale');
  S.monitor = false; S.monA = 0; S.lights.L = S.lights.R = false;
  S.anims.forEach(a => { a.loc = 'STAGE'; });
  FIN.stage = 0; FIN.next = FIN.blink + 0.9; FIN.off = 0; FIN.sfx = {};
  AU.vol('amb', 0, 0.2); AU.vol('buzzG', 0); AU.vol('hissG', 0.25);
}
function updateFinale(dt) {
  if (FIN.dbg) { modeT = FIN.dbg; }
  const t = modeT, once = k => !FIN.sfx[k] && (FIN.sfx[k] = true);
  fx.floor = 0.02; fx.sat = 0.9;
  if (t > FIN.blink && t < FIN.dark) {
    if (once('box')) AU.musicBoxSlow();
    // a lâmpada pisca; a cada piscada ele está mais perto
    FIN.off = Math.max(0, FIN.off - dt);
    if (t > FIN.next && FIN.stage < 4) {
      FIN.off = 0.22; FIN.stage++; FIN.next = t + 1.15 - FIN.stage * 0.12;
      AU.lightClick(); AU.step(-0.3, 0.25 + FIN.stage * 0.15);
      if (FIN.stage === 4) AU.breath(0);
    }
    if (FIN.dbg) { FIN.stage = Math.min(4, Math.floor((t - FIN.blink) / 1.0)); FIN.off = 0; }
  } else if (t >= FIN.dark && t < FIN.scare) {
    if (once('mute')) { AU.vol('hissG', 0); AU.vol('staticG', 0); }
  } else if (t >= FIN.scare && t < FIN.cut) {
    if (once('scare')) AU.bizarre();
    fx.glitch = 0.7; fx.shake = 0.45; fx.static = 0.05 + Math.random() * 0.12;
  } else if (t >= FIN.cut) {
    fx.static = 0; fx.glitch = 0; fx.floor = 0;
  }
}
// desenha um quadro "errado": um rosto diferente a cada poucos frames, esticado e pulsando
function finaleFace(t) {
  const who = ['bon', 'img', 'sha', 'bon', 'suzie', 'img'][Math.floor(t / 0.07) % 6];
  const pulse = 1 + 0.25 * Math.abs(Math.sin(t * 22));
  g.save();
  g.translate(W / 2 + rand(-14, 14), H / 2 + rand(-10, 10));
  g.rotate(Math.sin(t * 41) * 0.12);
  g.scale(pulse * (Math.random() < 0.2 ? -1 : 1), pulse * (1 + 0.35 * Math.abs(Math.sin(t * 9))));
  if (who === 'img' && IMG.js_bon) {
    const im = IMG.js_bon, sc = Math.max(W / im.width, H / im.height) * 1.1;
    g.drawImage(im, -im.width * sc / 2, -im.height * sc / 2, im.width * sc, im.height * sc);
  } else if (VAR[who] && RIG[who]) {
    const R = RIG[who], hh = H * 0.85 / R.split;
    drawAnim(who, 0, hh * (1 - R.split * 0.5), hh, { eyes: 'human', nod: Math.sin(t * 60) * 0.6, tilt: Math.sin(t * 33) * 0.25 });
  }
  g.restore();
}
function drawFinale() {
  const t = modeT;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  if (t < FIN.blink) {
    txt('PLAY ▶', 24, 36, 22, '#ece8d4');
    txt('JUL. 20 1974   06:00:0' + Math.min(9, Math.floor(t * 3)) + ' AM', 24, 60, 18, '#ece8d4');
    return;
  }
  if (t < FIN.dark) {
    if (FIN.off > 0) return;                                   // apagão da lâmpada
    g.save(); try { drawOffice(); } catch (e) { /* sem sala */ } g.restore();
    g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, 0, W, H);
    const ps = FIN_POS[FIN.stage];
    if (ps) {
      const shake = FIN.stage >= 3 ? rand(-2, 2) : 0;
      drawAnim('bon', ps[0] + shake, ps[1], ps[2], { dark: 0.55 - FIN.stage * 0.08, eyes: 'human', tilt: FIN.stage === 4 ? 0.18 : 0.05 * FIN.stage });
    }
    txt('JUL. 20 1974   06:0' + Math.floor((t - FIN.blink) / 2) + ' AM', 24, 36, 16, '#ece8d4');
    return;
  }
  if (t < FIN.scare) return;                                    // silêncio total
  if (t < FIN.cut) {
    const k = t - FIN.scare;
    finaleFace(k);
    // fatias da fita deslocadas para os lados
    FTX.clearRect(0, 0, W, H); FTX.drawImage(buf, 0, 0);
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 12) {
      const off = Math.random() < 0.12 ? rand(-70, 70) : rand(-4, 4);
      g.drawImage(FTMP, 0, y, W, 12, off, y, W, 12);
    }
    // inversão de cor em alguns quadros
    if (Math.random() < 0.22) { g.globalCompositeOperation = 'difference'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over'; }
    if (k < 0.06 || Math.random() < 0.06) { g.fillStyle = 'rgba(240,240,230,0.85)'; g.fillRect(0, 0, W, H); }
    if (Math.random() < 0.1) txt(pick(['RICHIE', 'FIQUE', 'NÃO SAIA', '722', 'VOCÊ OLHOU']), W / 2 + rand(-120, 120), H / 2 + rand(-80, 80), 70, '#ece8d4', 'center');
    return;
  }
  if (t < FIN.end) return;                                      // corte seco
  const a1 = clamp((t - FIN.end) / 1, 0, 1), a2 = clamp((t - FIN.end - 1.5) / 1, 0, 1);
  txt('20 de julho de 1974.', W / 2, H / 2 - 24, 30, '#ece8d4', 'center', a1);
  txt('A Bon\'s Burgers fecha as portas.', W / 2, H / 2 + 8, 22, '#a8a490', 'center', a1);
  txt('A fita acabou.', W / 2, H / 2 + 44, 22, '#a8a490', 'center', a2);
  if (t > FIN.end + 3 && Math.floor(performance.now() / 600) % 2) txt('[ clique para voltar ao menu ]', W / 2, H - 40, 18, '#a8a490', 'center');
}

/* =====================================================================
   PÓS-PROCESSAMENTO CCTV/VHS
   distorção de lente nas bordas + scanlines + aberração RGB + dessaturação
   + granulação pesada + vinheta + rasgos de fita + roll + head-switching
   ===================================================================== */
const outImg = out ? out.createImageData(W, H) : null;
const vig = new Float32Array(W * H);
const mapX = new Int16Array(W * H), mapY = new Int16Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const nx = (x - W / 2) / (W / 2), ny = (y - H / 2) / (H / 2);
  const r2 = nx * nx + ny * ny, f = 1 + 0.07 * r2;          // barril: bordas puxadas
  const sx = Math.round(W / 2 + nx * f * W / 2), sy = Math.round(H / 2 + ny * f * H / 2);
  const p = y * W + x;
  const inside = sx >= 0 && sx < W && sy >= 0 && sy < H;
  mapX[p] = inside ? sx : -1; mapY[p] = inside ? sy : 0;
  const d = Math.sqrt(nx * nx * 0.8 + ny * ny);
  let v = Math.max(0.06, 1 - Math.pow(d / 1.25, 2.6) * 0.8);
  if (y % 2) v *= 0.93;
  vig[p] = inside ? v : 0;
}
const NOISE_N = 1 << 18;
const noise = new Uint8Array(NOISE_N + W);
for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 255;
const rowShift = new Int16Array(H);
const rowL = new Float32Array(W), pu = new Float32Array(W + 1), pv = new Float32Array(W + 1);
let trackY = 0;

const GLP = GLX && (() => {
  const gl = GLX;
  const VS = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }';
  const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D img, rows;
uniform vec2 R;
uniform float glt, st, sat, cd, CR, nAmp, roll, trackY, seed, raw;
float hash(vec2 q){ return fract(sin(dot(q, vec2(12.9898, 78.233)) + seed) * 43758.5453); }
// barril: devolve o pixel de origem (ou -1 se fora)
vec2 barrel(float x, float y){
  float nx = (x - R.x * 0.5) / (R.x * 0.5), ny = (y - R.y * 0.5) / (R.y * 0.5);
  float f = 1.0 + 0.07 * (nx * nx + ny * ny);
  return floor(vec2(R.x * 0.5 + nx * f * R.x * 0.5, R.y * 0.5 + ny * f * R.y * 0.5) + 0.5);
}
vec3 tex(float x, float y){ return texture2D(img, vec2((clamp(x, 0.0, R.x - 1.0) + 0.5) / R.x, (y + 0.5) / R.y)).rgb * 255.0; }
float luma(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
void main(){
  float x = floor(gl_FragCoord.x), y = R.y - 1.0 - floor(gl_FragCoord.y);
  vec2 m = barrel(x, y);
  if (raw > 0.5) { gl_FragColor = (m.x < 0.0 || m.x >= R.x || m.y < 0.0 || m.y >= R.y) ? vec4(0,0,0,1) : vec4(tex(m.x, m.y) / 255.0, 1.0); return; }
  if (m.x < 0.0 || m.x >= R.x || m.y < 0.0 || m.y >= R.y) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec4 rw = texture2D(rows, vec2((y + 0.5) / R.y, 0.5));
  float sh = rw.r * 255.0 - 128.0, drop = rw.g > 0.5 ? 60.0 : 0.0;
  float ty = y - (trackY - 40.0);
  float track = (ty > 0.0 && ty < 9.0) ? 1.0 - abs(ty - 4.5) / 4.5 : 0.0;
  float sy = mod(m.y + roll, R.y);
  float sx = clamp(m.x + sh + floor(track * 6.0 + 0.5), 0.0, R.x - 1.0);
  float L = luma(tex(sx, sy));
  // croma atrasado e borrado na horizontal
  float U = 0.0, V = 0.0, cn = 0.0;
  for (int k = -6; k <= 6; k++) {
    float fk = float(k);
    if (abs(fk) > CR) continue;
    float xx = x + fk;
    if (xx < 0.0 || xx > R.x - 1.0) continue;
    cn += 1.0;
    vec2 mm = barrel(xx, y);
    if (mm.x < 0.0 || mm.x >= R.x) continue;
    float s2 = clamp(mm.x + sh + floor(track * 6.0 + 0.5), 0.0, R.x - 1.0);
    vec3 c = tex(max(s2 - cd, 0.0), sy);
    float lj = luma(c);
    U += c.b - lj; V += c.r - lj;
  }
  U = U / max(cn, 1.0) * sat; V = V / max(cn, 1.0) * sat;
  float n = floor(hash(vec2(x, y)) * 255.0);
  float stR = y >= R.y - 7.0 ? max(st, 0.5) : st;
  L = 12.0 + L * 0.95 + (n - 128.0) * nAmp + drop + track * (n - 100.0) * 0.9;
  if (stR > 0.0) { L = L * (1.0 - stR) + n * stR; U *= 1.0 - stR; V *= 1.0 - stR; }
  float ln = clamp(L / 255.0, 0.0, 1.0), shd = (1.0 - ln) * (1.0 - ln), hl = ln * ln;
  vec3 c = vec3(L + V, L - 0.509 * V - 0.194 * U, L + U);
  c += vec3(shd * 7.0 + hl * 10.0, shd * 4.0 + hl * 3.0, shd * 3.0 - hl * 12.0);
  float nx = (x - R.x * 0.5) / (R.x * 0.5), ny = (y - R.y * 0.5) / (R.y * 0.5);
  float d = sqrt(nx * nx * 0.8 + ny * ny);
  float v = max(0.06, 1.0 - pow(d / 1.25, 2.6) * 0.8);
  if (mod(y, 2.0) > 0.5) v *= 0.93;
  gl_FragColor = vec4(clamp(c * v, 0.0, 255.0) / 255.0, 1.0);
}`;
  const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  try {
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr);
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const ap = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(ap); gl.vertexAttribPointer(ap, 2, gl.FLOAT, false, 0, 0);
    const mkTex = unit => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return t; };
    const tImg = mkTex(0), tRows = mkTex(1);
    const U = {}; ['img', 'rows', 'R', 'glt', 'st', 'sat', 'cd', 'CR', 'nAmp', 'roll', 'trackY', 'seed', 'raw'].forEach(k => { U[k] = gl.getUniformLocation(pr, k); });
    gl.uniform1i(U.img, 0); gl.uniform1i(U.rows, 1); gl.uniform2f(U.R, W, H);
    gl.viewport(0, 0, W, H);
    return { gl, tImg, tRows, U, rowData: new Uint8Array(H * 4) };
  } catch (e) { console.warn('WebGL indisponível, usando o filtro em JS:', e); return null; }
})();

function postGL() {
  const P = GLP;
  if (!P) { postCPUFallback(); return; }
  const gl = P.gl, gl2 = fx.glitch, st = Math.min(1, fx.static);
  const tm = performance.now() / 1000;
  trackY = (trackY + 0.6) % (H + 80);
  for (let y = 0; y < H; y++) rowShift[y] = Math.round(Math.sin(y * 0.045 + tm * 3) * 0.8);
  if (gl2 > 0.05) {
    const bands = 1 + Math.floor(gl2 * 4);
    for (let b = 0; b < bands; b++) {
      const by = Math.floor(Math.random() * H), bh = 2 + Math.floor(Math.random() * 30 * gl2);
      const sh = Math.round((Math.random() - 0.5) * 80 * gl2);
      for (let y = by; y < Math.min(H, by + bh); y++) rowShift[y] += sh;
    }
  }
  for (let y = H - 7; y < H; y++) rowShift[y] += 6 + Math.floor(Math.random() * 10);
  const rd = P.rowData;
  for (let y = 0; y < H; y++) {
    rd[y * 4] = clamp(rowShift[y] + 128, 0, 255);
    rd[y * 4 + 1] = Math.random() < 0.003 + gl2 * 0.03 ? 255 : 0;
  }
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, P.tRows);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, H, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rd);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, P.tImg);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  const U = P.U;
  gl.uniform1f(U.glt, gl2); gl.uniform1f(U.st, st); gl.uniform1f(U.sat, fx.sat);
  gl.uniform1f(U.cd, 2 + Math.round(gl2 * 6)); gl.uniform1f(U.CR, 3 + Math.round(gl2 * 3));
  gl.uniform1f(U.nAmp, 0.025 + st * 0.4);
  gl.uniform1f(U.roll, gl2 > 0.6 ? Math.floor(Math.random() * H * 0.12 * gl2) : 0);
  gl.uniform1f(U.trackY, trackY); gl.uniform1f(U.seed, Math.random() * 1000);
  gl.uniform1f(U.raw, RAW ? 1 : 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}
// sem shader mas com WebGL na tela: mostra a imagem sem filtro
function postCPUFallback() {
  const gl = GLX;
  if (!postCPUFallback.p) {
    const VS = 'attribute vec2 p; varying vec2 u; void main(){ u = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }';
    const FS = 'precision mediump float; uniform sampler2D img; varying vec2 u; void main(){ gl_FragColor = texture2D(img, u); }';
    const pr = gl.createProgram();
    [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]].forEach(([t, src]) => { const o = gl.createShader(t); gl.shaderSource(o, src); gl.compileShader(o); gl.attachShader(pr, o); });
    gl.linkProgram(pr); gl.useProgram(pr);
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const ap = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(ap); gl.vertexAttribPointer(ap, 2, gl.FLOAT, false, 0, 0);
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.viewport(0, 0, W, H);
    postCPUFallback.p = true;
  }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

function post() {
  if (GLX) { postGL(); return; }
  if (postOff || RAW) { out.drawImage(buf, 0, 0); return; }
  let src;
  const q0 = performance.now();
  try { src = g.getImageData(0, 0, W, H).data; }
  catch (e) { postOff = true; out.drawImage(buf, 0, 0); return; }   // file:// contamina o canvas
  const qa = performance.now();
  const d = outImg.data;
  const gl = fx.glitch, st = Math.min(1, fx.static), sat = fx.sat;
  const cd = 2 + Math.round(gl * 6);                        // atraso do croma (cor "escorre" para a direita)
  const CR = 3 + Math.round(gl * 3);                        // banda de croma estreita = cor borrada
  const nAmp = 0.025 + st * 0.4;
  const roll = gl > 0.6 ? Math.floor(Math.random() * H * 0.12 * gl) : 0;
  const tm = performance.now() / 1000;
  trackY = (trackY + 0.6) % (H + 80);

  for (let y = 0; y < H; y++) rowShift[y] = Math.round(Math.sin(y * 0.045 + tm * 3) * 0.8);
  if (gl > 0.05) {
    const bands = 1 + Math.floor(gl * 4);
    for (let b = 0; b < bands; b++) {
      const by = Math.floor(Math.random() * H), bh = 2 + Math.floor(Math.random() * 30 * gl);
      const sh = Math.round((Math.random() - 0.5) * 80 * gl);
      for (let y = by; y < Math.min(H, by + bh); y++) rowShift[y] += sh;
    }
  }
  for (let y = H - 7; y < H; y++) rowShift[y] += 6 + Math.floor(Math.random() * 10);

  for (let y = 0; y < H; y++) {
    const sh = rowShift[y], nOff = (Math.random() * NOISE_N) | 0;
    const ty = y - (trackY - 40), track = ty > 0 && ty < 9 ? 1 - Math.abs(ty - 4.5) / 4.5 : 0;   // faixa de tracking
    const drop = Math.random() < 0.003 + gl * 0.03 ? 60 : 0;
    const stR = y >= H - 7 ? Math.max(st, 0.5) : st;
    // 1) luma + croma (amostrado com atraso)
    pu[0] = 0; pv[0] = 0;
    for (let x = 0; x < W; x++) {
      const p = y * W + x, mx = mapX[p];
      if (mx < 0) { rowL[x] = -1; pu[x + 1] = pu[x]; pv[x + 1] = pv[x]; continue; }
      const rowBase = ((mapY[p] + roll) % H) * W;
      let sx = mx + sh + (track ? Math.round(track * 6) : 0);
      if (sx < 0) sx = 0; else if (sx >= W) sx = W - 1;
      let cx = sx - cd; if (cx < 0) cx = 0;
      const i = (rowBase + sx) * 4, j = (rowBase + cx) * 4;
      rowL[x] = src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114;
      const lj = src[j] * 0.299 + src[j + 1] * 0.587 + src[j + 2] * 0.114;
      pu[x + 1] = pu[x] + (src[j + 2] - lj);
      pv[x + 1] = pv[x] + (src[j] - lj);
    }
    // 2) croma borrado na horizontal + grão + gradação (sombra índigo, luz quente)
    for (let x = 0; x < W; x++) {
      const p = y * W + x, o = p * 4;
      let L = rowL[x];
      if (L < 0) { d[o] = d[o + 1] = d[o + 2] = 0; d[o + 3] = 255; continue; }
      const a0 = x > CR ? x - CR : 0, a1 = x + CR < W ? x + CR : W - 1, cn = a1 - a0 + 1;
      let U = (pu[a1 + 1] - pu[a0]) / cn * sat, V = (pv[a1 + 1] - pv[a0]) / cn * sat;
      const n = noise[nOff + x];
      L = 12 + L * 0.95 + (n - 128) * nAmp + drop + track * (n - 100) * 0.9;
      if (stR > 0) { L = L * (1 - stR) + n * stR; U *= 1 - stR; V *= 1 - stR; }
      const ln = L < 0 ? 0 : L > 255 ? 1 : L / 255, shd = (1 - ln) * (1 - ln), hl = ln * ln;
      let r = L + V, gg = L - 0.509 * V - 0.194 * U, b = L + U;
      r += shd * 7 + hl * 10; gg += shd * 4 + hl * 3; b += shd * 3 - hl * 12;   // pretos leitosos quentes, luz amarelada
      const v = vig[p];
      d[o] = r * v; d[o + 1] = gg * v; d[o + 2] = b * v; d[o + 3] = 255;
    }
  }
  const q1 = performance.now();
  out.putImageData(outImg, 0, 0);
  const q2 = performance.now();
  PERF.gi = (PERF.gi || 0) * 0.95 + (qa - q0) * 0.05; PERF.lp = (PERF.lp || 0) * 0.95 + (q1 - qa) * 0.05; PERF.pi = (PERF.pi || 0) * 0.95 + (q2 - q1) * 0.05;
}

/* =====================================================================
   RENDER
   ===================================================================== */
function render() {
  if (mode === 'crash' && modeT < 2.4) return;
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (fx.shake > 0) g.translate((Math.random() - 0.5) * 20 * fx.shake, (Math.random() - 0.5) * 20 * fx.shake);
  switch (mode) {
    case 'loading': drawLoading(); break;
    case 'menu': drawMenu(); break;
    case 'config': drawSound(); break;
    case 'pause': drawPause(); break;
    case 'intro': drawIntro(); break;
    case 'play':
      if (camUp()) drawCamera();
      else { updateThumbs(); drawOffice(); if (S.monA > 0) drawMonitorFlip(); }
      drawHUD();
      break;
    case 'jumpscare': drawJumpscare(); break;
    case 'over': drawOver(); break;
    case 'win': drawWin(); break;
    case 'crash': drawCrash(); break;
    case 'finale': drawFinale(); break;
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
}

/* =====================================================================
   INPUT
   ===================================================================== */
const keys = {};

function toCanvas(e) {
  const r = screen.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
const inBar = p => p.x > BAR.x && p.x < BAR.x + BAR.w && p.y > BAR.y - 6 && p.y < H;

screen.addEventListener('pointermove', e => {
  const p = toCanvas(e);
  mouse.x = p.x; mouse.y = p.y;
  const now = inBar(p);
  if (mode === 'play' && now && !mouse.inBar && e.pointerType === 'mouse') setMonitor(!S.monitor);
  mouse.inBar = now;
});

screen.addEventListener('pointerdown', e => {
  AU.init();
  const p = toCanvas(e);
  mouse.x = p.x; mouse.y = p.y;
  handleClick(p, e.pointerType);
});

function handleClick(p, type) {
  if (mode === 'menu' || mode === 'config' || mode === 'pause') {
    const b = menuBtns.find(b => p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h);
    if (b) b.act(p);
    return;
  }
  if (mode === 'intro') { if (modeT > 0.5) { setMode('play'); AU.vol('amb', 1, 0.8); } return; }
  if (mode === 'over') { if (modeT > 2.5) { setMode('menu'); fx.static = 1; } return; }
  if (mode === 'win') {
    if (modeT > 4.5 && S.night < 5) startNight(S.night + 1);
    return;
  }
  if (mode === 'crash') { if (modeT > 4) exitCrash(); return; }
  if (mode === 'finale') { if (modeT > FIN.end + 3) { setMode('menu'); fx.static = 1; } return; }
  if (mode !== 'play') return;

  if (p.x > PBTN.x && p.x < PBTN.x + PBTN.w && p.y > PBTN.y && p.y < PBTN.y + PBTN.h) { pauseGame(); return; }
  if (inBar(p) && type !== 'mouse') { setMonitor(!S.monitor); return; }
  if (camUp()) {
    const c = camAt(p);
    if (c) switchCam(c.n);
    return;
  }
  const wx = p.x + S.pan, wy = p.y, rx = REC.x + deskOffset();
  if (wx > rx && wx < rx + REC.w && wy > REC.y && wy < REC.y + REC.h) { stopTape(); return; }
  for (const side of ['L', 'R']) {
    const b = BTN[side];
    if (Math.hypot(wx - b.door[0], wy - b.door[1]) < 15) { toggleDoor(side); return; }
    if (Math.hypot(wx - b.light[0], wy - b.light[1]) < 15) { toggleLight(side); return; }
  }
}

window.addEventListener('keydown', e => {
  keys[e.key] = true;
  AU.init();
  if (mode === 'crash') { if (modeT > 4) exitCrash(); return; }
  if (mode === 'finale') { if (modeT > FIN.end + 3) { setMode('menu'); fx.static = 1; } return; }
  if (e.key === '-' || e.key === '_') { setVol(VOL.step - 1); return; }
  if (e.key === '+' || e.key === '=') { setVol(VOL.step + 1); return; }
  if (mode === 'config' && (e.key === 'Escape' || e.key === 'Enter')) { setMode(CFG.from); return; }
  if (mode === 'pause' && (e.key === 'Escape' || e.key === 'p' || e.key === 'P')) { resumeGame(); return; }
  if (mode === 'play' && (e.key === 'Escape' || e.key === 'p' || e.key === 'P')) { pauseGame(); return; }
  if (mode === 'menu' && (e.key === 'Enter' || e.key === ' ')) { menuBtns.filter(b => b.start).pop()?.act(); return; }
  if (mode !== 'play') return;
  const k = e.key.toLowerCase();
  if (k === ' ' || k === 's') { e.preventDefault(); setMonitor(!S.monitor); }
  else if (k === 'q') toggleDoor('L');
  else if (k === 'e') toggleDoor('R');
  else if (k === 'a') toggleLight('L');
  else if (k === 'd') toggleLight('R');
  else if (k >= '1' && k <= '9') switchCam(+k);
  else if (k === '0') switchCam(10);
  else if (camUp() && (e.key === 'ArrowUp' || e.key === 'ArrowRight')) switchCam(S.cam % CAMS.length + 1);
  else if (camUp() && (e.key === 'ArrowDown' || e.key === 'ArrowLeft')) switchCam((S.cam + CAMS.length - 2) % CAMS.length + 1);
  else if (k === 'm') stopTape();
  if (DEBUG) {
    if (k === 'f') { S.gb.done = false; spawnGbon(); }
    if (k === 'g') spawnShadow(SH_SPOTS[S.cam] ? S.cam : CAM.HALLB);
    if (k === 'o') S.power = 3;
    if (k === 't') S.time += HOUR;
    if (k === 'c') S.ch.stage = 3;
    if (k === 'h') moveTo(anim('sha'), 'RDOOR');
  }
});
window.addEventListener('keyup', e => { keys[e.key] = false; });

/* =====================================================================
   LOOP
   ===================================================================== */
let lastT = performance.now();
const PERF = { on: DEBUG && /[?&]fps/.test(location.search), u: 0, r: 0, p: 0, f: 0 };
function loop(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000);
  PERF.f = PERF.f * 0.95 + (now - lastT) * 0.05;
  lastT = now;
  const t0 = performance.now(); update(dt);
  const t1 = performance.now(); render();
  if (PERF.on && GLX) { G0.setTransform(1, 0, 0, 1, 0, 0); G0.fillStyle = '#000'; G0.fillRect(150, 150, 340, 26); G0.fillStyle = '#0f0'; G0.font = '18px monospace'; G0.fillText(`${GLP ? 'GPU' : 'GL?'} u${PERF.u.toFixed(1)} r${PERF.r.toFixed(1)} p${PERF.p.toFixed(1)} f${PERF.f.toFixed(1)}`, 156, 169); }
  const t2 = performance.now(); post();
  const t3 = performance.now();
  PERF.u = PERF.u * 0.95 + (t1 - t0) * 0.05; PERF.r = PERF.r * 0.95 + (t2 - t1) * 0.05; PERF.p = PERF.p * 0.95 + (t3 - t2) * 0.05;
  if (PERF.on && out) {
    out.fillStyle = '#000'; out.fillRect(0, 0, 470, 22);
    out.fillStyle = '#0f0'; out.font = '16px monospace';
    out.fillText(`u${PERF.u.toFixed(1)} r${PERF.r.toFixed(1)} p${PERF.p.toFixed(1)} f${PERF.f.toFixed(1)} gi${(PERF.gi||0).toFixed(1)} lp${(PERF.lp||0).toFixed(1)} pi${(PERF.pi||0).toFixed(1)}`, 4, 16);
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
