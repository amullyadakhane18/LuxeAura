
import { Injectable, signal, computed, inject, effect } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { AdminCategory, Collection, Product, AtelierStory } from '../models/jewellery.model';
import { formatINR } from '../models/order.model';
import { AuthService } from '../core/services/auth.service';
import { API_ENDPOINTS } from '../core/config/api.config';
import {
  CLEARED_ORDERS_STORAGE_KEY,
  GUEST_CART_STORAGE_KEY,
  MAX_CLEARED_ORDER_HISTORY,
  clampCartQuantity,
  getProductStock,
  getUserCartKey,
  isOutOfStock,
  isProductAvailableForCart,
  mergeCartItems,
  readCartFromStorage,
  reconcileItemsWithCatalog,
  removeStorageKey,
  subtractPurchasedItems,
  syncBagItemsWithCatalog,
  writeCartToStorage
} from './cart-storage.utils';
import {
  GUEST_WISHLIST_STORAGE_KEY,
  getUserWishlistKey,
  mergeWishlistTitles,
  readWishlistFromStorage,
  reconcileWishlistWithCatalog,
  writeWishlistToStorage
} from './wishlist-storage.utils';

export interface BagItem {
  product: Product;
  quantity: number;
  selectedSize?: string;
}

@Injectable({
  providedIn: 'root'
})
export class JewelleryService {

  // HTTP Client
  private readonly http = inject(HttpClient);
  private readonly authService = inject(AuthService);

  // Backend API URL
  private readonly apiUrl = API_ENDPOINTS.products;
  private activeCartKey: string = GUEST_CART_STORAGE_KEY;
  private activeWishlistKey: string = GUEST_WISHLIST_STORAGE_KEY;
  private totalCatalogProducts = 0;

  // API Product States
  readonly apiProducts = signal<Product[]>([]);
  readonly isProductsLoading = signal<boolean>(false);
  readonly productsError = signal<string | null>(null);

  // Editorial Showcase States (fetched directly via ?isEditorial=true)
  readonly editorialProducts = signal<Product[]>([]);
  readonly isEditorialLoading = signal<boolean>(false);
  readonly editorialError = signal<string | null>(null);
  readonly isEditorialFallback = signal<boolean>(false);

  // Category API URL
  private readonly categoryApiUrl = API_ENDPOINTS.categories;

  // Dynamic Category States
  readonly apiCategories = signal<AdminCategory[]>([]);
  readonly isCategoriesLoading = signal<boolean>(false);
  readonly categoriesError = signal<string | null>(null);

