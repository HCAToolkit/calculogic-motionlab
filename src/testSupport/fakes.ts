import type { CapturedFrame, FrameConsumer, FrameSource, FrameSourceKind, ReplayConditions } from "../capture/capturedFrame";
import type { SessionTimer } from "../diagnostics/perception-benchmark.logic";
import type { BridgePoseMessage } from "../integrations/vmc/bridgeProtocol";
import type { SendResult, VmcBridgeStatus } from "../integrations/vmc/vmcBridgeClient";
import type { LandmarkObservation, PerceptionFrame, ProviderRef } from "../perception/observations/landmarkObservations";
import type { PerceptionCapability, PerceptionProvider } from "../perception/perceptionProvider";

export function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A session clock and timers driven by hand: `advance` moves the clock and runs the callbacks that fall due. */
export class ManualSessionTimer implements SessionTimer {
  private clock = 0;
  private due: { at: number; callback: () => void; handle: number }[] = [];
  private nextHandle = 1;

  now = (): number => this.clock;

  setTimeout(callback: () => void, ms: number): unknown {
    this.due.push({ at: this.clock + ms, callback, handle: this.nextHandle });
    return this.nextHandle++;
  }

  clearTimeout(handle: unknown): void {
    this.due = this.due.filter((d) => d.handle !== handle);
  }

  get pending(): number {
    return this.due.length;
  }

  advance(to: number): void {
    this.clock = to;
    const ready = this.due.filter((d) => d.at <= to);
    this.due = this.due.filter((d) => d.at > to);
    ready.forEach((d) => d.callback());
  }
}

/** Lets queued promise callbacks run. */
export const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

export function makeFrame(index: number, overrides: Partial<CapturedFrame> = {}): CapturedFrame {
  return {
    index,
    timestampMs: index * 33,
    timing: { basis: "source-capture", sourceCaptureMs: 1000 + index * 33, arrivalMs: 1005 + index * 33 },
    image: {} as ImageBitmap,
    width: 640,
    height: 480,
    missedSincePrevious: 0,
    ...overrides,
  };
}

export class FakeProvider implements PerceptionProvider {
  readonly capabilities: readonly PerceptionCapability[] = ["body-landmarks"];
  ref: ProviderRef = { id: "fake", model: "fake model" };
  openGate: Promise<void> = Promise.resolve();
  /** Observations to report for each frame (none by default). */
  observationsFor: (frame: CapturedFrame) => LandmarkObservation[] = () => [];
  processError: unknown = null;
  opened = 0;
  closed = 0;

  async open(): Promise<void> {
    this.opened++;
    await this.openGate;
  }
  async resetSession(): Promise<void> {}
  process(frame: CapturedFrame): PerceptionFrame {
    if (this.processError) throw this.processError;
    return {
      frameIndex: frame.index,
      timestampMs: frame.timestampMs,
      provider: this.ref,
      inferenceMs: 1,
      observations: this.observationsFor(frame),
      source: { format: "fake", output: { frame: frame.index } },
    };
  }
  close(): void {
    this.closed++;
  }
}

/** A frame source the test drives by hand. */
export class ManualSource implements FrameSource {
  readonly kind: FrameSourceKind = "camera";
  stopped = false;
  private consumer: FrameConsumer | null = null;
  private ended = deferred();

  run(consumer: FrameConsumer): Promise<void> {
    this.consumer = consumer;
    if (this.stopped) this.ended.resolve();
    return this.ended.promise;
  }
  async push(frame: CapturedFrame): Promise<void> {
    if (!this.consumer) throw new Error("source not running");
    await this.consumer(frame);
  }
  fail(error: unknown): void {
    this.ended.reject(error);
  }
  stop(): void {
    this.stopped = true;
    this.ended.resolve();
  }
}

/** A replay the test drives frame by frame; it reports a clip of `frameCount` frames. */
export class ManualReplaySource extends ManualSource {
  override readonly kind: FrameSourceKind = "replay";

  constructor(readonly frameCount: number) {
    super();
  }

  conditions(): ReplayConditions {
    return { kind: "replay", clipName: "clip", frameCount: this.frameCount, pacing: "as-fast-as-possible" };
  }
}

/** Records what the app sends; the test drives connection status. */
export class FakeVmcBridge {
  readonly sent: BridgePoseMessage[] = [];
  connects = 0;
  disconnects = 0;

  constructor(
    readonly url: string,
    readonly report: (status: VmcBridgeStatus) => void,
  ) {}

  connect(): void {
    this.connects++;
    this.report({ status: "connecting" });
  }
  disconnect(): void {
    this.disconnects++;
  }
  send(message: BridgePoseMessage): SendResult {
    this.sent.push(message);
    return "sent";
  }
  get stats() {
    return { sent: this.sent.length, dropped: 0 };
  }
}
