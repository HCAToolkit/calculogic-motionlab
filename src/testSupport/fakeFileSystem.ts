/** In-memory stand-in for the File System Access API handles the recorder uses. */

class FakeWritable {
  private chunks: (Blob | string)[] = [];
  closed = false;
  constructor(private readonly file: FakeFileHandle) {}
  async write(data: Blob | string): Promise<void> {
    if (this.closed) throw new Error("write after close");
    this.chunks.push(data);
  }
  async close(): Promise<void> {
    if (this.closed) throw new Error("already closed");
    this.closed = true;
    this.file.contents = new Blob(this.chunks);
  }
}

export class FakeFileHandle {
  readonly kind = "file";
  contents: Blob = new Blob([]);
  constructor(readonly name: string) {}
  async createWritable(): Promise<FakeWritable> {
    return new FakeWritable(this);
  }
  async getFile(): Promise<File> {
    return new File([this.contents], this.name);
  }
}

export class FakeDirectoryHandle {
  readonly kind = "directory";
  readonly entries = new Map<string, FakeDirectoryHandle | FakeFileHandle>();
  constructor(readonly name: string) {}

  async getDirectoryHandle(name: string, options: { create?: boolean } = {}): Promise<FakeDirectoryHandle> {
    const existing = this.entries.get(name);
    if (existing instanceof FakeDirectoryHandle) return existing;
    if (existing || !options.create) throw new DOMException(`${name} not found`, "NotFoundError");
    const dir = new FakeDirectoryHandle(name);
    this.entries.set(name, dir);
    return dir;
  }

  async getFileHandle(name: string, options: { create?: boolean } = {}): Promise<FakeFileHandle> {
    const existing = this.entries.get(name);
    if (existing instanceof FakeFileHandle) return existing;
    if (existing || !options.create) throw new DOMException(`${name} not found`, "NotFoundError");
    const file = new FakeFileHandle(name);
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