  // Automatically restore cart, wishlist, and fetch products when service initializes
  constructor() {
    this.initializeCartFromStorage();
    this.initializeWishlistFromStorage();

    effect(() => {
      const user = this.authService.isLoggedIn() ? this.authService.currentUser() : null;
      const nextCartKey = user
        ? getUserCartKey(user)
        : GUEST_CART_STORAGE_KEY;
      const nextWishlistKey = user
        ? getUserWishlistKey(user)
        : GUEST_WISHLIST_STORAGE_KEY;

      const cartChanged = nextCartKey !== this.activeCartKey;
      const wishlistChanged = nextWishlistKey !== this.activeWishlistKey;

      if (!cartChanged && !wishlistChanged) {
        return;
      }

      if (cartChanged) {
        if (user && this.activeCartKey === GUEST_CART_STORAGE_KEY) {
          // Guest -> Logged-in user: merge guest cart into user's saved cart once
          const guestItems = this.bagItems();
          const userItems = readCartFromStorage(nextCartKey);
          const merged = mergeCartItems(userItems, guestItems);
          this.activeCartKey = nextCartKey;
          this.setBagItems(merged);
          removeStorageKey(GUEST_CART_STORAGE_KEY);
        } else {
          // Logout or user switch: switch active cart without deleting user's saved cart
          this.activeCartKey = nextCartKey;
          this.bagItems.set(readCartFromStorage(nextCartKey));
        }
      }

      if (wishlistChanged) {
        if (user && this.activeWishlistKey === GUEST_WISHLIST_STORAGE_KEY) {
          // Guest -> Logged-in user: merge guest wishlist into user's saved wishlist once
          const guestWishlist = this.curatedList();
          const userWishlist = readWishlistFromStorage(nextWishlistKey);
          const mergedWishlist = mergeWishlistTitles(userWishlist, guestWishlist);
          this.activeWishlistKey = nextWishlistKey;
          this.setCuratedList(mergedWishlist);
          removeStorageKey(GUEST_WISHLIST_STORAGE_KEY);
        } else {
          // Logout or user switch: switch active wishlist without deleting user's saved wishlist
          this.activeWishlistKey = nextWishlistKey;
          this.curatedList.set(readWishlistFromStorage(nextWishlistKey));
        }
      }

      const loadedProducts = this.apiProducts();
      if (loadedProducts.length > 0) {
        this.syncCartAndWishlist(loadedProducts, this.totalCatalogProducts);
      }
    });

    this.loadProducts();
    this.loadEditorialProducts();
    this.loadCategories();
  }
  // Fetch Categories From Backend
  loadCategories(): void {
    this.isCategoriesLoading.set(true);
    this.categoriesError.set(null);

    this.http.get<{
      success: boolean;
      count: number;
      categories: AdminCategory[];
    }>(this.categoryApiUrl).subscribe({
      next: (response) => {
        this.apiCategories.set(response.categories || []);
        this.isCategoriesLoading.set(false);
      },
      error: (error) => {
        console.error('Categories API Error:', error);
        this.categoriesError.set('Unable to load categories from server.');
        this.isCategoriesLoading.set(false);
      }
    });
  }

  // Fetch Products From Backend
  loadProducts(options: { silent?: boolean } = {}): void {
    const showLoading = !options.silent || this.apiProducts().length === 0;
    if (showLoading) {
      this.isProductsLoading.set(true);
    }
    this.productsError.set(null);

    this.http.get<any>(`${this.apiUrl}?limit=100`).subscribe({
      next: (response) => {
        const products: Product[] = response.products || [];
        const total = typeof response.totalProducts === 'number'
          ? response.totalProducts
          : products.length;
        this.totalCatalogProducts = total;
        this.apiProducts.set(products);
        this.syncCartAndWishlist(products, total);
        this.isProductsLoading.set(false);
      },
      error: (error) => {
        console.error('Products API Error:', error);

        if (showLoading) {
          this.productsError.set('Unable to load products from server.');
        }
        this.isProductsLoading.set(false);
      }
    });
  }

  refreshProducts(): void {
    this.loadProducts({ silent: true });
  }

  // Fetch Editorial Products From Backend (?isEditorial=true), falling back to latest products if none marked
  loadEditorialProducts(options: { silent?: boolean } = {}): void {
    const showLoading = !options.silent || this.editorialProducts().length === 0;
    if (showLoading) {
      this.isEditorialLoading.set(true);
    }
    this.editorialError.set(null);

    this.http.get<{ success?: boolean; products?: Product[] }>(`${this.apiUrl}?isEditorial=true&sort=editorial&limit=24`).subscribe({
      next: (response) => {
        const editorial = response?.products || [];
        if (editorial.length > 0) {
          this.editorialProducts.set(editorial);
          this.isEditorialFallback.set(false);
          this.isEditorialLoading.set(false);
          return;
        }

        // Graceful fallback to latest active products if no products are marked editorial yet
        this.http.get<{ success?: boolean; products?: Product[] }>(`${this.apiUrl}?sort=newest&limit=5`).subscribe({
          next: (fallbackResponse) => {
            const fallbackProducts = fallbackResponse?.products || [];
            this.editorialProducts.set(fallbackProducts);
            this.isEditorialFallback.set(fallbackProducts.length > 0);
            this.isEditorialLoading.set(false);
          },
          error: () => {
            const localFallback = this.apiProducts().slice(0, 5);
            this.editorialProducts.set(localFallback);
            this.isEditorialFallback.set(localFallback.length > 0);
            this.isEditorialLoading.set(false);
          }
        });
      },
      error: (error) => {
        console.error('Editorial Products API Error:', error);
        const all = this.apiProducts();
        if (all.length > 0) {
          const marked = all.filter(p => p.isEditorial || p.isEditorialChoice);
          this.editorialProducts.set(marked.length > 0 ? marked : all.slice(0, 5));
          this.isEditorialFallback.set(marked.length === 0);
          this.isEditorialLoading.set(false);
          return;
        }

        if (showLoading) {
          this.editorialError.set('Unable to load editorial masterpieces from server.');
        }
        this.isEditorialLoading.set(false);
      }
    });
  }

