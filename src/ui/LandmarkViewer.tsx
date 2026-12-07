import { useEffect, useRef } from "react";
import type { PipelineSnapshot } from "../application/perceptionPipeline";
import { frameInfoOf } from "../capture/capturedFrame";
import { drawSnapshot } from "../diagnostics/drawObservations";
import { usePerceptionApp } from "./appContext";

interface Props {
  readonly showFace: boolean;
  readonly selectedKey: string | null;
}

/**
 * Shows each frame together with the observations made on that exact frame.
 * During delivery (the only time the frame image is valid) it copies the
 * pixels into its own preview canvas; its animation loop then draws that copy
 * and the matching snapshot, outside React rendering.
 */
export function LandmarkViewer({ showFace, selectedKey }: Props) {
  const app = usePerceptionApp();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const options = useRef({ showFace, selectedKey });
  options.current = { showFace, selectedKey };

  useEffect(() => {
    const preview = document.createElement("canvas");
    const previewCtx = preview.getContext("2d");
    let shown: PipelineSnapshot | null = null;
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
      }
      if (canvas && ctx && shown) {
        if (canvas.width !== shown.frame.width || canvas.height !== shown.frame.height) {
          canvas.width = shown.frame.width;
          canvas.height = shown.frame.height;
        }
        drawSnapshot(ctx, preview, shown, options.current);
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
