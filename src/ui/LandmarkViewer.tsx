import { useEffect, useRef } from "react";
import type { PipelineSnapshot } from "../application/perceptionPipeline";
import { frameInfoOf } from "../capture/capturedFrame";
import { drawSnapshot } from "../diagnostics/drawObservations";
import { PrivacyScreen, type PrivacyCover } from "../diagnostics/privacy-screen.logic";
import { usePerceptionApp } from "./appContext";

interface Props {
  readonly showFace: boolean;
  readonly selectedKey: string | null;
  /** Covers the face for streaming (docs/ARCHITECTURE.md, "Viewer privacy screen"). */
  readonly privacyScreen: boolean;
}

/**
 * Shows each frame together with the observations made on that exact frame.
 * During delivery (the only time the frame image is valid) it copies the
 * pixels into its own preview canvas; its animation loop then draws that copy
 * and the matching snapshot, outside React rendering.
 */
export function LandmarkViewer({ showFace, selectedKey, privacyScreen }: Props) {
  const app = usePerceptionApp();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const options = useRef({ showFace, selectedKey, privacyScreen });
  options.current = { showFace, selectedKey, privacyScreen };

  useEffect(() => {
    const preview = document.createElement("canvas");
    const previewCtx = preview.getContext("2d");
    let shown: PipelineSnapshot | null = null;
    // Computed once per displayed snapshot, whether or not the screen is on, so turning it on takes effect at once.
    const screen = new PrivacyScreen();
    let shownCover: PrivacyCover = { kind: "full" };
    let pending: PipelineSnapshot | null = null;

    const unsubscribe = app.pipeline.subscribe(({ frame, perception, measurements }) => {
      if (!previewCtx) return;
      if (preview.width !== frame.width || preview.height !== frame.height) {
        preview.width = frame.width;
        preview.height = frame.height;
      }
      previewCtx.drawImage(frame.image, 0, 0, frame.width, frame.height);
      pending = { frame: frameInfoOf(frame), perception, measurements };
    });

    let frameId = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (pending) {
        shown = pending;
        pending = null;
        const { frame, perception } = shown;
        shownCover = screen.coverFor(perception.observations, frame.timestampMs, frame.width / frame.height);
      }
      if (canvas && ctx && shown) {
        if (canvas.width !== shown.frame.width || canvas.height !== shown.frame.height) {
          canvas.width = shown.frame.width;
          canvas.height = shown.frame.height;
        }
        const { showFace, selectedKey, privacyScreen } = options.current;
        drawSnapshot(ctx, preview, shown, { showFace, selectedKey, privacy: privacyScreen ? shownCover : null });
      }
      frameId = requestAnimationFrame(draw);
    };
    frameId = requestAnimationFrame(draw);
    return () => {
      unsubscribe();
      cancelAnimationFrame(frameId);
    };
  }, [app]);

  return <canvas ref={canvasRef} className="viewer" width={1280} height={720} />;
}