  // Collections
  readonly collections = signal<Collection[]>([
    {
      id: 'the-gold-edit',
      title: 'The Gold Edit',
      subtitle: '22K Sculptural Gold & Temple Geometry',
      description: 'Chased and hand-beaten antique gold silhouettes honoring ancient Dravidian temple architecture and contemporary purity.',
      image: 'https://images.unsplash.com/photo-1632525232786-376be8c06eea?auto=format&fit=crop&w=1200&q=85',
      aspectRatio: 'tall',
      tag: 'Curation 01',
      itemCount: 14
    },
    {
      id: 'diamond-stories',
      title: 'Diamond Stories',
      subtitle: 'Rare Cuts & Ethereal Solitaires',
      description: 'Hand-selected rose cuts and brilliant solitaires set in gossamer platinum, designed to capture morning light.',
      image: 'https://images.unsplash.com/photo-1603561591411-07134e71a2a9?auto=format&fit=crop&w=1200&q=85',
      aspectRatio: 'standard',
      tag: 'Curation 02',
      itemCount: 22
    },
    {
      id: 'modern-heirlooms',
      title: 'Modern Heirlooms',
      subtitle: 'Uncut Polki & Zambian Emeralds',
      description: 'Imperial Rajputana grandeur reimagined for the modern connoisseur. Naturally shaped uncut diamonds paired with deep forest beryls.',
      image: 'https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?auto=format&fit=crop&w=1200&q=85',
      aspectRatio: 'wide',
      tag: 'Curation 03',
      itemCount: 18
    },
    {
      id: 'bridal-elegance',
      title: 'Bridal Elegance',
      subtitle: 'The Grand Trousseau Editions',
      description: 'Ceremonial masterpieces crafted over six to nine months by eighth-generation Jaipur karigars.',
      image: 'https://images.unsplash.com/photo-1617038220319-276d3cfab638?auto=format&fit=crop&w=1200&q=85',
      aspectRatio: 'tall',
      tag: 'Curation 04',
      itemCount: 9
    }
  ]);

  // Featured / Editorial Products (strictly derived from MongoDB API products)
  readonly featuredProducts = computed<Product[]>(() => {
    const editorial = this.editorialProducts();
    if (editorial.length > 0) return editorial;

    const all = this.apiProducts();
    if (all.length === 0) return [];

    const marked = all.filter(p => p.isEditorial || p.isEditorialChoice);
    return marked.length > 0 ? marked : all.slice(0, 5);
  });

  // Atelier Story
  readonly atelierStory: AtelierStory = {
    title: 'Four Decades of Rare Artistry',
    subtitle: 'Crafted in Jaipur · Cherished Worldwide',
    paragraphs: [
      'In our quiet sunlit atelier tucked within the Pink City of Jaipur, master artisans—many from families that have served royal courts for seven generations—shape each jewel entirely by hand.',
      'We reject the clinical uniformity of mass manufacture. At LuxeAura, uncut Polki diamonds retain their natural contours, 22-karat gold is hand-hammered to catch the desert dusk, and intricate Meenakari enameling is fired over open flames using mineral pigments unchanged since 1680.',
      'Every jewel is conceived not merely as an ornament, but as a living archival piece—an enduring testament to the quiet power of Indian high craftsmanship.'
    ],
    quote: 'True luxury whispers its provenance; it never shouts its price.',
    quoteAuthor: 'Gayatri Devi Rathore, Master Gemologist & Co-founder',
    archivalYear: 'Est. 1984',
    mainImage: 'https://images.unsplash.com/photo-1537832816519-689ad163238b?auto=format&fit=crop&w=1200&q=85',
    craftImage: 'https://images.unsplash.com/photo-1601121141461-9d6647bca1ed?auto=format&fit=crop&w=800&q=85'
  };

