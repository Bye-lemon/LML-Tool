/** ↑ ↑ ↓ ↓ ← → ← → B A — the classic Contra code. */
export const KONAMI_CODE = [
  "ArrowUp",
  "ArrowUp",
  "ArrowDown",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowLeft",
  "ArrowRight",
  "KeyB",
  "KeyA",
] as const;

/** Modifier-only keys must not break a half-finished sequence. */
const MODIFIER_CODES = new Set([
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
  "CapsLock",
  "NumLock",
  "ScrollLock",
  "ContextMenu",
]);

export function isModifierCode(code: string): boolean {
  return MODIFIER_CODES.has(code);
}

export class KonamiSequence {
  private index = 0;
  private lastAt = 0;

  constructor(
    private readonly onMatch: () => void,
    private readonly timeoutMs = 2500,
  ) {}

  get progress(): number {
    return this.index;
  }

  reset(): void {
    this.index = 0;
  }

  /** Feeds one physical key code; returns true when the full code just matched. */
  push(code: string, now: number = Date.now()): boolean {
    if (isModifierCode(code)) return false;
    if (this.index > 0 && now - this.lastAt > this.timeoutMs) this.index = 0;
    this.lastAt = now;
    if (code === KONAMI_CODE[this.index]) {
      this.index += 1;
      if (this.index === KONAMI_CODE.length) {
        this.index = 0;
        this.onMatch();
        return true;
      }
      return false;
    }
    this.index = code === KONAMI_CODE[0] ? 1 : 0;
    return false;
  }
}
