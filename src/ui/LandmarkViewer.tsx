import { useEffect, useRef } from "react";
import { drawSnapshot } from "../diagnostics/drawObservations";
import type { ViewerPrivacyMode } from "../diagnostics/privacy-screen.logic";
import { usePerceptionApp } from "./appContext";
import { ViewerDisplay } from "./viewer-display.logic";

interface Props {
  readonly showFace: boolean;
  readonly selectedKey: string | null;
  /** How camera pixels are shown (docs/ARCHITECTURE.md, "Viewer privacy screen"). */
  readonly privacyMode: ViewerPrivacyMode;
}

/**
 * Shows each frame together with the observations made on that exact frame.
 * During delivery (the only time the frame image is valid) it copies the
 * pixels into its own preview canvas; its animation loop then draws that copy
 * and the matching snapshot, outside React rendering. ViewerDisplay owns what
 * is retained and when it is discarded.
 */
export function LandmarkViewer({ showFace, selectedKey, privacyMode }: Props) {
  const app = usePerceptionApp();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const options = useRef({ showFace, selectedKey, privacyMode });
  options.current = { showFace, selectedKey, privacyMode };

  useEffect(() => {
    const preview = document.createElement("canvas");
    const previewCtx = preview.getContext("2d");
    const display = new ViewerDisplay({
      copy: (frame) => {
        if (!previewCtx) return;
        if (preview.width !== frame.width || preview.height !== frame.height) {
          preview.width = frame.width;
          preview.height = frame.height;
        }
        previewCtx.drawImage(frame.image, 0, 0, frame.width, frame.height);
      },
      // Resizing a canvas discards its pixels.
      clear: () => {
        preview.width = 0;
        preview.height = 0;
      },
    });

    const unsubscribe = app.pipeline.subscribe((delivery) => display.delivered(delivery));
    const unobserveRuns = app.pipeline.observeRuns(display);

    let frameId = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      const { showFace, selectedKey, privacyMode } = options.current;
      const next = display.next(privacyMode);
      if (canvas && ctx && next) {
        const { snapshot } = next;
        if (canvas.width !== snapshot.frame.width || canvas.height !== snapshot.frame.height) {
          canvas.width = snapshot.frame.width;
          canvas.height = snapshot.frame.height;
        }
        drawSnapshot(ctx, next.image ? preview : null, snapshot, { showFace, selectedKey, privacy: next.cover });
      }
      frameId = requestAnimationFrame(draw);
    };
    frameId = requestAnimationFrame(draw);
    return () => {
      unsubscribe();
      unobserveRuns();
      cancelAnimationFrame(frameId);
    };
  }, [app]);

  return <canvas ref={canvasRef} className="viewer" width={1280} height={720} />;
}