  // Modals & Drawers State
  readonly activeProductModal = signal<Product | null>(null);
  readonly isAppointmentModalOpen = signal<boolean>(false);
  readonly isBagDrawerOpen = signal<boolean>(false);
  readonly isWishlistDrawerOpen = signal<boolean>(false);

  // Wishlist / Curated List
  readonly curatedList = signal<string[]>([]);

  // Shopping Bag Items
  readonly bagItems = signal<BagItem[]>([]);

  openProductModal(product: Product) {
    this.activeProductModal.set(product);
  }

  closeProductModal() {
    this.activeProductModal.set(null);
  }

  openAppointmentModal() {
    this.isAppointmentModalOpen.set(true);
  }

  closeAppointmentModal() {
    this.isAppointmentModalOpen.set(false);
  }

  openBagDrawer() {
    this.isBagDrawerOpen.set(true);
  }

  closeBagDrawer() {
    this.isBagDrawerOpen.set(false);
  }

  openWishlistDrawer() {
    this.isWishlistDrawerOpen.set(true);
  }

  closeWishlistDrawer() {
    this.isWishlistDrawerOpen.set(false);
  }

  // Wishlist Methods
  toggleCurated(title: string) {
    const normalized = title.trim().toLowerCase();
    if (!normalized) return;

    const current = this.curatedList();
    const exists = current.some(item => item.toLowerCase() === normalized);

    if (exists) {
      this.setCuratedList(current.filter(item => item.toLowerCase() !== normalized));
    } else {
      const dbMatch = this.apiProducts().find(
        p => p.title.toLowerCase() === normalized
      );
      if (!dbMatch) return;
      this.setCuratedList(mergeWishlistTitles(current, [dbMatch.title]));
    }
  }

  isCurated(title: string): boolean {
    const normalized = title.trim().toLowerCase();
    if (!normalized) return false;
    return this.curatedList().some(item => item.toLowerCase() === normalized);
  }

  clearWishlist(): void {
    this.setCuratedList([]);
  }

  getWishlistProducts(): Product[] {
    const titles = this.curatedList();
    const all = this.getAllProducts();
    const result: Product[] = [];

    titles.forEach(title => {
      const match = all.find(
        p => p.title.toLowerCase() === title.toLowerCase()
      );

      if (match && !result.some(p => p.id === match.id)) {
        result.push(match);
      }
    });

    return result;
  }

  moveToBagFromWishlist(product: Product): boolean {
    const canonicalProduct = this.getProductById(product.id) || product;
    if (!isProductAvailableForCart(canonicalProduct)) {
      return false;
    }
    this.addToBag(canonicalProduct, 1);
    this.toggleCurated(product.title);
    return true;
  }

  // Shopping Bag Methods
  addToBag(product: Product, quantity = 1, selectedSize?: string) {
    const canonicalProduct = this.getProductById(product.id) || product;
    if (!canonicalProduct || !isProductAvailableForCart(canonicalProduct)) {
      return;
    }

    const liveStock = getProductStock(canonicalProduct);
    const maxStock =
      typeof liveStock === 'number' && liveStock > 0
        ? Math.min(20, liveStock)
        : 20;

    const safeQty = clampCartQuantity(quantity, maxStock);
    const normalizedSize = selectedSize?.trim() || undefined;
    const current = this.bagItems();

    const existingTotalForProduct = current
      .filter(item => item.product.id === canonicalProduct.id)
      .reduce((sum, item) => sum + item.quantity, 0);

    const remainingAllowed = Math.max(0, maxStock - existingTotalForProduct);
    if (remainingAllowed <= 0) {
      this.openBagDrawer();
      return;
    }

    const qtyToAdd = Math.min(safeQty, remainingAllowed);

    const existingIndex = current.findIndex(
      item =>
        item.product.id === canonicalProduct.id &&
        (item.selectedSize || '') === (normalizedSize || '')
    );

    if (existingIndex > -1) {
      const updated = current.map((item, idx) => {
        if (idx === existingIndex) {
          return {
            ...item,
            product: canonicalProduct,
            quantity: clampCartQuantity(item.quantity + qtyToAdd, maxStock)
          };
        }

        return item;
      });

      this.setBagItems(updated);
    } else {
      this.setBagItems([
        ...current,
        { product: canonicalProduct, quantity: qtyToAdd, selectedSize: normalizedSize }
      ]);
    }

    this.openBagDrawer();
  }

