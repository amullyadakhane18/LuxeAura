import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GUEST_WISHLIST_STORAGE_KEY,
  USER_WISHLIST_STORAGE_PREFIX,
  getUserWishlistKey,
  mergeWishlistTitles,
  readWishlistFromStorage,
  reconcileWishlistWithCatalog,
  writeWishlistToStorage
} from '../src/app/services/wishlist-storage.utils.ts';
import { removeStorageKey, type StorageLike } from '../src/app/services/cart-storage.utils.ts';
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

describe('Wishlist Persistence, Isolation, Merge & Reconciliation', () => {
  it('1. Persists and restores guest wishlist across page refresh (F5)', () => {
    const storage = createMemoryStorage();
    writeWishlistToStorage(
      GUEST_WISHLIST_STORAGE_KEY,
      ['Solitaire Ring', 'Pearl Drops'],
      storage
    );

    const restored = readWishlistFromStorage(GUEST_WISHLIST_STORAGE_KEY, storage);
    assert.deepEqual(restored, ['Solitaire Ring', 'Pearl Drops']);
  });

  it('2. Isolates guest and per-user wishlists using distinct storage keys', () => {
    const storage = createMemoryStorage();
    const userAKey = getUserWishlistKey({ id: 'User_A', email: 'a@luxeaura.com' });
    const userBKey = getUserWishlistKey({ _id: 'User_B', email: 'b@luxeaura.com' });

    assert.equal(userAKey, `${USER_WISHLIST_STORAGE_PREFIX}user_a`);
    assert.equal(userBKey, `${USER_WISHLIST_STORAGE_PREFIX}user_b`);

    writeWishlistToStorage(GUEST_WISHLIST_STORAGE_KEY, ['Guest Piece'], storage);
    writeWishlistToStorage(userAKey, ['User A Piece'], storage);
    writeWishlistToStorage(userBKey, ['User B Piece'], storage);

    assert.deepEqual(readWishlistFromStorage(GUEST_WISHLIST_STORAGE_KEY, storage), ['Guest Piece']);
    assert.deepEqual(readWishlistFromStorage(userAKey, storage), ['User A Piece']);
    assert.deepEqual(readWishlistFromStorage(userBKey, storage), ['User B Piece']);
  });

  it('3. Merges guest wishlist into logged-in user wishlist on login without case duplicates', () => {
    const storage = createMemoryStorage();
    const userKey = getUserWishlistKey({ id: 'user_123', email: 'test@luxeaura.com' });

    writeWishlistToStorage(userKey, ['Solitaire Ring', 'Emerald Pendant'], storage);
    writeWishlistToStorage(
      GUEST_WISHLIST_STORAGE_KEY,
      ['solitaire ring', 'Gold Kada'],
      storage
    );

    const userItems = readWishlistFromStorage(userKey, storage);
    const guestItems = readWishlistFromStorage(GUEST_WISHLIST_STORAGE_KEY, storage);
    const merged = mergeWishlistTitles(userItems, guestItems);
    writeWishlistToStorage(userKey, merged, storage);
    removeStorageKey(GUEST_WISHLIST_STORAGE_KEY, storage);

    assert.deepEqual(merged, ['Solitaire Ring', 'Emerald Pendant', 'Gold Kada']);
    assert.deepEqual(readWishlistFromStorage(userKey, storage), [
      'Solitaire Ring',
      'Emerald Pendant',
      'Gold Kada'
    ]);
    assert.deepEqual(readWishlistFromStorage(GUEST_WISHLIST_STORAGE_KEY, storage), []);
  });

  it('4. Handles corrupted, non-array, blank, and duplicate entries safely and clears storage when empty', () => {
    const storage = createMemoryStorage();

    storage.setItem(GUEST_WISHLIST_STORAGE_KEY, '{invalid-json');
    assert.deepEqual(readWishlistFromStorage(GUEST_WISHLIST_STORAGE_KEY, storage), []);
    assert.equal(storage.getItem(GUEST_WISHLIST_STORAGE_KEY), null);

    storage.setItem(GUEST_WISHLIST_STORAGE_KEY, JSON.stringify({ list: ['Ring'] }));
    assert.deepEqual(readWishlistFromStorage(GUEST_WISHLIST_STORAGE_KEY, storage), []);
    assert.equal(storage.getItem(GUEST_WISHLIST_STORAGE_KEY), null);

    storage.setItem(
      GUEST_WISHLIST_STORAGE_KEY,
      JSON.stringify([null, 42, '', '   ', '  Pearl Drops ', 'pearl drops', 'Gold Kada'])
    );
    assert.deepEqual(readWishlistFromStorage(GUEST_WISHLIST_STORAGE_KEY, storage), [
      'Pearl Drops',
      'Gold Kada'
    ]);

    writeWishlistToStorage(GUEST_WISHLIST_STORAGE_KEY, [], storage);
    assert.equal(storage.getItem(GUEST_WISHLIST_STORAGE_KEY), null);
  });

  it('5. Reconciles wishlist against active catalog, removes deleted items, and refreshes canonical titles', () => {
    const catalog: Product[] = [
      makeProduct({ id: 'ring-1', title: 'Solitaire Diamond Ring', availability: 'In Stock' }),
      makeProduct({ id: 'salon-1', title: 'Bridal Polki Choker', availability: 'Available in Salon' })
    ];

    const result = reconcileWishlistWithCatalog(
      ['solitaire diamond ring', 'Deleted Vintage Brooch', 'Bridal Polki Choker'],
      catalog,
      catalog.length
    );

    assert.equal(result.changed, true);
    assert.deepEqual(result.validTitles, ['Solitaire Diamond Ring', 'Bridal Polki Choker']);
    assert.deepEqual(result.removedTitles, ['Deleted Vintage Brooch']);

    // Partial catalog should not prematurely purge unverified titles
    const partialResult = reconcileWishlistWithCatalog(
      ['Solitaire Diamond Ring', 'Page Two Necklace'],
      catalog,
      10
    );
    assert.equal(partialResult.changed, false);
    assert.deepEqual(partialResult.validTitles, ['Solitaire Diamond Ring', 'Page Two Necklace']);
    assert.deepEqual(partialResult.removedTitles, []);
  });
});
