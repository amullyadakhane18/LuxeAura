import type { Product } from '../models/jewellery.model';
import type { StorageLike } from './cart-storage.utils';

export const GUEST_WISHLIST_STORAGE_KEY = 'luxeaura_wishlist_guest';
export const USER_WISHLIST_STORAGE_PREFIX = 'luxeaura_wishlist_user_';

function getDefaultWishlistStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function removeWishlistKey(
  storageKey: string,
  storage: StorageLike | null = getDefaultWishlistStorage()
): void {
  try {
    if (!storage) return;
    storage.removeItem(storageKey);
  } catch {
    // Ignore storage errors
  }
}

export function getUserWishlistKey(user: { id?: string; _id?: string; email: string }): string {
  return `${USER_WISHLIST_STORAGE_PREFIX}${(user.id || user._id || user.email).toLowerCase()}`;
}

export function sanitizeWishlistTitle(entry: unknown): string | null {
  if (typeof entry !== 'string') {
    return null;
  }
  const trimmed = entry.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function mergeWishlistTitles(
  existing: readonly string[],
  incoming: readonly string[]
): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();

  for (const raw of [...existing, ...incoming]) {
    const clean = sanitizeWishlistTitle(raw);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(clean);
    }
  }

  return merged;
}

export function readWishlistFromStorage(
  storageKey: string,
  storage: StorageLike | null = getDefaultWishlistStorage()
): string[] {
  try {
    if (!storage) return [];
    const raw = storage.getItem(storageKey);
    if (!raw) return [];

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      removeWishlistKey(storageKey, storage);
      return [];
    }

    const validTitles: string[] = [];
    for (const entry of parsed) {
      const sanitized = sanitizeWishlistTitle(entry);
      if (sanitized) {
        validTitles.push(sanitized);
      }
    }

    return mergeWishlistTitles([], validTitles);
  } catch {
    removeWishlistKey(storageKey, storage);
    return [];
  }
}

export function writeWishlistToStorage(
  storageKey: string,
  titles: readonly string[],
  storage: StorageLike | null = getDefaultWishlistStorage()
): void {
  try {
    if (!storage) return;
    const normalized = mergeWishlistTitles([], titles);
    if (normalized.length === 0) {
      storage.removeItem(storageKey);
      return;
    }

    storage.setItem(storageKey, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota or private-mode errors safely
  }
}

export function reconcileWishlistWithCatalog(
  currentTitles: readonly string[],
  catalogProducts: readonly Product[],
  totalProducts = catalogProducts.length
): {
  validTitles: string[];
  removedTitles: string[];
  changed: boolean;
} {
  const byTitle = new Map<string, Product>();
  for (const product of catalogProducts) {
    if (typeof product.title === 'string' && product.title.trim()) {
      byTitle.set(product.title.trim().toLowerCase(), product);
    }
  }

  const catalogComplete = catalogProducts.length >= totalProducts;
  const validTitles: string[] = [];
  const removedTitles: string[] = [];
  const seen = new Set<string>();

  for (const rawTitle of currentTitles) {
    const trimmed = sanitizeWishlistTitle(rawTitle);
    if (!trimmed) continue;

    const lower = trimmed.toLowerCase();
    const fresh = byTitle.get(lower);

    if (fresh) {
      const canonical = fresh.title.trim();
      const canonicalKey = canonical.toLowerCase();
      if (!seen.has(canonicalKey)) {
        seen.add(canonicalKey);
        validTitles.push(canonical);
      }
    } else if (!catalogComplete) {
      if (!seen.has(lower)) {
        seen.add(lower);
        validTitles.push(trimmed);
      }
    } else {
      removedTitles.push(trimmed);
    }
  }

  const changed =
    validTitles.length !== currentTitles.length ||
    validTitles.some((title, idx) => title !== currentTitles[idx]);

  return { validTitles, removedTitles, changed };
}
