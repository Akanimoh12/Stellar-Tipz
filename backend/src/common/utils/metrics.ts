/**
 * Minimal Prometheus gauge registry (text exposition format 0.0.4).
 * Exposed at GET /metrics in app.ts.
 */
export class Gauge {
  private value = 0;
  constructor(
    public readonly name: string,
    public readonly help: string,
  ) {}
  set(v: number): void {
    this.value = v;
  }
  get(): number {
    return this.value;
  }
  render(): string {
    return `# HELP ${this.name} ${this.help}\n# TYPE ${this.name} gauge\n${this.name} ${this.value}\n`;
  }
}

const registry = new Map<string, Gauge>();

export function gauge(name: string, help: string): Gauge {
  let g = registry.get(name);
  if (!g) {
    g = new Gauge(name, help);
    registry.set(name, g);
  }
  return g;
}

export function renderMetrics(): string {
  return [...registry.values()].map((g) => g.render()).join('');
}