  updateBagItemQuantity(
    productId: string,
    selectedSize: string | undefined,
    delta: number
  ) {
    const current = this.bagItems();

    const existingIndex = current.findIndex(
      item =>
        item.product.id === productId &&
        (item.selectedSize || '') === (selectedSize || '')
    );

    if (existingIndex === -1) return;

    const newQty = current[existingIndex].quantity + delta;

    if (newQty <= 0) {
      this.setBagItems(
        current.filter((_, idx) => idx !== existingIndex)
      );
      return;
    }

    const canonicalProduct = this.getProductById(productId) || current[existingIndex].product;
    if (delta > 0 && !isProductAvailableForCart(canonicalProduct)) {
      return;
    }

    const liveStock = getProductStock(canonicalProduct);
    const maxStock =
      typeof liveStock === 'number' && liveStock > 0
        ? Math.min(20, liveStock)
        : 20;

    const otherSizesQty = current
      .filter((item, idx) => item.product.id === productId && idx !== existingIndex)
      .reduce((sum, item) => sum + item.quantity, 0);

    const remainingForLine = maxStock - otherSizesQty;
    if (delta > 0 && remainingForLine <= 0) {
      return;
    }
    const maxAllowedForLine = Math.max(1, remainingForLine);

    const updated = current.map((item, idx) => {
      if (idx === existingIndex) {
        return {
          ...item,
          product: canonicalProduct,
          quantity: clampCartQuantity(newQty, maxAllowedForLine)
        };
      }

      return item;
    });

    this.setBagItems(updated);
  }

  removeFromBag(productId: string, selectedSize?: string) {
    if (selectedSize !== undefined) {
      this.setBagItems(
        this.bagItems().filter(
          item =>
            !(
              item.product.id === productId &&
              (item.selectedSize || '') === (selectedSize || '')
            )
        )
      );
    } else {
      this.setBagItems(
        this.bagItems().filter(
          item => item.product.id !== productId
        )
      );
    }
  }

  clearBag() {
    this.setBagItems([]);
  }

  /**
   * Clears only the items/quantities purchased in a confirmed order,
   * tracking cleared order IDs so revisiting/refreshing a result page
   * does not clear newly added items.
   */
  clearPurchasedItems(
    orderId: string,
    purchasedItems: ReadonlyArray<{ productId: string; quantity: number; selectedSize?: string }>
  ): void {
    const normalizedOrderId = String(orderId || '').trim();
    if (normalizedOrderId && this.hasOrderBeenCleared(normalizedOrderId)) {
      return;
    }

    if (!Array.isArray(purchasedItems) || purchasedItems.length === 0) {
      this.clearBag();
      if (normalizedOrderId) {
        this.markOrderAsCleared(normalizedOrderId);
      }
      return;
    }

    const updatedBag = subtractPurchasedItems(this.bagItems(), purchasedItems);
    this.setBagItems(updatedBag);
    if (normalizedOrderId) {
      this.markOrderAsCleared(normalizedOrderId);
    }
  }

  get bagSubtotalINR(): number {
    return this.bagItems().reduce(
      (acc, item) => acc + item.product.priceINR * item.quantity,
      0
    );
  }

