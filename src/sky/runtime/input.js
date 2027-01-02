// Pointer, pinch and wheel on the canvas, turned into camera moves.

import { dragCamera, releaseCamera, zoomCamera } from "../camera.js";

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} options
 * @param {object} options.camera
 * @param {import("./framing.js").Size} options.size
 * @param {AbortSignal} options.signal  Removes the listeners.
 * @param {() => void} options.onGrab  A hand is on the view.
 * @param {() => void} options.onMove  The viewer has taken the view into their own hands.
 * @param {(point: { x: number, y: number }) => void} options.onWish  Double click, in CSS pixels.
 */
export const attachInput = (canvas, { camera, size, signal, onGrab, onMove, onWish }) => {
  const pointers = new Map();
  let lastMoveTime = 0;
  let pinchDistance = 0;

  const degreesPerPixel = () => camera.fov / Math.sqrt(size.cssWidth * size.cssHeight);
  const pinchSpan = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  const handlePointerDown = (event) => {
    if (event.button !== undefined && event.button !== 0 && event.pointerType === "mouse") return;
    onGrab();
    canvas.setPointerCapture?.(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    lastMoveTime = performance.now();
    camera.velocityAzimuth = 0;
    camera.velocityAltitude = 0;
    canvas.style.cursor = "grabbing";

    if (pointers.size === 2) pinchDistance = pinchSpan();
  };

  const handlePointerMove = (event) => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const now = performance.now();
    const dt = (now - lastMoveTime) / 1000;
    lastMoveTime = now;
    const current = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, current);

    if (pointers.size === 1) {
      onMove();
      dragCamera(camera, current.x - previous.x, current.y - previous.y, degreesPerPixel(), dt);
    } else if (pointers.size === 2) {
      const distance = pinchSpan();
      if (pinchDistance > 0 && distance > 0) {
        onMove();
        zoomCamera(camera, pinchDistance / distance);
      }
      pinchDistance = distance;
    }
  };

  const handlePointerUp = (event) => {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size === 0) {
      releaseCamera(camera, (performance.now() - lastMoveTime) / 1000);
      canvas.style.cursor = "grab";
    }
    pinchDistance = 0;
  };

  const handleDoubleClick = (event) => {
    const bounds = canvas.getBoundingClientRect();
    onWish({ x: event.clientX - bounds.left, y: event.clientY - bounds.top });
  };

  const handleWheel = (event) => {
    event.preventDefault();
    const pixels = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    onGrab();
    onMove();
    zoomCamera(camera, Math.exp(pixels * 0.0012));
  };

  canvas.style.cursor = "grab";
  canvas.style.touchAction = "none";
  canvas.addEventListener("pointerdown", handlePointerDown, { signal });
  canvas.addEventListener("pointermove", handlePointerMove, { signal });
  canvas.addEventListener("pointerup", handlePointerUp, { signal });
  canvas.addEventListener("pointercancel", handlePointerUp, { signal });
  canvas.addEventListener("wheel", handleWheel, { passive: false, signal });
  canvas.addEventListener("dblclick", handleDoubleClick, { signal });
};
