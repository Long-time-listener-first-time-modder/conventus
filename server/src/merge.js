// SPDX-License-Identifier: MIT
// Deep in-place copy of a native result into an existing JS object, so references the caller holds stay valid.
export function mergeInto(dst, src) {
  if (Array.isArray(dst) && Array.isArray(src)) {
    dst.length = Math.min(dst.length, src.length);
    src.forEach((v, i) => { if (isObj(dst[i]) && isObj(v) && Array.isArray(dst[i]) === Array.isArray(v)) mergeInto(dst[i], v); else dst[i] = v; });
    return dst;
  }
  for (const k of Object.keys(dst)) if (!(k in src)) delete dst[k];
  for (const [k, v] of Object.entries(src)) {
    if (isObj(dst[k]) && isObj(v) && Array.isArray(dst[k]) === Array.isArray(v)) mergeInto(dst[k], v); else dst[k] = v;
  }
  return dst;
}
const isObj = v => v !== null && typeof v === 'object';