  get formattedBagSubtotal(): string {
    return formatINR(this.bagSubtotalINR);
  }

  syncCartAndWishlist(products: Product[], totalProducts = products.length): void {
    const currentBag = this.bagItems();
    if (currentBag.length > 0) {
      const { syncedBag, unverifiedIds, changed } = syncBagItemsWithCatalog(
        currentBag,
        products,
        totalProducts
      );

      if (changed) {
        this.setBagItems(syncedBag);
      }

      for (const id of unverifiedIds) {
        this.verifyIndividualCartProduct(id);
      }
    }

    const currentWishlist = this.curatedList();
    if (currentWishlist.length > 0) {
      const { validTitles, changed } = reconcileWishlistWithCatalog(
        currentWishlist,
        products,
        totalProducts
      );
      if (changed) {
        this.setCuratedList(validTitles);
      }
    }
  }

  /**
   * Reconciles bag items and wishlist titles against the latest active MongoDB products.
   * Removes stale/inactive/unavailable/non-database entries and refreshes valid product snapshots.
   */
  reconcileCartAndWishlist(products: Product[], totalProducts = products.length): void {
    const currentBag = this.bagItems();
    if (currentBag.length > 0) {
      const { validBag, unverifiedIds, changed } = reconcileItemsWithCatalog(
        currentBag,
        products,
        totalProducts
      );

      if (changed) {
        this.setBagItems(validBag);
      }

      for (const id of unverifiedIds) {
        this.verifyIndividualCartProduct(id);
      }
    }

    const currentWishlist = this.curatedList();
    if (currentWishlist.length > 0) {
      const { validTitles, changed } = reconcileWishlistWithCatalog(
        currentWishlist,
        products,
        totalProducts
      );
      if (changed) {
        this.setCuratedList(validTitles);
      }
    }
  }

  /**
   * Validates bag items against loaded MongoDB catalog before proceeding to checkout.
   * Prunes any items that no longer exist, are inactive, or are unavailable.
   */
  validateBagAgainstCatalog(): { valid: boolean; removedTitles: string[] } {
    const products = this.apiProducts();
    if (products.length === 0) {
      return { valid: true, removedTitles: [] };
    }

    const currentBag = this.bagItems();
    const { validBag, removedTitles, changed } = reconcileItemsWithCatalog(
      currentBag,
      products,
      this.totalCatalogProducts
    );

    if (changed) {
      this.setBagItems(validBag);
    }

    return { valid: removedTitles.length === 0, removedTitles };
  }

  private verifyIndividualCartProduct(productId: string): void {
    this.fetchProductById(productId).subscribe((fresh) => {
      const current = this.bagItems();
      if (!current.some(item => item.product.id === productId)) {
        return;
      }

      if (!fresh) {
        this.setBagItems(current.filter(item => item.product.id !== productId));
      } else {
        this.setBagItems(
          current.map(item =>
            item.product.id === productId
              ? {
                  ...item,
                  product: fresh,
                  ...(isProductAvailableForCart(fresh)
                    ? { quantity: clampCartQuantity(item.quantity, getProductStock(fresh)) }
                    : {})
                }
              : item
          )
        );
      }
    });
  }

  private initializeCartFromStorage(): void {
    const user = this.authService.isLoggedIn() ? this.authService.currentUser() : null;
    if (user) {
      const userStorageKey = getUserCartKey(user);
      const userItems = readCartFromStorage(userStorageKey);
      const guestItems = readCartFromStorage(GUEST_CART_STORAGE_KEY);
      const merged = guestItems.length > 0
        ? mergeCartItems(userItems, guestItems)
        : userItems;

      this.activeCartKey = userStorageKey;
      this.setBagItems(merged);
      if (guestItems.length > 0) {
        removeStorageKey(GUEST_CART_STORAGE_KEY);
      }
    } else {
      this.activeCartKey = GUEST_CART_STORAGE_KEY;
      this.bagItems.set(readCartFromStorage(GUEST_CART_STORAGE_KEY));
    }
  }

