import { FilesetResolver } from "@mediapipe/tasks-vision";

type WasmFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

let fileset: Promise<WasmFileset> | null = null;

/**
 * The MediaPipe vision WebAssembly runtime, shared by every MediaPipe provider.
 * Served locally from public/mediapipe-wasm (copied by `npm run sync-wasm`).
 */
export function loadVisionRuntime(): Promise<WasmFileset> {
  fileset ??= FilesetResolver.forVisionTasks(`${import.meta.env.BASE_URL}mediapipe-wasm`);
  return fileset;
}

export type InferenceDelegate = "GPU" | "CPU";
