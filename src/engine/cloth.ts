import { rotate, type Link, type Pt } from './chain.js';
import { mapPoints, smooth } from './skin.js';

/**
 * Cloth (`hangs` with `cloth`) bent along its links point by point, as the skirt is bent by
 * the legs, rather than cut square at each joint and turned stiff like a tail. Cloth is wide:
 * cut into stiff links it would show the cuts' corners and a round disc at every joint.
 * Here each point turns about each joint by that joint's angle, eased in over a stretch
 * past it, so the cloth curves below the joint and its edges stay one line. (Eased in from
 * above the joint too, what lies above would swing the other way a little.)
 */

/**
 * The drawing bent by its links' turns past the first (the first is the part's own turn,
 * which its transform applies about the pivot). `pivot` is where it is tied on.
 */
export function bendCloth(svg: string, link: Link, angles: number[], pivot: Pt): string {
  if (!angles.slice(1).some(Boolean)) return svg;
  const along: Pt[] = [pivot, ...link.joints, link.tip];
  const len = (i: number) =>
    Math.hypot(along[i + 1][0] - along[i][0], along[i + 1][1] - along[i][1]);
  // Over most of the shorter link next to a joint.
  const spread = link.joints.map((_, i) => Math.max(2, 0.8 * Math.min(len(i), len(i + 1))));
  return mapPoints(svg, (p) => {
    let out = p;
    // Tip first, as a chain carries a point (chain.ts `curlPoint`): each joint is turned
    // about where it rests, which the joints nearer the root then carry.
    for (let i = link.joints.length - 1; i >= 0; i--) {
      const a = angles[i + 1];
      if (!a) continue;
      const [jx, jy] = link.joints[i];
      const [dx, dy] = link.dirs[i];
      const past = (p[0] - jx) * dx + (p[1] - jy) * dy;
      const w = smooth(0, spread[i], past);
      if (w) out = rotate(out, a * w, link.joints[i]);
    }
    return out;
  });
}
