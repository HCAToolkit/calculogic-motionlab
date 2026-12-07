import { useEffect, useRef } from "react";
import { drawResult } from "../diagnostics/drawObservations";
import { usePerceptionApp } from "./appContext";

interface Props {
  readonly showFace: boolean;
  readonly selectedKey: string | null;
}

/** Draws the latest pipeline result on its own animation loop, outside React rendering. */
export function LandmarkViewer({ showFace, selectedKey }: Props) {
  const app = usePerceptionApp();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const options = useRef({ showFace, selectedKey });
  options.current = { showFace, selectedKey };

  useEffect(() => {
    let frameId = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      const result = app.pipeline.latest;
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx && result) {
        if (canvas.width !== result.frame.width || canvas.height !== result.frame.height) {
          canvas.width = result.frame.width;
          canvas.height = result.frame.height;
        }
        drawResult(ctx, result, options.current);
      }
      frameId = requestAnimationFrame(draw);
    };
    frameId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frameId);
  }, [app]);

  return <canvas ref={canvasRef} className="viewer" width={1280} height={720} />;
}
