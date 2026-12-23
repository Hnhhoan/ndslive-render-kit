// Scene menu switch "Intersection lane lines and arrows" (render only; the Tile Manager scene files are not touched),
// off by default. Off: the lane lines inside junctions (the dashed virtual boundaries of the drawn content, the generic boundary
// ribbons of the intersection lanes) and their direction arrows are hidden; the arrows of bicycle lanes stay.
import { isBicycleLane } from './bicycle-lane-icons.mjs';

export const INTERSECTION_GUIDES_KEY = 'intersectionGuides';
export const RENDER_DISPLAY_TOGGLES = Object.freeze([
  [INTERSECTION_GUIDES_KEY, 'Intersection lane lines and arrows (bicycle arrows stay)'],
]);
// off by default (2026-12-16): junctions show only the bicycle arrows until the switch is turned on
export const DEFAULT_RENDER_VISIBILITY = Object.freeze({ [INTERSECTION_GUIDES_KEY]: false });

/** Whether the intersection lines and arrows are shown (default: hidden). */
export function intersectionGuidesShown(visibility) {
  return visibility?.[INTERSECTION_GUIDES_KEY] === true;
}

/** The intersection lanes (lane guidance kind "inferred": the lanes of INTERSECTION lane groups) that are bicycle
 *  lanes: their arrows stay when the switch is off. */
export function bicycleIntersectionLanes(lanes) {
  return (lanes || []).filter((lane) => lane?.kind === 'inferred' && isBicycleLane(lane));
}
