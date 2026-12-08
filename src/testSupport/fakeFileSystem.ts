/** In-memory stand-in for the File System Access API handles the recorder uses. */

export type FakeWriteStage = "open" | "write" | "close";

/** A one-shot injected failure: the first matching operation throws `error`. */
export interface FakeFault {
  readonly file: string;
  readonly stage: FakeWriteStage;
  readonly error: Error;
}

/**
 * Like the real stream: data goes to a temporary buffer and only reaches the
 * file on close. A failed write or close leaves the stream errored (every later
 * call rejects with that error) and the file unchanged; abort() discards it.
 */
class FakeWritable {
  private chunks: (Blob | string)[] = [];
  closed = false;
  aborted = false;
  private error: Error | null = null;
  constructor(private readonly file: FakeFileHandle) {}
  async write(data: Blob | string): Promise<void> {
    this.check("write");
    this.chunks.push(data);
  }
  async close(): Promise<void> {
    this.check("close");
    this.closed = true;
    this.file.contents = new Blob(this.chunks);
  }
  async abort(): Promise<void> {
    this.aborted = true;
    this.closed = true;
    this.file.aborts++;
  }
  private check(stage: FakeWriteStage): void {
    if (this.error) throw this.error;
    if (this.closed) throw new TypeError("stream is closed");
    try {
      this.file.trip(stage);
    } catch (error) {
      this.error = error as Error;
      throw error;
    }
  }
}

export class FakeFileHandle {
  readonly kind = "file";
  contents: Blob = new Blob([]);
  /** How many writables on this file were aborted. */
  aborts = 0;
  constructor(readonly name: string, private readonly faults: FakeFault[] = []) {}
  async createWritable(): Promise<FakeWritable> {
    this.trip("open");
    return new FakeWritable(this);
  }
  /** Throws (once) if a fault is planned for this file and stage. Like the real API, a failed close leaves the file as it was. */
  trip(stage: FakeWriteStage): void {
    const at = this.faults.findIndex((fault) => fault.file === this.name && fault.stage === stage);
    if (at >= 0) throw this.faults.splice(at, 1)[0]!.error;
  }
  async getFile(): Promise<File> {
    return new File([this.contents], this.name);
  }
}

export class FakeDirectoryHandle {
  readonly kind = "directory";
  readonly entries = new Map<string, FakeDirectoryHandle | FakeFileHandle>();
  /** Shared with every handle below this one. */
  readonly faults: FakeFault[];
  constructor(readonly name: string, faults: FakeFault[] = []) {
    this.faults = faults;
  }

  /** Makes the next matching operation on a file with this name (anywhere below) throw. */
  injectFault(file: string, stage: FakeWriteStage, error: Error = new DOMException("The state had changed since it was read from disk.", "InvalidStateError")): void {
    this.faults.push({ file, stage, error });
  }

  async getDirectoryHandle(name: string, options: { create?: boolean } = {}): Promise<FakeDirectoryHandle> {
    const existing = this.entries.get(name);
    if (existing instanceof FakeDirectoryHandle) return existing;
    if (existing || !options.create) throw new DOMException(`${name} not found`, "NotFoundError");
    const dir = new FakeDirectoryHandle(name, this.faults);
    this.entries.set(name, dir);
    return dir;
  }

  async getFileHandle(name: string, options: { create?: boolean } = {}): Promise<FakeFileHandle> {
    const existing = this.entries.get(name);
    if (existing instanceof FakeFileHandle) return existing;
    if (existing || !options.create) throw new DOMException(`${name} not found`, "NotFoundError");
    const file = new FakeFileHandle(name, this.faults);
    this.entries.set(name, file);
    return file;
  }

  async removeEntry(name: string): Promise<void> {
    if (!this.entries.delete(name)) throw new DOMException(`${name} not found`, "NotFoundError");
  }

  /** Test helper: read a file by relative path. */
  async readText(path: string): Promise<string> {
    const parts = path.split("/");
    let dir: FakeDirectoryHandle = this;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    return (await (await dir.getFileHandle(parts.at(-1)!)).getFile()).text();
  }

  asHandle(): FileSystemDirectoryHandle {
    return this as unknown as FileSystemDirectoryHandle;
  }
}
