import { useEffect, useLayoutEffect, useRef } from "react";
import type { ViewerPrivacyMode } from "../diagnostics/privacy-screen.logic";
import type { OverlayVisibility } from "../diagnostics/viewer-overlays.logic";
import { usePerceptionApp } from "./appContext";
import { paintViewer, ViewerDisplay } from "./viewer-display.logic";

interface Props {
  /** Which diagnostic overlays are drawn; independent of `privacyMode`. */
  readonly overlays: OverlayVisibility;
  readonly selectedKey: string | null;
  /** How camera pixels are shown (docs/ARCHITECTURE.md, "Viewer privacy screen"). */
  readonly privacyMode: ViewerPrivacyMode;
}

/**
 * Shows each frame together with the observations made on that exact frame.
 * During delivery (the only time the frame image is valid) it copies the
 * pixels into its own preview canvas; its animation loop then draws that copy
 * and the matching snapshot, outside React rendering. ViewerDisplay owns what
 * is retained and when it is discarded; paintViewer replaces the whole visible
 * canvas on every paint. Besides the animation loop, the viewer paints at once
 * at each run boundary and each privacy mode change, so removing camera pixels
 * never waits for a later frame or callback.
 */
export function LandmarkViewer({ overlays, selectedKey, privacyMode }: Props) {
  const app = usePerceptionApp();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const options = useRef({ overlays, selectedKey, privacyMode });
  options.current = { overlays, selectedKey, privacyMode };
  const paintNow = useRef<() => void>(() => {});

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

    const paint = () => {
      const ctx = canvasRef.current?.getContext("2d");
      if (!ctx) return;
      const { overlays, selectedKey, privacyMode } = options.current;
      paintViewer(ctx, display, preview, privacyMode, { overlays, selectedKey });
    };
    paintNow.current = paint;

    const unsubscribe = app.pipeline.subscribe("preview", (delivery) => display.delivered(delivery));
    const unobserveRuns = app.pipeline.observeRuns({
      runStarted: () => {
        display.runStarted();
        paint();
      },
      runEnded: () => {
        display.runEnded();
        paint();
      },
    });

    let frameId = 0;
    const draw = () => {
      paint();
      frameId = requestAnimationFrame(draw);
    };
    paint();
    frameId = requestAnimationFrame(draw);
    return () => {
      paintNow.current = () => {};
      unsubscribe();
      unobserveRuns();
      cancelAnimationFrame(frameId);
    };
  }, [app]);

  // A mode change repaints before the browser shows the next frame.
  useLayoutEffect(() => paintNow.current(), [privacyMode]);

  return <canvas ref={canvasRef} className="viewer" width={1280} height={720} />;
}
