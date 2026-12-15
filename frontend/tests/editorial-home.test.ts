import '@angular/compiler';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { HttpClient } from '@angular/common/http';
import {
  EnvironmentInjector,
  Injector,
  createEnvironmentInjector,
  runInInjectionContext,
  signal,
  ɵChangeDetectionScheduler,
  ɵEffectScheduler
} from '@angular/core';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import type { Product } from '../src/app/models/jewellery.model.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');
const dataUrlCache = new Map<string, Promise<string>>();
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

async function importTranspiledTs(absPath: string): Promise<Record<string, any>> {
  const normalized = path.normalize(absPath);
  const cached = moduleCache.get(normalized);
  if (cached) return cached;

  const promise = (async () => {
    const dataUrl = await buildTranspiledDataUrl(normalized);
    return import(dataUrl);
  })();

  moduleCache.set(normalized, promise);
  return promise;
}

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'NECK-01',
    title: 'Royal Kundan Editorial Choker',
    category: 'Necklaces',
    priceINR: 165000,
    formattedPrice: '₹1,65,000',
    material: '22K Gold',
    gemstone: 'Zambian Emerald',
    karat: '22K',
    image: 'https://example.com/choker.jpg',
    description: 'Handcrafted heirloom choker.',
    availability: 'In Stock',
    stock: 4,
    stockQuantity: 4,
    inStock: true,
    isActive: true,
    isEditorial: true,
    ...overrides
  };
}

describe('Home Editorial Integration (JewelleryService & FeaturedProductsComponent)', () => {
  it('1. JewelleryService fetches ?isEditorial=true and falls back gracefully when none are marked', async () => {
    const { JewelleryService } = await importTranspiledTs(
      path.join(frontendRoot, 'src/app/services/jewellery.service.ts')
    );
    const { AuthService } = await importTranspiledTs(
      path.join(frontendRoot, 'src/app/core/services/auth.service.ts')
    );

    const requestedUrls: string[] = [];
    let editorialResponse: Product[] = [makeProduct({ id: 'RING-05', editorialTag: "Editor's Pick" })];
    const latestFallback: Product[] = [makeProduct({ id: 'EARR-02', isEditorial: false })];

    const mockHttp = {
      get: (url: string) => {
        requestedUrls.push(url);
        if (url.includes('isEditorial=true')) {
          return of({ success: true, products: editorialResponse });
        }
        if (url.includes('sort=newest')) {
          return of({ success: true, products: latestFallback });
        }
        if (url.includes('/api/categories')) {
          return of({ success: true, count: 0, categories: [] });
        }
        return of({ success: true, totalProducts: 1, products: latestFallback });
      }
    };

    const mockAuth = {
      isLoggedIn: signal(false),
      currentUser: signal(null)
    };

    const parentEnv = Injector.create({ providers: [] }) as EnvironmentInjector;
    const envInjector = createEnvironmentInjector(
      [
        { provide: HttpClient, useValue: mockHttp },
        { provide: AuthService, useValue: mockAuth },
        { provide: ɵChangeDetectionScheduler, useValue: { notify: () => {} } },
        { provide: ɵEffectScheduler, useValue: { add: () => {}, remove: () => {}, schedule: () => {}, flush: () => {} } }
      ],
      parentEnv
    );

    const service = runInInjectionContext(envInjector, () => new JewelleryService());

    assert.equal(requestedUrls.some((u) => u.includes('isEditorial=true')), true);
    assert.equal(service.editorialProducts().length, 1);
    assert.equal(service.editorialProducts()[0].id, 'RING-05');
    assert.equal(service.isEditorialFallback(), false);

    // When backend returns 0 editorial products, gracefully fall back to latest products
    editorialResponse = [];
    service.loadEditorialProducts();
    assert.equal(service.editorialProducts().length, 1);
    assert.equal(service.editorialProducts()[0].id, 'EARR-02');
    assert.equal(service.isEditorialFallback(), true);
  });

  it('2. FeaturedProductsComponent loads editorial products and formats sequential ID, price, tag, and stock status', async () => {
    const { JewelleryService } = await importTranspiledTs(
      path.join(frontendRoot, 'src/app/services/jewellery.service.ts')
    );
    const { FeaturedProductsComponent } = await importTranspiledTs(
      path.join(frontendRoot, 'src/app/components/featured-products/featured-products.component.ts')
    );

    let editorialLoadedCount = 0;
    const editorialList = signal<Product[]>([
      makeProduct({ id: 'NECK-07', stock: 5, stockQuantity: 5, editorialTag: "Editor's Pick" }),
      makeProduct({ id: 'EARR-04', stock: 0, stockQuantity: 0, inStock: false, editorialTag: '' }),
      makeProduct({ id: 'RING-09', stock: 2, stockQuantity: 2, inStock: true, badge: 'Limited Edition' })
    ]);

    const mockService = {
      featuredProducts: editorialList,
      editorialProducts: editorialList,
      isEditorialLoading: signal(false),
      editorialError: signal<string | null>(null),
      refreshProducts: () => {},
      loadEditorialProducts: () => {
        editorialLoadedCount += 1;
      },
      openProductModal: () => {},
      openAppointmentModal: () => {},
      toggleCurated: () => {},
      isCurated: () => false
    };

    const parentEnv = Injector.create({ providers: [] }) as EnvironmentInjector;
    const envInjector = createEnvironmentInjector(
      [
        { provide: JewelleryService, useValue: mockService },
        { provide: Router, useValue: { navigate: async () => true } }
      ],
      parentEnv
    );

    const comp = runInInjectionContext(envInjector, () => new FeaturedProductsComponent());
    comp.ngOnInit();

    assert.equal(editorialLoadedCount, 1);
    assert.equal(comp.products().length, 3);
    assert.equal(comp.getStockStatusLabel(editorialList()[0]), 'In Stock (5)');
    assert.equal(comp.getStockStatusLabel(editorialList()[1]), 'Out of Stock');
    assert.equal(comp.getStockStatusLabel(editorialList()[2]), 'Only 2 Left');
    assert.equal(comp.getEditorialTagLabel(editorialList()[0]), "Editor's Pick");
    assert.equal(comp.getEditorialTagLabel(editorialList()[2]), 'EDITORIAL · Limited Edition');
    assert.equal(comp.formatProductPrice(editorialList()[0]), '₹1,65,000');
  });

  it('3. Admin & Home templates include required isEditorial controls, badges, and sequential ID / stock displays', () => {
    const productFormHtml = fs.readFileSync(
      path.join(frontendRoot, 'src/app/admin/products/product-form/product-form.component.html'),
      'utf8'
    );
    const productListHtml = fs.readFileSync(
      path.join(frontendRoot, 'src/app/admin/products/product-list/product-list.component.html'),
      'utf8'
    );
    const featuredHtml = fs.readFileSync(
      path.join(frontendRoot, 'src/app/components/featured-products/featured-products.component.html'),
      'utf8'
    );

    assert.match(productFormHtml, /Show on Home Page \(Editorial Section\)/);
    assert.match(productFormHtml, /formControlName="isEditorial"/);
    assert.match(productListHtml, /isEditorialProduct\(prod\)/);
    assert.match(productListHtml, /Editorial/);
    assert.match(featuredHtml, /products\(\)\[0\]\.id/);
    assert.match(featuredHtml, /getStockStatusLabel\(products\(\)\[0\]\)/);
    assert.match(featuredHtml, /products\(\)\.slice\(5\)/);
  });
});
