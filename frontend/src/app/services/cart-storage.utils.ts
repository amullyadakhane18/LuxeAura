import type { Product } from '../models/jewellery.model';

export interface CartBagItem {
  product: Product;
  quantity: number;
  selectedSize?: string;
}

export interface StoredBagItem {
  productId: string;
  quantity: number;
  selectedSize?: string;
  product?: Product;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const MAX_ITEM_QUANTITY = 20;
export const GUEST_CART_STORAGE_KEY = 'luxeaura_cart_guest';
export const USER_CART_STORAGE_PREFIX = 'luxeaura_cart_user_';
export const CLEARED_ORDERS_STORAGE_KEY = 'luxeaura_cleared_order_ids';
export const MAX_CLEARED_ORDER_HISTORY = 50;

export function getDefaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function getUserCartKey(user: { id?: string; _id?: string; email: string }): string {
  return `${USER_CART_STORAGE_PREFIX}${(user.id || user._id || user.email).toLowerCase()}`;
}

export function clampCartQuantity(quantity: number, maxStock?: number | null): number {
  if (!Number.isFinite(quantity)) return 1;
  const rounded = Math.floor(quantity);
  const stockCap =
    typeof maxStock === 'number' && Number.isFinite(maxStock) && maxStock > 0
      ? Math.min(MAX_ITEM_QUANTITY, Math.floor(maxStock))
      : MAX_ITEM_QUANTITY;
  return Math.min(Math.max(rounded, 1), stockCap);
}

export function getProductStock(product: Product | null | undefined): number | null {
  if (!product) return 0;
  if (typeof product.stock === 'number' && Number.isFinite(product.stock)) {
    return product.stock;
  }
  if (typeof product.stockQuantity === 'number' && Number.isFinite(product.stockQuantity)) {
    return product.stockQuantity;
  }
  return null;
}

export function isOutOfStock(product: Product | null | undefined): boolean {
  if (!product) return true;
  if (product.isActive === false) return true;
  if (product.inStock === false) return true;
  if (product.inventorySetupRequired || product.stockQuantity === null || product.stock === null) {
    return false;
  }
  const stock = getProductStock(product);
  return (stock ?? 0) <= 0;
}

export function getBagItemKey(productId: string, selectedSize?: string): string {
  return `${productId}::${(selectedSize || '').trim()}`;
}

export function isProductAvailableForCart(product: Product): boolean {
  if (product.isActive === false) {
    return false;
  }
  if (product.availability && product.availability !== 'In Stock') {
    return false;
  }
  if (product.inventorySetupRequired) {
    return false;
  }
  if (product.inStock === false) {
    return false;
  }
  const stock = getProductStock(product);
  if (stock !== null && stock <= 0) {
    return false;
  }
  return true;
}

export function mergeCartItems(existing: CartBagItem[], incoming: CartBagItem[]): CartBagItem[] {
  const mergedMap = new Map<string, CartBagItem>();

  for (const item of [...existing, ...incoming]) {
    const key = getBagItemKey(item.product.id, item.selectedSize);
    const prev = mergedMap.get(key);
    const product = item.product || prev?.product;
    const stockCap = getProductStock(product);
    if (prev) {
      mergedMap.set(key, {
        ...prev,
        product,
        quantity: clampCartQuantity(prev.quantity + item.quantity, stockCap)
      });
    } else {
      mergedMap.set(key, {
        product,
        quantity: clampCartQuantity(item.quantity, stockCap),
        selectedSize: item.selectedSize?.trim() || undefined
      });
    }
  }

  return Array.from(mergedMap.values());
}

export function sanitizeStoredBagItem(entry: unknown): CartBagItem | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return null;
  }

  const record = entry as Partial<StoredBagItem> & { product?: Partial<Product> };
  const rawProduct = record.product;
  const rawProductId =
    typeof record.productId === 'string' && record.productId.trim()
      ? record.productId.trim()
      : typeof rawProduct?.id === 'string' && rawProduct.id.trim()
        ? rawProduct.id.trim()
        : '';

  if (!rawProductId) {
    return null;
  }

  const rawQty = Number(record.quantity);
  if (!Number.isFinite(rawQty) || rawQty < 1) {
    return null;
  }

  const selectedSize =
    typeof record.selectedSize === 'string' && record.selectedSize.trim()
      ? record.selectedSize.trim()
      : undefined;

  const fallbackPrice =
    typeof rawProduct?.priceINR === 'number' &&
    Number.isFinite(rawProduct.priceINR) &&
    rawProduct.priceINR >= 0
      ? rawProduct.priceINR
      : 0;

  const product: Product = {
    id: rawProductId,
    title: typeof rawProduct?.title === 'string' && rawProduct.title.trim()
      ? rawProduct.title.trim()
      : 'LuxeAura Creation',
    category: typeof rawProduct?.category === 'string' ? rawProduct.category : '',
    categorySlug: rawProduct?.categorySlug,
    materialCategory: rawProduct?.materialCategory,
    priceINR: fallbackPrice,
    formattedPrice:
      typeof rawProduct?.formattedPrice === 'string' && rawProduct.formattedPrice.trim()
        ? rawProduct.formattedPrice
        : '₹' + fallbackPrice.toLocaleString('en-IN'),
    material: typeof rawProduct?.material === 'string' ? rawProduct.material : '',
    gemstone: typeof rawProduct?.gemstone === 'string' ? rawProduct.gemstone : '',
    karat: typeof rawProduct?.karat === 'string' ? rawProduct.karat : '',
    image: typeof rawProduct?.image === 'string' ? rawProduct.image : '',
    description: typeof rawProduct?.description === 'string' ? rawProduct.description : '',
    availability: rawProduct?.availability,
    ...(typeof rawProduct?.stock === 'number' ? { stock: rawProduct.stock } : {}),
    ...(typeof rawProduct?.stockQuantity === 'number' ? { stockQuantity: rawProduct.stockQuantity } : {}),
    ...(typeof rawProduct?.inStock === 'boolean' ? { inStock: rawProduct.inStock } : {}),
    ...(typeof rawProduct?.inventorySetupRequired === 'boolean'
      ? { inventorySetupRequired: rawProduct.inventorySetupRequired }
      : {}),
    ...(typeof rawProduct?.isActive === 'boolean' ? { isActive: rawProduct.isActive } : {}),
    ...(Array.isArray(rawProduct?.availableSizes) ? { availableSizes: rawProduct.availableSizes } : {})
  };

  return {
    product,
    quantity: clampCartQuantity(rawQty, getProductStock(product)),
    selectedSize
  };
}

