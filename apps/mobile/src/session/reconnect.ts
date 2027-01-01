// Reconexão automática com backoff exponencial + jitter, teto e limite de
// tentativas. Lógica pura/testável; o hook agenda os timers.
export class ReconnectPolicy {
  private attempts = 0;

  constructor(
    private readonly baseMs = 1000,
    private readonly maxMs = 30_000,
    private readonly maxAttempts = 8,
  ) {}

  get attemptCount(): number {
    return this.attempts;
  }

  /** Próximo atraso em ms, ou null se esgotou as tentativas. */
  nextDelayMs(random: () => number = Math.random): number | null {
    if (this.attempts >= this.maxAttempts) return null;
    const exponential = Math.min(this.maxMs, this.baseMs * 2 ** this.attempts);
    this.attempts += 1;
    return Math.round(exponential * (0.75 + random() * 0.5));
  }

  reset() {
    this.attempts = 0;
  }
}
