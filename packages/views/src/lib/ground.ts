/**
 * The ground is the colour the whole application sits on. Two light grounds
 * are offered: toned paper (the default) and a neutral grey for judging
 * colour. The choice is kept in localStorage and set as `data-ground` on the
 * document element, where tokens.css reads it.
 */

export type Ground = 'toned' | 'neutral';

const GROUND_KEY = 'garden.ground';

/** The ground the user last chose, or toned paper. */
export function storedGround(): Ground {
  try {
    return localStorage.getItem(GROUND_KEY) === 'neutral' ? 'neutral' : 'toned';
  } catch {
    return 'toned';
  }
}

/** Show a ground without remembering it. */
export function applyGround(ground: Ground): void {
  const root = document.documentElement;
  if (ground === 'neutral') {
    root.setAttribute('data-ground', 'neutral');
  } else {
    root.removeAttribute('data-ground');
  }
}

/** Show a ground and remember it for the next launch. */
export function setGround(ground: Ground): void {
  applyGround(ground);
  try {
    localStorage.setItem(GROUND_KEY, ground);
  } catch {
    // Storage can be unavailable; the ground still applies for this session.
  }
}

/** Show the remembered ground. Call once at startup, before the first paint. */
export function applyStoredGround(): Ground {
  const ground = storedGround();
  applyGround(ground);
  return ground;
}
