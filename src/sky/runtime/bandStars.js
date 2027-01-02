// The faint stars that follow the baked galaxy. Once it is baked, its light is read back
// (asynchronously), then the stars are scattered along it a few milliseconds per frame so
// the intro never stutters.

import { RENDER_TUNING } from "../config.js";
import { generateBandStars } from "../stars.js";

const SLICE_MILLISECONDS = 5;

/**
 * @param {object} quality  A tier of QUALITY_TIERS.
 * @returns {{ field: { data: Float32Array, count: number, limit: number },
 *   advance: (renderer: object) => void, restore: (renderer: object) => void }}
 */
export const createBandStars = (quality) => {
  let read = null;
  let task = null;
  let dust = null;

  const bandStars = {
    // Handed to each new renderer; empty until the stars have been generated.
    field: { data: new Float32Array(0), count: 0, limit: 0 },
    advance: (renderer) => {
      if (dust || !renderer.bakeDone) return;

      if (!read) {
        read = renderer.readMilkyWayLuminanceAsync(128);
        return;
      }

      if (!task) {
        const map = read.poll();
        if (map) {
          task = generateBandStars({
            ...map,
            fieldCount: quality.fieldStars,
            dustCount: quality.dustStars,
            fieldSaturation: RENDER_TUNING.fieldStarSaturation,
            fieldBandShare: RENDER_TUNING.fieldBandShare,
          });
        }
        return;
      }

      const deadline = performance.now() + SLICE_MILLISECONDS;
      let step;
      do {
        step = task.next();
      } while (!step.done && performance.now() < deadline);

      if (step.done) {
        bandStars.field = step.value.field;
        dust = step.value.dust;
        renderer.setFieldStars(step.value.field);
        renderer.setDustStars(step.value.dust);
      }
    },
    // A new graphics context: the new renderer has the field stars from its making.
    restore: (renderer) => {
      if (dust) {
        renderer.setDustStars(dust);
      } else if (!task) {
        read = null; // the pending read-back belonged to the old context
      }
    },
  };

  return bandStars;
};
