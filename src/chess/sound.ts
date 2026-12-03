// Procedural Web Audio API sound effects tailored for silver-and-glass chess feedback

let audioCtx: AudioContext | null = null;
let muted = false;

function getCtx(): AudioContext | null {
  if (muted || typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AudioContextCtor =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) return null;
    audioCtx = new AudioContextCtor();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function setSoundMuted(nextMuted: boolean): void {
  muted = nextMuted;
}

export function isSoundMuted(): boolean {
  return muted;
}

function playTone(freq: number, duration: number, type: OscillatorType, gainVal: number, startOffset = 0): void {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function playMoveSound(kind: 'move' | 'capture' | 'check' | 'win' | 'solve' | 'error'): void {
  try {
    switch (kind) {
      case 'move':
        playTone(320, 0.07, 'triangle', 0.08);
        playTone(540, 0.05, 'sine', 0.04, 0.01);
        break;
      case 'capture':
        playTone(190, 0.09, 'sawtooth', 0.07);
        playTone(420, 0.07, 'triangle', 0.06, 0.015);
        break;
      case 'check':
        playTone(660, 0.12, 'sine', 0.09);
        playTone(880, 0.14, 'sine', 0.07, 0.07);
        break;
      case 'win':
      case 'solve':
        playTone(523.25, 0.14, 'sine', 0.08, 0);
        playTone(659.25, 0.16, 'sine', 0.08, 0.08);
        playTone(783.99, 0.24, 'sine', 0.09, 0.16);
        break;
      case 'error':
        playTone(210, 0.12, 'triangle', 0.08);
        playTone(165, 0.14, 'triangle', 0.07, 0.08);
        break;
    }
  } catch {
    // Audio playback is best-effort
  }
}
