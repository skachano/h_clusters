// Client-side Gaussian-type orbital (GTO) evaluator and volumetric transfer function
// for 3Dmol.js GLViewer.addVolumetricRender.
//
// Evaluates psi(r) directly on an axis-aligned grid in the viewer's principalFrame(atoms)
// (avoiding 3Dmol 2.5.2's VolumeData.matrix rotation bug) by mapping each grid point back
// into the original XYZ frame before evaluating ORCA's spherical-harmonic GTOs.
import type { BasisShell, OrbitalOut } from "../api/client";
import { inFrame, parseXyz, principalFrame } from "./geometry";

const ANG_TO_BOHR = 1.8897261254578281;
const SQRT3 = Math.sqrt(3);

export const ORBITAL_COLOR = {
  positive: "--div-pos-2",
  negative: "--div-neg-2",
} as const;

export interface OrbitalVolume {
  /** Voxel values in x -> y -> z order (3Dmol VolumeData convention). */
  data: Float32Array<ArrayBuffer>;
  size: { x: number; y: number; z: number };
  origin: { x: number; y: number; z: number }; // Å, in principalFrame
  unit: { x: number; y: number; z: number }; // Å per voxel
  maxAbs: number;
}

export interface TransferStop {
  value: number;
  color: string;
  opacity: number;
}

interface PreparedShell {
  l: number;
  exponents: Float64Array;
  weights: Float64Array; // contraction coeff * primitive norm * shell norm
}

function primNorm(l: number, a: number): number {
  const s = Math.pow((2 * a) / Math.PI, 0.75);
  if (l === 0) return s;
  if (l === 1) return s * 2 * Math.sqrt(a);
  if (l === 2) return (s * 4 * a) / SQRT3;
  throw new Error(`Unsupported angular momentum l=${l}`);
}

function shellNorm(l: number, primitives: number[][]): number {
  let overlap = 0;
  for (let i = 0; i < primitives.length; i++) {
    const [ai, ci] = primitives[i];
    for (let j = 0; j < primitives.length; j++) {
      const [aj, cj] = primitives[j];
      overlap += ci * cj * Math.pow((2 * Math.sqrt(ai * aj)) / (ai + aj), l + 1.5);
    }
  }
  return 1 / Math.sqrt(overlap);
}

function prepareBasis(basis: BasisShell[]): PreparedShell[] {
  return basis.map((sh) => {
    const sn = shellNorm(sh.l, sh.primitives);
    const exponents = new Float64Array(sh.primitives.length);
    const weights = new Float64Array(sh.primitives.length);
    for (let i = 0; i < sh.primitives.length; i++) {
      const [a, c] = sh.primitives[i];
      exponents[i] = a;
      weights[i] = c * primNorm(sh.l, a) * sn;
    }
    return { l: sh.l, exponents, weights };
  });
}

/**
 * Evaluate one molecular orbital on an axis-aligned 3D grid in `principalFrame(atoms)`.
 *
 * `gridSize` is the number of voxels along the longest axis (default 48); shorter axes use
 * proportional voxel counts so voxels stay nearly cubic.
 */
