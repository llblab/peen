// Compute bounded, tight SVG geometry in PEN layer coordinates.
import { SVGPathData } from 'svg-pathdata';
import { PenError } from './diagnostics.mjs';

const fail = () => { throw new PenError('unsupported-path', 'Unsupported PEN path geometry or implicit bounds.'); };

/** A missing PEN path viewBox means tight geometry bounds, not the displayed node dimensions. */
export function pathViewBox(geometry, viewBox, { allowLine = false } = {}) {
  if (typeof geometry !== 'string' || geometry.length > 262144) fail();
  if (viewBox !== undefined) {
    if (!Array.isArray(viewBox) || viewBox.length !== 4 || viewBox.some(value => !Number.isFinite(value))) fail();
    return [...viewBox];
  }
  let path, bounds;
  try {
    path = new SVGPathData(geometry);
    if (path.commands.some(command => Object.values(command).some(value => typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)))) fail();
    bounds = path.getBounds();
  } catch { fail(); } // Parser errors may contain authored path fragments; never forward them.
  const result = [bounds.minX, bounds.minY, bounds.maxX - bounds.minX, bounds.maxY - bounds.minY];
  if (result.some(value => !Number.isFinite(value)) || (allowLine ? (result[2] <= 0 && result[3] <= 0) : (result[2] <= 0 || result[3] <= 0))) fail();
  if (allowLine) { result[2] ||= 0.0001; result[3] ||= 0.0001; }
  return result;
}
