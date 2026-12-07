/** Minimal external store: low-frequency application state, readable by React and (later) MCP. */
export class StateStore<TState extends object> {
  private listeners = new Set<() => void>();

  constructor(private state: TState) {}

  getState = (): TState => this.state;

  update(patch: Partial<TState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}