  private setBagItems(items: BagItem[]): void {
    this.bagItems.set(items);
    writeCartToStorage(this.activeCartKey, items);
  }

  private initializeWishlistFromStorage(): void {
    const user = this.authService.isLoggedIn() ? this.authService.currentUser() : null;
    if (user) {
      const userWishlistKey = getUserWishlistKey(user);
      const userTitles = readWishlistFromStorage(userWishlistKey);
      const guestTitles = readWishlistFromStorage(GUEST_WISHLIST_STORAGE_KEY);
      const merged = guestTitles.length > 0
        ? mergeWishlistTitles(userTitles, guestTitles)
        : userTitles;

      this.activeWishlistKey = userWishlistKey;
      this.setCuratedList(merged);
      if (guestTitles.length > 0) {
        removeStorageKey(GUEST_WISHLIST_STORAGE_KEY);
      }
    } else {
      this.activeWishlistKey = GUEST_WISHLIST_STORAGE_KEY;
      this.curatedList.set(readWishlistFromStorage(GUEST_WISHLIST_STORAGE_KEY));
    }
  }

  private setCuratedList(titles: string[]): void {
    this.curatedList.set(titles);
    writeWishlistToStorage(this.activeWishlistKey, titles);
  }

  private hasOrderBeenCleared(orderId: string): boolean {
    return this.readClearedOrderIds().includes(orderId);
  }

  private markOrderAsCleared(orderId: string): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const existing = this.readClearedOrderIds().filter(id => id !== orderId);
      const next = [orderId, ...existing].slice(0, MAX_CLEARED_ORDER_HISTORY);
      localStorage.setItem(CLEARED_ORDERS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }

  private readClearedOrderIds(): string[] {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = localStorage.getItem(CLEARED_ORDERS_STORAGE_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : [];
    } catch {
      return [];
    }
  }

  getAllProducts(): Product[] {
    return this.apiProducts();
  }

  getProductById(id: string): Product | undefined {
    return this.apiProducts().find(p => p.id === id);
  }

  fetchProductById(id: string): Observable<Product | null> {
    return this.http
      .get<{ success: boolean; product?: Product }>(
        `${this.apiUrl}/${encodeURIComponent(id)}`
      )
      .pipe(
        map((res) => {
          const product = res?.product ?? null;
          if (product) {
            this.upsertCatalogProductSnapshot(product);
          }
          return product;
        }),
        catchError(() => of(null))
      );
  }

  private upsertCatalogProductSnapshot(fresh: Product): void {
    const existing = this.apiProducts();
    if (existing.length > 0) {
      const idx = existing.findIndex(p => p.id === fresh.id);
      if (idx > -1) {
        const next = existing.map((p, i) => (i === idx ? fresh : p));
        this.apiProducts.set(next);
      }
    }

    const existingEditorial = this.editorialProducts();
    if (existingEditorial.length > 0) {
      const edIdx = existingEditorial.findIndex(p => p.id === fresh.id);
      if (edIdx > -1) {
        this.editorialProducts.set(
          existingEditorial.map((p, i) => (i === edIdx ? fresh : p))
        );
      }
    }

    const currentBag = this.bagItems();
    if (currentBag.some(item => item.product.id === fresh.id)) {
      this.setBagItems(
        currentBag.map(item =>
          item.product.id === fresh.id
            ? {
                ...item,
                product: fresh,
                ...(isProductAvailableForCart(fresh)
                  ? { quantity: clampCartQuantity(item.quantity, getProductStock(fresh)) }
                  : {})
              }
            : item
        )
      );
    }
  }

  getRelatedProductsFor(product: Product): Product[] {
    const all = this.getAllProducts();

    if (product.relatedProductIds && product.relatedProductIds.length > 0) {
      const explicit = all.filter(
        p => product.relatedProductIds!.includes(p.id)
      );

      if (explicit.length > 0) return explicit;
    }

    return all
      .filter(
        p =>
          p.id !== product.id &&
          p.categorySlug !== product.categorySlug
      )
      .slice(0, 4);
  }
}
