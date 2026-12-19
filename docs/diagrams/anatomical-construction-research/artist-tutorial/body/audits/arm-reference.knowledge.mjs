/* What the arm reference audit (reset phase 1, #70) measured in the owner's drawing, and the one overlay transform it uses.
 * Source: reference-drawings/arm-stages.png (1366 × 768 pixels), first stage (joints and bone line only). Each joint is a
 * least-squares circle fitted to the drawing's teal stroke pixels inside a box around that joint, refitted 8 times to the pixels
 * within max(3 px, 12% of the radius) of the fitted circle, so the bone line inside the circle does not pull the fit. The bone
 * line runs between these centres in the drawing. Freehand: centres to about a pixel, radii to a few pixels. */
export const armReferenceDrawing = Object.freeze({
  file: '../../reference-drawings/arm-stages.png',
  size: Object.freeze({ width: 1366, height: 768 }),
  /** The first stage's region in drawing pixels, which the overlay shows: a polygon, since the second stage's elbow overlaps the first
   * stage's columns. */
  stage: Object.freeze([[0, 70], [235, 70], [235, 425], [205, 425], [205, 555], [300, 575], [300, 650], [0, 650]].map(([x, y]) => Object.freeze({ x, y }))),
  /** Joint centres and radii in drawing pixels (y down, as in the lesson). */
  joints: Object.freeze({
    shoulder: Object.freeze({ x: 156.5, y: 147.7, r: 58.1 }),
    elbow: Object.freeze({ x: 47.6, y: 474.3, r: 35.0 }),
    wrist: Object.freeze({ x: 255.4, y: 602.7, r: 19.9 }),
  }),
});

/* The overlay transform: one translation, one rotation and one uniform scale for the whole drawing; no segment, joint or form is
 * placed separately. Rotation 0: the drawing and the lesson are both upright front views, so the segment directions are compared as
 * drawn. Translation: the drawing's shoulder centre on the lesson's. Scale: the drawing's shoulder-to-elbow distance onto the
 * lesson's upper-arm length, the drawing having no other length to scale by. The elbow and wrist are then free to differ. */
export const armReferenceTransform = Object.freeze({ rotation: 0, anchor: 'shoulder', scaleBy: 'upper arm length' });
