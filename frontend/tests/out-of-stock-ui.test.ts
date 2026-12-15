import '@angular/compiler';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import {
  EnvironmentInjector,
  Injector,
  createEnvironmentInjector,
  runInInjectionContext,
  signal,
  ɵChangeDetectionScheduler,
  ɵEffectScheduler
} from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import type { Product } from '../src/app/models/jewellery.model.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');
const moduleCache = new Map<string, Promise<Record<string, any>>>();

function resolveLocalTsPath(fromDir: string, spec: string): string {
  const candidates = [
    path.resolve(fromDir, spec),
    path.resolve(fromDir, `${spec}.ts`),
    path.resolve(fromDir, spec, 'index.ts')
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return candidates[0];
}

async function importTranspiledTs(absPath: string): Promise<Record<string, any>> {
  const normalized = path.normalize(absPath);
  const cached = moduleCache.get(normalized);
  if (cached) return cached;

  const promise = (async () => {
    const source = fs.readFileSync(normalized, 'utf8');
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        experimentalDecorators: true,
        useDefineForClassFields: false
      }
    });

    const dir = path.dirname(normalized);
    const matches = Array.from(transpiled.outputText.matchAll(/from\s+(['"])([^'"]+)\1/g));
    const replacements = new Map<string, string>();

    for (const m of matches) {
      const spec = m[2];
      if (spec.startsWith('.')) {
        const depPath = resolveLocalTsPath(dir, spec);
        if (depPath.endsWith('.ts')) {
          const depSource = fs.readFileSync(depPath, 'utf8');
          if (depSource.includes('@Injectable') || depSource.includes('@Component')) {
            replacements.set(spec, await buildTranspiledDataUrl(depPath));
          } else {
            replacements.set(spec, `file://${depPath.replace(/\\/g, '/')}`);
          }
        }
      } else {
        replacements.set(spec, import.meta.resolve(spec));
      }
    }

    const output = transpiled.outputText.replace(
      /from\s+(['"])([^'"]+)\1/g,
      (full, quote: string, spec: string) => {
        const mapped = replacements.get(spec);
        return mapped ? `from ${quote}${mapped}${quote}` : full;
      }
    );

    const dataUrl = `data:text/javascript;base64,${Buffer.from(output, 'utf8').toString('base64')}`;
    return import(dataUrl);
  })();

  moduleCache.set(normalized, promise);
  return promise;
}

const dataUrlCache = new Map<string, Promise<string>>();

async function buildTranspiledDataUrl(absPath: string): Promise<string> {
  const normalized = path.normalize(absPath);
  const cached = dataUrlCache.get(normalized);
  if (cached) return cached;

  const promise = (async () => {
    const source = fs.readFileSync(normalized, 'utf8');
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        experimentalDecorators: true,
        useDefineForClassFields: false
      }
    });

    const dir = path.dirname(normalized);
    const matches = Array.from(transpiled.outputText.matchAll(/from\s+(['"])([^'"]+)\1/g));
    const replacements = new Map<string, string>();

    for (const m of matches) {
      const spec = m[2];
      if (spec.startsWith('.')) {
        const depPath = resolveLocalTsPath(dir, spec);
        if (depPath.endsWith('.ts')) {
          const depSource = fs.readFileSync(depPath, 'utf8');
          if (depSource.includes('@Injectable') || depSource.includes('@Component')) {
            replacements.set(spec, await buildTranspiledDataUrl(depPath));
          } else {
            replacements.set(spec, `file://${depPath.replace(/\\/g, '/')}`);
          }
        }
      } else {
        replacements.set(spec, import.meta.resolve(spec));
      }
    }

    const output = transpiled.outputText.replace(
      /from\s+(['"])([^'"]+)\1/g,
      (full, quote: string, spec: string) => {
        const mapped = replacements.get(spec);
        return mapped ? `from ${quote}${mapped}${quote}` : full;
      }
    );

    return `data:text/javascript;base64,${Buffer.from(output, 'utf8').toString('base64')}`;
  })();

  dataUrlCache.set(normalized, promise);
  return promise;
}

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod-ui-1',
    title: 'Kundan Heritage Necklace',
    category: 'Necklaces',
    priceINR: 85000,
    formattedPrice: '₹85,000',
    material: '22K Gold',
    gemstone: 'Polki',
    karat: '22K',
    image: 'https://example.com/necklace.jpg',
    description: 'Handcrafted necklace',
    availability: 'In Stock',
    stock: 3,
    stockQuantity: 3,
    inStock: true,
    isActive: true,
    ...overrides
  };
}

function createMockJewelleryService(initialProducts: Product[] = [], initialBag: Array<{ product: Product; quantity: number; selectedSize?: string }> = []) {
  const apiProducts = signal<Product[]>(initialProducts);
  const bagItems = signal(initialBag);
  const curatedList = signal<string[]>([]);
  let refreshCount = 0;

  return {
    apiProducts,
    bagItems,
    curatedList,
    get bagSubtotalINR(): number {
      return bagItems().reduce((sum, i) => sum + i.product.priceINR * i.quantity, 0);
    },
    getProductById: (id: string) => apiProducts().find((p) => p.id === id),
    fetchProductById: (id: string) => of(apiProducts().find((p) => p.id === id) ?? null),
    refreshProducts: () => {
      refreshCount += 1;
    },
    getRefreshCount: () => refreshCount,
    isCurated: (title: string) => curatedList().includes(title),
    toggleCurated: () => {},
    addToBag: (product: Product, qty = 1) => {
      const stock = product.stock ?? product.stockQuantity ?? 0;
      if (stock <= 0) return;
      bagItems.update((items) => [...items, { product, quantity: Math.min(qty, stock) }]);
    },
    updateBagItemQuantity: () => {},
    removeFromBag: () => {},
    clearBag: () => bagItems.set([]),
    validateBagAgainstCatalog: () => ({ valid: true, removedTitles: [] }),
    getRelatedProductsFor: () => []
  };
}

describe('Frontend Out-of-Stock UI Components & Templates', () => {
  it('1. ProductCardComponent marks stock === 0 and negative stock as Out of Stock and disables Add to Bag', async () => {
    const { JewelleryService } = await importTranspiledTs(
      path.join(frontendRoot, 'src/app/services/jewellery.service.ts')
    );
    const { ProductCardComponent } = await importTranspiledTs(
      path.join(frontendRoot, 'src/app/components/product-card/product-card.component.ts')
    );

    const mockService = createMockJewelleryService([
      makeProduct({ id: 'card-oos', stock: 0, stockQuantity: 0, inStock: false }),
      makeProduct({ id: 'card-neg', stock: -1, stockQuantity: -1, inStock: false }),
      makeProduct({ id: 'card-ok', stock: 2, stockQuantity: 2, inStock: true })
    ]);

    const parentEnv = Injector.create({ providers: [] }) as EnvironmentInjector;
    const envInjector = createEnvironmentInjector(
      [
        { provide: JewelleryService, useValue: mockService },
        { provide: Router, useValue: { navigate: async () => true } }
      ],
      parentEnv
    );

    const card = runInInjectionContext(envInjector, () => new ProductCardComponent());
    card.product = mockService.apiProducts()[0];
    assert.equal(card.isOutOfStock, true);
    assert.equal(card.isUnavailable, true);
    assert.equal(card.availabilityText, 'Out of Stock');

    card.product = mockService.apiProducts()[1];
    assert.equal(card.isOutOfStock, true);
    assert.equal(card.isUnavailable, true);
    assert.equal(card.availabilityText, 'Out of Stock');

    card.product = mockService.apiProducts()[2];
    assert.equal(card.isOutOfStock, false);
    assert.equal(card.isUnavailable, false);
    assert.equal(card.availabilityText, 'Only 2 Left');

    const cardHtml = fs.readFileSync(
      path.join(frontendRoot, 'src/app/components/product-card/product-card.component.html'),
      'utf8'
    );
    assert.match(cardHtml, /badge-out-of-stock[\s\S]*Out of Stock/);
    assert.match(cardHtml, /\[disabled\]="isUnavailable \|\| isMaxStockInBag"/);
  });

  it('2. ProductDetailComponent fetches live stock on load, disables Add to Bag on stock === 0, and syncs on catalog refresh', async () => {
    const { JewelleryService } = await importTranspiledTs(
      path.join(frontendRoot, 'src/app/services/jewellery.service.ts')
    );
    const { ProductDetailComponent } = await importTranspiledTs(
      path.join(frontendRoot, 'src/app/pages/product-detail/product-detail.component.ts')
    );

    const prod = makeProduct({ id: 'pdp-1', stock: 1, stockQuantity: 1, inStock: true });
    const mockService = createMockJewelleryService([prod]);

    const parentEnv = Injector.create({ providers: [] }) as EnvironmentInjector;
    const envInjector = createEnvironmentInjector(
      [
        { provide: ɵChangeDetectionScheduler, useValue: { notify() {} } },
        { provide: ɵEffectScheduler, useValue: { add() {}, schedule() {}, flush() {}, remove() {} } },
        { provide: JewelleryService, useValue: mockService },
        { provide: Router, useValue: { navigate: async () => true } },
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(convertToParamMap({ id: 'pdp-1' })) }
        }
      ],
      parentEnv
    );

    (globalThis as any).window = (globalThis as any).window || { scrollTo: () => {} };

    const pdp = runInInjectionContext(envInjector, () => new ProductDetailComponent());
    pdp.loadProduct('pdp-1');
    assert.equal(pdp.isOutOfStock(), false);
    assert.equal(pdp.canAddToBag(), true);
    assert.equal(pdp.maxPurchasableQty(), 1);

    // Simulate backend order dropping stock to 0 on fresh fetch
    mockService.apiProducts.set([
      makeProduct({ id: 'pdp-1', stock: 0, stockQuantity: 0, inStock: false })
    ]);
    pdp.loadProduct('pdp-1');
    assert.equal(pdp.isOutOfStock(), true);
    assert.equal(pdp.isInventoryReady(), false);
    assert.equal(pdp.canAddToBag(), false);
    assert.equal(pdp.availabilityLabel(), 'Out of Stock');

    // Simulate cancelled order restoring stock above 0
    mockService.apiProducts.set([
      makeProduct({ id: 'pdp-1', stock: 1, stockQuantity: 1, inStock: true })
    ]);
    pdp.loadProduct('pdp-1');
    assert.equal(pdp.isOutOfStock(), false);
    assert.equal(pdp.canAddToBag(), true);

    const pdpHtml = fs.readFileSync(
      path.join(frontendRoot, 'src/app/pages/product-detail/product-detail.component.html'),
      'utf8'
    );
    assert.match(pdpHtml, /gallery-badge-oos[\s\S]*Out of Stock/);
    assert.match(pdpHtml, /class="btn-pdp-add-bag"[\s\S]*\[disabled\]="!canAddToBag\(\)"/);
    envInjector.destroy();
    parentEnv.destroy();
  });

  it('3. CartComponent refreshes stock on init, flags stock === 0 items as Out of Stock, caps qty increment at stock, and blocks checkout', async () => {
    const { JewelleryService } = await importTranspiledTs(
      path.join(frontendRoot, 'src/app/services/jewellery.service.ts')
    );
    const { CartComponent } = await importTranspiledTs(
      path.join(frontendRoot, 'src/app/pages/cart/cart.component.ts')
    );

    const oosItem: Product = makeProduct({
      id: 'cart-oos',
      title: 'OOS Ring',
      stock: 0,
      stockQuantity: 0,
      inStock: false
    });
    const cappedItem: Product = makeProduct({
      id: 'cart-cap',
      title: 'Cap Bangle',
      stock: 2,
      stockQuantity: 2,
      inStock: true
    });

    const mockService = createMockJewelleryService(
      [oosItem, cappedItem],
      [
        { product: oosItem, quantity: 1 },
        { product: cappedItem, quantity: 2 }
      ]
    );

    const parentEnv = Injector.create({ providers: [] }) as EnvironmentInjector;
    const envInjector = createEnvironmentInjector(
      [
        { provide: JewelleryService, useValue: mockService },
        { provide: Router, useValue: { navigate: async () => true } }
      ],
      parentEnv
    );

    const cart = runInInjectionContext(envInjector, () => new CartComponent());
    cart.ngOnInit();
    assert.equal(mockService.getRefreshCount(), 1);
    assert.equal(cart.hasOutOfStockItems(), true);
    assert.equal(cart.isItemOutOfStock(mockService.bagItems()[0]), true);
    assert.equal(cart.canIncreaseQty(mockService.bagItems()[0]), false);
    assert.equal(cart.canIncreaseQty(mockService.bagItems()[1]), false);
    assert.equal(cart.isAtStockLimit(mockService.bagItems()[1]), true);

    cart.proceedToCheckout();
    assert.match(cart.validationError() || '', /OOS Ring is out of stock/);

    const cartHtml = fs.readFileSync(
      path.join(frontendRoot, 'src/app/pages/cart/cart.component.html'),
      'utf8'
    );
    assert.match(cartHtml, /Out of Stock — please remove to proceed/);
    assert.match(cartHtml, /\[disabled\]="hasOutOfStockItems\(\) \|\| hasStockExceededItems\(\)"/);

    const checkoutHtml = fs.readFileSync(
      path.join(frontendRoot, 'src/app/pages/checkout/checkout.component.html'),
      'utf8'
    );
    assert.match(checkoutHtml, /isItemOutOfStock\(item\)[\s\S]*Out of Stock/);
    assert.match(checkoutHtml, /\[disabled\]="isSubmitting\(\) \|\| hasOutOfStockItems\(\) \|\| hasStockExceededItems\(\)"/);
  });
});