export function evaluateOrbital(
  xyz: string,
  basis: BasisShell[],
  orbital: OrbitalOut,
  options?: { gridSize?: number; padding?: number },
): OrbitalVolume {
  const atoms = parseXyz(xyz);
  const { center, axes } = principalFrame(atoms);
  const rotated = atoms.map((a) => inFrame([a.x - center[0], a.y - center[1], a.z - center[2]], axes));

  // Diffuse virtual orbitals need wider padding so the cloud doesn't clip on the box walls.
  const defaultPad = orbital.occ > 0.5 ? 3.2 : 4.6;
  const pad = options?.padding ?? defaultPad;
  const maxN = options?.gridSize ?? 48;

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const [rx, ry, rz] of rotated) {
    if (rx < minX) minX = rx;
    if (ry < minY) minY = ry;
    if (rz < minZ) minZ = rz;
    if (rx > maxX) maxX = rx;
    if (ry > maxY) maxY = ry;
    if (rz > maxZ) maxZ = rz;
  }
  minX -= pad; minY -= pad; minZ -= pad;
  maxX += pad; maxY += pad; maxZ += pad;

  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const spanZ = maxZ - minZ;
  const maxSpan = Math.max(spanX, spanY, spanZ);
  const step = maxSpan / (maxN - 1);

  const nx = Math.max(24, Math.min(maxN, Math.round(spanX / step) + 1));
  const ny = Math.max(24, Math.min(maxN, Math.round(spanY / step) + 1));
  const nz = Math.max(24, Math.min(maxN, Math.round(spanZ / step) + 1));
  const ux = spanX / (nx - 1);
  const uy = spanY / (ny - 1);
  const uz = spanZ / (nz - 1);

  const prepared = prepareBasis(basis);
  const nAtoms = atoms.length;
  const atomBx = new Float64Array(nAtoms);
  const atomBy = new Float64Array(nAtoms);
  const atomBz = new Float64Array(nAtoms);
  for (let i = 0; i < nAtoms; i++) {
    atomBx[i] = atoms[i].x * ANG_TO_BOHR;
    atomBy[i] = atoms[i].y * ANG_TO_BOHR;
    atomBz[i] = atoms[i].z * ANG_TO_BOHR;
  }

  const coeffs = orbital.coeffs;
  const [e0, e1, e2] = axes;
  const cx = center[0], cy = center[1], cz = center[2];
  const data = new Float32Array(nx * ny * nz);
  let maxAbs = 0;

  let outIdx = 0;
  for (let ix = 0; ix < nx; ix++) {
    const gx = minX + ix * ux;
    const bx0 = cx + gx * e0[0];
    const by0 = cy + gx * e0[1];
    const bz0 = cz + gx * e0[2];
    for (let iy = 0; iy < ny; iy++) {
      const gy = minY + iy * uy;
      const bx1 = bx0 + gy * e1[0];
      const by1 = by0 + gy * e1[1];
      const bz1 = bz0 + gy * e1[2];
      for (let iz = 0; iz < nz; iz++) {
        const gz = minZ + iz * uz;
        const px = (bx1 + gz * e2[0]) * ANG_TO_BOHR;
        const py = (by1 + gz * e2[1]) * ANG_TO_BOHR;
        const pz = (bz1 + gz * e2[2]) * ANG_TO_BOHR;

        let val = 0;
        let cIdx = 0;
        for (let a = 0; a < nAtoms; a++) {
          const dx = px - atomBx[a];
          const dy = py - atomBy[a];
          const dz = pz - atomBz[a];
          const r2 = dx * dx + dy * dy + dz * dz;

          for (let s = 0; s < prepared.length; s++) {
            const sh = prepared[s];
            const exps = sh.exponents;
            const wts = sh.weights;
            let rad = 0;
            for (let p = 0; p < exps.length; p++) {
              const arg = exps[p] * r2;
              if (arg < 35) rad += wts[p] * Math.exp(-arg);
            }
            if (sh.l === 0) {
              val += coeffs[cIdx] * rad;
              cIdx += 1;
            } else if (sh.l === 1) {
              // ORCA order: pz, px, py
              val += rad * (coeffs[cIdx] * dz + coeffs[cIdx + 1] * dx + coeffs[cIdx + 2] * dy);
              cIdx += 3;
            } else if (sh.l === 2) {
              // ORCA order: dz2, dxz, dyz, dx2-y2, dxy
              val +=
                rad *
                (coeffs[cIdx] * 0.5 * (3 * dz * dz - r2) +
                  coeffs[cIdx + 1] * SQRT3 * dx * dz +
                  coeffs[cIdx + 2] * SQRT3 * dy * dz +
                  coeffs[cIdx + 3] * 0.5 * SQRT3 * (dx * dx - dy * dy) +
                  coeffs[cIdx + 4] * SQRT3 * dx * dy);
              cIdx += 5;
            }
          }
        }
        data[outIdx++] = val;
        const av = Math.abs(val);
        if (av > maxAbs) maxAbs = av;
      }
    }
  }

  return {
    data,
    size: { x: nx, y: ny, z: nz },
    origin: { x: minX, y: minY, z: minZ },
    unit: { x: ux, y: uy, z: uz },
    maxAbs,
  };
}

/**
 * Symmetric diverging transfer function for direct volumetric rendering of a signed orbital.
 *
 * Empty space around 0 has opacity 0; opacity ramps gently to small per-sample values so
 * raymarching accumulates into translucent "puffs of gas" rather than opaque shells.
 */
export function orbitalTransferFn(
  maxAbs: number,
  colors: { positive: string; negative: string },
  density = 1,
): TransferStop[] {
  // Cap the visual range so sharp nuclear cusps don't wash out the valence lobes.
  const limit = Math.max(0.06, Math.min(maxAbs, 0.35));
  const peak = Math.min(0.18, 0.045 * density);
  const mid = peak * 0.35;
  const low = peak * 0.06;
  const t0 = limit * 0.07; // transparent band around 0
  const t1 = limit * 0.22;
  const t2 = limit * 0.52;
  return [
    { value: -limit, color: colors.negative, opacity: peak },
    { value: -t2, color: colors.negative, opacity: mid },
    { value: -t1, color: colors.negative, opacity: low },
    { value: -t0, color: colors.negative, opacity: 0 },
    { value: t0, color: colors.positive, opacity: 0 },
    { value: t1, color: colors.positive, opacity: low },
    { value: t2, color: colors.positive, opacity: mid },
    { value: limit, color: colors.positive, opacity: peak },
  ];
}

/** Pick the default orbital to display: SOMO or HOMO if present, otherwise the first orbital. */
export function defaultOrbitalIndex(orbitals: OrbitalOut[]): number {
  const somo = orbitals.findIndex((o) => o.label.startsWith("SOMO"));
  if (somo >= 0) return somo;
  const homo = orbitals.findIndex((o) => o.label === "HOMO" || o.label === "HOMO (α)");
  if (homo >= 0) return homo;
  return orbitals.length > 0 ? 0 : -1;
}
