/** Thin helpers over the File System Access API, used by the recorder and replay. */

export function isClipStorageSupported(): boolean {
  return typeof window.showDirectoryPicker === "function";
}

export async function pickDirectory(mode: "read" | "readwrite"): Promise<FileSystemDirectoryHandle> {
  if (!window.showDirectoryPicker) {
    throw new Error("This browser cannot read or write local folders (File System Access API). Use Chrome or Edge.");
  }
  return window.showDirectoryPicker({ id: "perception-clips", mode });
}

/** Resolves a relative path like "frames/000001.jpg" inside a directory. */
export async function getFileHandle(
  root: FileSystemDirectoryHandle,
  relativePath: string,
  create = false,
): Promise<FileSystemFileHandle> {
  const parts = relativePath.split("/");
  const fileName = parts.pop();
  if (!fileName) throw new Error(`Invalid clip path: ${relativePath}`);
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
  return dir.getFileHandle(fileName, { create });
}

export async function writeFile(root: FileSystemDirectoryHandle, relativePath: string, data: Blob | string): Promise<void> {
  const handle = await getFileHandle(root, relativePath, true);
  const writable = await handle.createWritable();
  await writable.write(data);
  await writable.close();
}

export async function readFile(root: FileSystemDirectoryHandle, relativePath: string): Promise<File> {
  return (await getFileHandle(root, relativePath)).getFile();
}
