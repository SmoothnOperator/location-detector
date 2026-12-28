"use client";

/**
 * Zero-dependency Web Audio API procedural space soundscape for Ambient Mode.
 * Synthesizes a gentle filtered low harmonic pad + occasional distant shimmer tone.
 * Strictly user-initiated (never auto-plays) and cleanly disposes nodes on stop().
 */

class AmbientAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private oscs: OscillatorNode[] = [];
  private shimmerTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private volume = 0.35;

  start(volume = 0.35): void {
    if (typeof window === "undefined") return;
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.running) {
      this.setVolume(this.volume);
      return;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, ctx.currentTime);

      // Gentle low-pass filter so the drone feels warm and distant
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(240, ctx.currentTime);
      filter.Q.setValueAtTime(0.8, ctx.currentTime);

      filter.connect(master);
      master.connect(ctx.destination);

      // Warm deep-space fifth chord (D1, A1, D2, slight detune)
      const freqs = [55.0, 82.41, 110.0, 110.35];
      const gains = [0.22, 0.14, 0.10, 0.08];
      const types: OscillatorType[] = ["sine", "sine", "triangle", "sine"];

      const createdOscs: OscillatorNode[] = [];
      for (let i = 0; i < freqs.length; i++) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = types[i];
        osc.frequency.setValueAtTime(freqs[i], ctx.currentTime);
        g.gain.setValueAtTime(gains[i], ctx.currentTime);
        osc.connect(g);
        g.connect(filter);
        osc.start();
        createdOscs.push(osc);
      }

      // Very slow breathing LFO modulating filter cutoff
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.type = "sine";
      lfo.frequency.setValueAtTime(0.045, ctx.currentTime);
      lfoGain.gain.setValueAtTime(65, ctx.currentTime);
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      lfo.start();
      createdOscs.push(lfo);

      // Smooth fade-in
      const target = Math.max(0.0001, this.volume * 0.28);
      master.gain.exponentialRampToValueAtTime(target, ctx.currentTime + 1.4);

      this.ctx = ctx;
      this.masterGain = master;
      this.oscs = createdOscs;
      this.running = true;

      // Occasional soft orbital ping chime every ~14s
      const chimeNotes = [329.63, 440.0, 493.88, 587.33, 659.25];
      this.shimmerTimer = setInterval(() => {
        if (!this.running || !this.ctx || !this.masterGain || document.hidden) return;
        try {
          const t = this.ctx.currentTime;
          const ping = this.ctx.createOscillator();
          const pg = this.ctx.createGain();
          ping.type = "sine";
          ping.frequency.setValueAtTime(
            chimeNotes[Math.floor(Math.random() * chimeNotes.length)],
            t
          );
          pg.gain.setValueAtTime(0.0001, t);
          pg.gain.exponentialRampToValueAtTime(0.04, t + 0.6);
          pg.gain.exponentialRampToValueAtTime(0.0001, t + 4.2);
          ping.connect(pg);
          pg.connect(this.masterGain);
          ping.start(t);
          ping.stop(t + 4.4);
        } catch {
          // Ignore transient audio scheduling error
        }
      }, 14000);
    } catch {
      this.stop();
    }
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (!this.ctx || !this.masterGain) return;
    try {
      const target = Math.max(0.0001, this.volume * 0.28);
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.25);
    } catch {
      // Ignore
    }
  }

  stop(): void {
    this.running = false;
    if (this.shimmerTimer) {
      clearInterval(this.shimmerTimer);
      this.shimmerTimer = null;
    }
    const ctx = this.ctx;
    const master = this.masterGain;
    const oscs = this.oscs;
    this.ctx = null;
    this.masterGain = null;
    this.oscs = [];

    if (!ctx) return;
    try {
      if (master) {
        master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.15);
      }
      setTimeout(() => {
        for (const osc of oscs) {
          try {
            osc.stop();
            osc.disconnect();
          } catch {
            // Already stopped
          }
        }
        ctx.close().catch(() => {});
      }, 420);
    } catch {
      try {
        ctx.close().catch(() => {});
      } catch {
        // Ignore
      }
    }
  }
}

export const ambientAudio = new AmbientAudioEngine();