export function readCartFromStorage(
  storageKey: string,
  storage: StorageLike | null = getDefaultStorage()
): CartBagItem[] {
  try {
    if (!storage) return [];
    const raw = storage.getItem(storageKey);
    if (!raw) return [];

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      removeStorageKey(storageKey, storage);
      return [];
    }

    const validItems: CartBagItem[] = [];
    for (const entry of parsed) {
      const sanitized = sanitizeStoredBagItem(entry);
      if (sanitized) {
        validItems.push(sanitized);
      }
    }

    return mergeCartItems([], validItems);
  } catch {
    removeStorageKey(storageKey, storage);
    return [];
  }
}

export function writeCartToStorage(
  storageKey: string,
  items: CartBagItem[],
  storage: StorageLike | null = getDefaultStorage()
): void {
  try {
    if (!storage) return;
    if (!items || items.length === 0) {
      storage.removeItem(storageKey);
      return;
    }

    const payload: StoredBagItem[] = items.map(item => ({
      productId: item.product.id,
      quantity: clampCartQuantity(item.quantity, getProductStock(item.product)),
      selectedSize: item.selectedSize,
      product: item.product
    }));

    storage.setItem(storageKey, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode errors safely
  }
}

export function removeStorageKey(
  storageKey: string,
  storage: StorageLike | null = getDefaultStorage()
): void {
  try {
    if (!storage) return;
    storage.removeItem(storageKey);
  } catch {
    // Ignore storage errors
  }
}

export function reconcileItemsWithCatalog(
  currentBag: CartBagItem[],
  catalogProducts: Product[],
  totalProducts = catalogProducts.length
): {
  validBag: CartBagItem[];
  removedTitles: string[];
  unverifiedIds: string[];
  changed: boolean;
} {
  const byId = new Map(catalogProducts.map(p => [p.id, p]));
  const catalogComplete = catalogProducts.length >= totalProducts;
  const validBag: CartBagItem[] = [];
  const removedTitles: string[] = [];
  const unverifiedIds: string[] = [];

  for (const item of currentBag) {
    const fresh = byId.get(item.product.id);
    if (fresh) {
      if (isProductAvailableForCart(fresh)) {
        const cappedQty = clampCartQuantity(item.quantity, getProductStock(fresh));
        validBag.push({ ...item, product: fresh, quantity: cappedQty });
      } else {
        removedTitles.push(fresh.title || item.product.title);
      }
    } else if (!catalogComplete) {
      validBag.push(item);
      unverifiedIds.push(item.product.id);
    } else {
      removedTitles.push(item.product.title);
    }
  }

  const changed =
    validBag.length !== currentBag.length ||
    validBag.some(
      (item, idx) =>
        item.product !== currentBag[idx]?.product ||
        item.quantity !== currentBag[idx]?.quantity
    );

  return { validBag, removedTitles, unverifiedIds, changed };
}

/**
 * Refreshes bag items with live catalog snapshots without silently deleting
 * out-of-stock or unavailable items, so Cart / Checkout can display clear
 * "Out of Stock" warnings and prevent ordering until removed.
 */
export function syncBagItemsWithCatalog(
  currentBag: CartBagItem[],
  catalogProducts: Product[],
  totalProducts = catalogProducts.length
): {
  syncedBag: CartBagItem[];
  outOfStockTitles: string[];
  removedTitles: string[];
  unverifiedIds: string[];
  changed: boolean;
} {
  const byId = new Map(catalogProducts.map(p => [p.id, p]));
  const catalogComplete = catalogProducts.length >= totalProducts;
  const syncedBag: CartBagItem[] = [];
  const outOfStockTitles: string[] = [];
  const removedTitles: string[] = [];
  const unverifiedIds: string[] = [];

  for (const item of currentBag) {
    const fresh = byId.get(item.product.id);
    if (fresh) {
      if (isProductAvailableForCart(fresh)) {
        const cappedQty = clampCartQuantity(item.quantity, getProductStock(fresh));
        syncedBag.push({ ...item, product: fresh, quantity: cappedQty });
      } else {
        outOfStockTitles.push(fresh.title || item.product.title);
        syncedBag.push({ ...item, product: fresh });
      }
    } else if (!catalogComplete) {
      syncedBag.push(item);
      unverifiedIds.push(item.product.id);
    } else {
      removedTitles.push(item.product.title);
    }
  }

  const changed =
    syncedBag.length !== currentBag.length ||
    syncedBag.some(
      (item, idx) =>
        item.product !== currentBag[idx]?.product ||
        item.quantity !== currentBag[idx]?.quantity
    );

  return { syncedBag, outOfStockTitles, removedTitles, unverifiedIds, changed };
}

export function subtractPurchasedItems(
  currentBag: CartBagItem[],
  purchasedItems: ReadonlyArray<{ productId: string; quantity: number; selectedSize?: string }>
): CartBagItem[] {
  const remainingByVariant = new Map<string, number>();
  const remainingByProduct = new Map<string, number>();
  let hasVariantSizes = false;

  for (const item of purchasedItems) {
    const id = String(item?.productId || '').trim();
    const qty = Number(item?.quantity);
    const size = String(item?.selectedSize || '').trim();
    if (id && Number.isFinite(qty) && qty > 0) {
      if (size) hasVariantSizes = true;
      const vKey = getBagItemKey(id, size);
      remainingByVariant.set(vKey, (remainingByVariant.get(vKey) ?? 0) + qty);
      remainingByProduct.set(id, (remainingByProduct.get(id) ?? 0) + qty);
    }
  }

  const updatedBag: CartBagItem[] = [];
  for (const item of currentBag) {
    const vKey = getBagItemKey(item.product.id, item.selectedSize);
    const toClear = hasVariantSizes
      ? (remainingByVariant.get(vKey) ?? 0)
      : (remainingByProduct.get(item.product.id) ?? 0);

    if (toClear <= 0) {
      updatedBag.push(item);
      continue;
    }

    if (item.quantity <= toClear) {
      if (hasVariantSizes) {
        remainingByVariant.set(vKey, toClear - item.quantity);
      } else {
        remainingByProduct.set(item.product.id, toClear - item.quantity);
      }
    } else {
      if (hasVariantSizes) {
        remainingByVariant.set(vKey, 0);
      } else {
        remainingByProduct.set(item.product.id, 0);
      }
      updatedBag.push({
        ...item,
        quantity: item.quantity - toClear
      });
    }
  }

  return updatedBag;
}
