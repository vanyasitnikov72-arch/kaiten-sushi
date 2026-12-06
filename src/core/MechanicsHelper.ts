import type Phaser from 'phaser';
import type { MechanicConfigItem } from './LevelData';

export const MECHANIC_THICKNESS = 18;
export const BELL_RADIUS = 38;
export const TUNNEL_WIDTH = 104;

export interface MechanicRayHit {
  t: number;
  x: number;
  y: number;
  nx: number;
  ny: number;
  index: number;
  item: MechanicConfigItem;
}

/**
 * Creates a visual container for a wall, bumper, tunnel, or bell obstacle centered at (item.x, item.y).
 */
export function createMechanicContainer(
  scene: Phaser.Scene,
  item: MechanicConfigItem,
  depth: number
): Phaser.GameObjects.Container {
  const len = Math.max(60, Math.min(260, item.length || (item.type === 'tunnel' ? 160 : 120)));
  const c = scene.add.container(item.x, item.y).setRotation(item.angle).setDepth(depth);

  if (item.type === 'tunnel') {
    const shadow = scene.add
      .graphics()
      .fillStyle(0x1a0c05, 0.36)
      .fillRoundedRect(-len * 0.5 + 6, -TUNNEL_WIDTH * 0.5 + 8, len, TUNNEL_WIDTH, 10);
    const roof = scene.add.image(0, 0, 'mech_tunnel').setDisplaySize(len, TUNNEL_WIDTH);
    c.add([shadow, roof]);
    return c;
  }

  if (item.type === 'bell') {
    const shadow = scene.add.ellipse(4, 6, 82, 82, 0x2b1408, 0.34);
    const bell = scene.add.image(0, 0, 'mech_bell').setDisplaySize(76, 76);
    c.add([shadow, bell]);
    return c;
  }

  const isWall = item.type === 'wall';
  const spriteH = isWall ? 36 : 30;
  const shadow = scene.add
    .graphics()
    .fillStyle(0x2b1408, 0.34)
    .fillRoundedRect(-len * 0.5 + 4, -MECHANIC_THICKNESS * 0.5 + 6, len, MECHANIC_THICKNESS, 6);

  const key = isWall ? 'mech_wall' : 'mech_bumper';
  const capW = isWall ? 22 : 28;
  const slice = scene.add.nineslice(0, 0, key, undefined, len, spriteH, capW, capW, 0, 0);

  c.add([shadow, slice]);
  return c;
}

/**
 * Returns true if point (x, y) is inside any tunnel's expanded OBB
 * (expanded by +26px half-length and +14px half-width so plates at entrance/exit are protected).
 */
export function isPointUnderTunnel(
  x: number,
  y: number,
  mechanics: MechanicConfigItem[],
  lengthPad = 26,
  widthPad = 14
): boolean {
  for (const item of mechanics) {
    if (item.type !== 'tunnel') continue;
    const cos = Math.cos(-item.angle);
    const sin = Math.sin(-item.angle);
    const rx = x - item.x;
    const ry = y - item.y;
    const lx = rx * cos - ry * sin;
    const ly = rx * sin + ry * cos;
    const halfL = (item.length || 160) * 0.5 + lengthPad;
    const halfH = TUNNEL_WIDTH * 0.44 + widthPad;
    if (Math.abs(lx) <= halfL && Math.abs(ly) <= halfH) {
      return true;
    }
  }
  return false;
}

/**
 * Raycasts from (ox, oy) along unit direction (dx, dy) up to maxDist against all mechanics.
 */
export function raycastMechanics(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  maxDist: number,
  mechanics: MechanicConfigItem[],
  hitMargin = 10,
  ignoreIndex = -1
): MechanicRayHit | null {
  let bestHit: MechanicRayHit | null = null;
  let bestT = maxDist;

  for (let i = 0; i < mechanics.length; i++) {
    if (i === ignoreIndex) continue;
    const item = mechanics[i];
    if (item.type === 'tunnel') continue;
    const cos = Math.cos(-item.angle);
    const sin = Math.sin(-item.angle);

    // Transform origin & direction into mechanic's local aligned space
    const relX = ox - item.x;
    const relY = oy - item.y;
    const lox = relX * cos - relY * sin;
    const loy = relX * sin + relY * cos;
    const ldx = dx * cos - dy * sin;
    const ldy = dx * sin + dy * cos;

    const halfL =
      item.type === 'bell' ? BELL_RADIUS + hitMargin : (item.length || 120) * 0.5 + hitMargin;
    const halfH =
      item.type === 'bell' ? BELL_RADIUS + hitMargin : MECHANIC_THICKNESS * 0.5 + hitMargin;

    let tMin = 0;
    let tMax = bestT;
    let hitLocalNx = 0;
    let hitLocalNy = 0;

    // X slab
    if (Math.abs(ldx) < 1e-6) {
      if (lox < -halfL || lox > halfL) continue;
    } else {
      const inv = 1 / ldx;
      let t1 = (-halfL - lox) * inv;
      let t2 = (halfL - lox) * inv;
      let nx = -1;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
        nx = 1;
      }
      if (t1 > tMin) {
        tMin = t1;
        hitLocalNx = nx;
        hitLocalNy = 0;
      }
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) continue;
    }

    // Y slab
    if (Math.abs(ldy) < 1e-6) {
      if (loy < -halfH || loy > halfH) continue;
    } else {
      const inv = 1 / ldy;
      let t1 = (-halfH - loy) * inv;
      let t2 = (halfH - loy) * inv;
      let ny = -1;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
        ny = 1;
      }
      if (t1 > tMin) {
        tMin = t1;
        hitLocalNx = 0;
        hitLocalNy = ny;
      }
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) continue;
    }

    if (tMin >= 0 && tMin <= bestT) {
      // If origin was already inside (tMin === 0), derive outward normal from nearest face
      if (tMin === 0 && hitLocalNx === 0 && hitLocalNy === 0) {
        const dxEdge = halfL - Math.abs(lox);
        const dyEdge = halfH - Math.abs(loy);
        if (dxEdge < dyEdge) {
          hitLocalNx = lox >= 0 ? 1 : -1;
          hitLocalNy = 0;
        } else {
          hitLocalNx = 0;
          hitLocalNy = loy >= 0 ? 1 : -1;
        }
      }
      // Transform local normal back to world space (+item.angle)
      const wCos = Math.cos(item.angle);
      const wSin = Math.sin(item.angle);
      const wnx = hitLocalNx * wCos - hitLocalNy * wSin;
      const wny = hitLocalNx * wSin + hitLocalNy * wCos;

      bestT = tMin;
      bestHit = {
        t: tMin,
        x: ox + dx * tMin,
        y: oy + dy * tMin,
        nx: wnx,
        ny: wny,
        index: i,
        item,
      };
    }
  }

  return bestHit;
}

export function reflectVector(vx: number, vy: number, nx: number, ny: number): { vx: number; vy: number } {
  const dot = vx * nx + vy * ny;
  return {
    vx: vx - 2 * dot * nx,
    vy: vy - 2 * dot * ny,
  };
}
