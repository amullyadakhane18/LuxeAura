import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GUEST_CART_STORAGE_KEY,
  getUserCartKey,
  mergeCartItems,
  readCartFromStorage,
  reconcileItemsWithCatalog,
  removeStorageKey,
  subtractPurchasedItems,
  writeCartToStorage,
  type CartBagItem,
  type StorageLike
} from '../src/app/services/cart-storage.utils.ts';
import type { Product } from '../src/app/models/jewellery.model.ts';

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    }
  };
}

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod-1',
    title: 'Solitaire Ring',
    category: 'Rings',
    priceINR: 45000,
    formattedPrice: '₹45,000',
    material: '18K Gold',
    gemstone: 'Diamond',
    karat: '18K',
    image: 'https://example.com/ring.jpg',
    description: 'Solitaire diamond ring',
    availability: 'In Stock',
    ...overrides
  };
}

describe('Cart Persistence, Merge, Validation & Clearing', () => {
  it('1. Persists and restores guest cart across refresh / browser reopen', () => {
    const storage = createMemoryStorage();
    const p1 = makeProduct({ id: 'ring-1', priceINR: 50000 });
    const items: CartBagItem[] = [{ product: p1, quantity: 2, selectedSize: '14' }];

    writeCartToStorage(GUEST_CART_STORAGE_KEY, items, storage);

    const restored = readCartFromStorage(GUEST_CART_STORAGE_KEY, storage);
    assert.equal(restored.length, 1);
    assert.equal(restored[0].product.id, 'ring-1');
    assert.equal(restored[0].quantity, 2);
    assert.equal(restored[0].selectedSize, '14');
  });

  it('2. Persists and restores logged-in user cart across Razorpay checkout dismissal and reload', () => {
    const storage = createMemoryStorage();
    const userKey = getUserCartKey({ id: 'user_123', email: 'test@luxeaura.com' });
    const p1 = makeProduct({ id: 'neck-1', priceINR: 120000 });

    writeCartToStorage(userKey, [{ product: p1, quantity: 1 }], storage);

    // Simulate full page reload after returning from dismissed/abandoned Razorpay flow
    const restored = readCartFromStorage(userKey, storage);
    assert.equal(restored.length, 1);
    assert.equal(restored[0].product.id, 'neck-1');
    assert.equal(restored[0].quantity, 1);
  });

  it('3. Safely merges guest cart with existing user cart on login without duplicating line items', () => {
    const storage = createMemoryStorage();
    const userKey = getUserCartKey({ id: 'user_123', email: 'test@luxeaura.com' });
    const p1 = makeProduct({ id: 'ring-1', priceINR: 50000 });
    const p2 = makeProduct({ id: 'ear-1', title: 'Pearl Drops', priceINR: 25000 });
    const p3 = makeProduct({ id: 'bang-1', title: 'Gold Kada', priceINR: 90000 });

    // Existing user cart has ring-1 (size 14, qty 2) and ear-1 (qty 1)
    writeCartToStorage(
      userKey,
      [
        { product: p1, quantity: 2, selectedSize: '14' },
        { product: p2, quantity: 1 }
      ],
      storage
    );

    // Guest cart has ring-1 (size 14, qty 1) and bang-1 (qty 1)
    writeCartToStorage(
      GUEST_CART_STORAGE_KEY,
      [
        { product: p1, quantity: 1, selectedSize: '14' },
        { product: p3, quantity: 1 }
      ],
      storage
    );

    const userItems = readCartFromStorage(userKey, storage);
    const guestItems = readCartFromStorage(GUEST_CART_STORAGE_KEY, storage);
    const merged = mergeCartItems(userItems, guestItems);
    writeCartToStorage(userKey, merged, storage);
    removeStorageKey(GUEST_CART_STORAGE_KEY, storage);

    assert.equal(merged.length, 3);
    const ring = merged.find(i => i.product.id === 'ring-1' && i.selectedSize === '14');
    assert.equal(ring?.quantity, 3);
    assert.equal(readCartFromStorage(GUEST_CART_STORAGE_KEY, storage).length, 0);
  });

  it('4. Handles corrupted, non-array, and malformed localStorage data safely', () => {
    const storage = createMemoryStorage();

    storage.setItem(GUEST_CART_STORAGE_KEY, '{corrupted-json');
    assert.deepEqual(readCartFromStorage(GUEST_CART_STORAGE_KEY, storage), []);
    assert.equal(storage.getItem(GUEST_CART_STORAGE_KEY), null);

    storage.setItem(GUEST_CART_STORAGE_KEY, JSON.stringify({ notAnArray: true }));
    assert.deepEqual(readCartFromStorage(GUEST_CART_STORAGE_KEY, storage), []);
    assert.equal(storage.getItem(GUEST_CART_STORAGE_KEY), null);

    // Array with mix of invalid entries, negative qty, duplicate entries, and one valid entry
    storage.setItem(
      GUEST_CART_STORAGE_KEY,
      JSON.stringify([
        null,
        'bad',
        { productId: '', quantity: 2 },
        { productId: 'p-neg', quantity: -3 },
        { productId: 'p-valid', quantity: 2, product: { id: 'p-valid', title: 'Valid', priceINR: 1000 } },
        { productId: 'p-valid', quantity: 1, product: { id: 'p-valid', title: 'Valid', priceINR: 1000 } }
      ])
    );

    const sanitized = readCartFromStorage(GUEST_CART_STORAGE_KEY, storage);
    assert.equal(sanitized.length, 1);
    assert.equal(sanitized[0].product.id, 'p-valid');
    assert.equal(sanitized[0].quantity, 3);
  });

  it('5. Validates restored products against backend catalog, removes deleted/unavailable items, and refreshes prices', () => {
    const tamperedPriceProduct = makeProduct({ id: 'ring-1', priceINR: 1 });
    const deletedProduct = makeProduct({ id: 'deleted-1', title: 'Deleted Ring' });
    const unavailableProduct = makeProduct({ id: 'salon-1', title: 'Salon Only Ring' });

    const currentBag: CartBagItem[] = [
      { product: tamperedPriceProduct, quantity: 1 },
      { product: deletedProduct, quantity: 1 },
      { product: unavailableProduct, quantity: 1 }
    ];

    const backendCatalog: Product[] = [
      makeProduct({ id: 'ring-1', priceINR: 65000, formattedPrice: '₹65,000', availability: 'In Stock' }),
      makeProduct({ id: 'salon-1', title: 'Salon Only Ring', availability: 'Available in Salon' })
    ];

    const result = reconcileItemsWithCatalog(currentBag, backendCatalog, backendCatalog.length);
    assert.equal(result.changed, true);
    assert.equal(result.validBag.length, 1);
    assert.equal(result.validBag[0].product.id, 'ring-1');
    assert.equal(result.validBag[0].product.priceINR, 65000);
    assert.deepEqual(result.removedTitles, ['Deleted Ring', 'Salon Only Ring']);
  });

  it('6. Clears only purchased items after confirmed payment and preserves unpurchased items', () => {
    const p1 = makeProduct({ id: 'ring-1', priceINR: 50000 });
    const p2 = makeProduct({ id: 'ear-1', priceINR: 25000 });
    const currentBag: CartBagItem[] = [
      { product: p1, quantity: 2 },
      { product: p2, quantity: 1 }
    ];

    const afterClear = subtractPurchasedItems(currentBag, [{ productId: 'ring-1', quantity: 2 }]);
    assert.equal(afterClear.length, 1);
    assert.equal(afterClear[0].product.id, 'ear-1');
    assert.equal(afterClear[0].quantity, 1);
  });
});
