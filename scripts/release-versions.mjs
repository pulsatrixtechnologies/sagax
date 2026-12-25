// X.Y.Z order shared by the release tag check and the notes coverage check.
// Both scripts already called the same two functions.

/**
 * @param {string} version X.Y.Z
 * @returns {[number, number, number]}
 */
export function versionParts(version) {
  return String(version).split(".").map(Number);
}

/**
 * @param {string} a X.Y.Z
 * @param {string} b X.Y.Z
 * @returns {number} below zero when a is the older version
 */
export function compareVersions(a, b) {
  const left = versionParts(a);
  const right = versionParts(b);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}
