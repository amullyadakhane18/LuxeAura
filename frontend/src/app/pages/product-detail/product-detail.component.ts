import { Component, inject, signal, computed, effect, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterModule, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { JewelleryService } from '../../services/jewellery.service';
import { Product } from '../../models/jewellery.model';
import { ProductCardComponent } from '../../components/product-card/product-card.component';
import { getProductStock, isOutOfStock as checkIsOutOfStock } from '../../services/cart-storage.utils';

@Component({
  selector: 'app-product-detail',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, ProductCardComponent],
  templateUrl: './product-detail.component.html',
  styleUrl: './product-detail.component.css'
})
export class ProductDetailComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly jewelleryService = inject(JewelleryService);

  readonly isLoading = signal<boolean>(true);
  readonly notFound = signal<boolean>(false);
  readonly product = signal<Product | null>(null);
  readonly selectedImage = signal<string>('');
  readonly selectedSize = signal<string>('');
  readonly quantity = signal<number>(1);
  readonly activeTab = signal<'specs' | 'hallmark' | 'shipping' | 'care'>('specs');

  readonly isOutOfStock = computed<boolean>(() => {
    const p = this.product();
    if (!p) return false;
    return checkIsOutOfStock(p);
  });

  readonly liveStock = computed<number | null>(() => {
    const p = this.product();
    return p ? getProductStock(p) : null;
  });

  readonly isInventoryReady = computed<boolean>(() => {
    const p = this.product();
    if (!p) return false;
    if (checkIsOutOfStock(p)) return false;
    if (p.availability && p.availability !== 'In Stock') return false;
    const stock = getProductStock(p);
    if (p.inventorySetupRequired || stock === null) {
      return false;
    }
    return stock > 0;
  });

  readonly existingInBagQty = computed<number>(() => {
    const p = this.product();
    if (!p) return 0;
    return this.jewelleryService
      .bagItems()
      .filter(item => item.product.id === p.id)
      .reduce((sum, item) => sum + item.quantity, 0);
  });

  readonly remainingStockToAdd = computed<number>(() => {
    if (!this.isInventoryReady()) return 0;
    const stock = this.liveStock();
    if (stock === null || stock <= 0) return 0;
    return Math.max(0, Math.min(20, stock) - this.existingInBagQty());
  });

  readonly maxPurchasableQty = computed<number>(() => {
    if (!this.isInventoryReady()) return 1;
    return Math.max(1, this.remainingStockToAdd());
  });

  readonly canAddToBag = computed<boolean>(() => {
    return this.isInventoryReady() && this.remainingStockToAdd() > 0;
  });

  readonly availabilityLabel = computed<string>(() => {
    const p = this.product();
    if (!p) return '';
    if (checkIsOutOfStock(p)) return 'Out of Stock';
    if (p.availability && p.availability !== 'In Stock') return p.availability;
    const stock = getProductStock(p);
    if (p.inventorySetupRequired || stock === null) {
      return 'Inventory Setup Pending';
    }
    if (stock <= 0) return 'Out of Stock';
    if (stock <= 3) return `Only ${stock} Left`;
    return `In Stock (${stock} available)`;
  });

  readonly sizeSelectorLabel = computed<string>(() => {
    const slug = this.product()?.categorySlug;
    switch (slug) {
      case 'earrings':
        return 'Select Earring Fastening / Closure:';
      case 'rings':
        return 'Select Ring Size:';
      case 'bangles':
        return 'Select Bangle Size:';
      case 'bracelets':
        return 'Select Bracelet Size:';
      default:
        return 'Select Chain Length / Fit:';
    }
  });

  readonly isWishlisted = computed<boolean>(() => {
    const p = this.product();
    return p ? this.jewelleryService.isCurated(p.title) : false;
  });

  readonly relatedProducts = computed<Product[]>(() => {
    const p = this.product();
    return p ? this.jewelleryService.getRelatedProductsFor(p) : [];
  });

  readonly galleryImages = computed<string[]>(() => {
    const p = this.product();
    if (!p) return [];
    if (p.gallery && p.gallery.length > 0) return p.gallery;
    const list = [p.image];
    if (p.secondaryImage && p.secondaryImage !== p.image) {
      list.push(p.secondaryImage);
    }
    return list;
  });

  constructor() {
    effect(() => {
      const current = this.product();
      const catalog = this.jewelleryService.apiProducts();
      if (!current || catalog.length === 0) return;
      const fresh = catalog.find(item => item.id === current.id);
      if (fresh && fresh !== current) {
        this.product.set(fresh);
        this.clampSelectedQty();
      }
    });
  }

  ngOnInit(): void {
    this.route.paramMap.subscribe(params => {
      const id = params.get('id');
      if (id) {
        this.loadProduct(id);
      } else {
        this.notFound.set(true);
        this.product.set(null);
      }
    });
  }

  loadProduct(id: string): void {
    const cached = this.jewelleryService.getProductById(id);
    if (cached) {
      this.isLoading.set(false);
      this.applyLoadedProduct(cached);
    } else {
      this.isLoading.set(true);
      this.notFound.set(false);
      this.product.set(null);
    }

    // Always fetch live product stock from server to avoid stale cache
    this.jewelleryService.fetchProductById(id).subscribe((found) => {
      this.isLoading.set(false);
      if (found) {
        if (!cached) {
          this.applyLoadedProduct(found);
        } else {
          this.notFound.set(false);
          this.product.set(found);
          this.clampSelectedQty();
        }
      } else if (!cached) {
        this.notFound.set(true);
        this.product.set(null);
        this.selectedImage.set('');
        this.selectedSize.set('');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  }

  private clampSelectedQty(): void {
    const maxAllowed = this.maxPurchasableQty();
    this.quantity.update(q => Math.min(Math.max(1, q), maxAllowed));
  }

  private applyLoadedProduct(found: Product): void {
    this.notFound.set(false);
    this.product.set(found);
    this.selectedImage.set(found.image);
    this.quantity.set(1);
    if (found.availableSizes && found.availableSizes.length > 0) {
      this.selectedSize.set(found.availableSizes[0]);
    } else {
      this.selectedSize.set('');
    }
    this.activeTab.set('specs');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  navigateToCollections(): void {
    this.router.navigate(['/collections']);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  setImage(img: string): void {
    this.selectedImage.set(img);
  }

  incrementQty(): void {
    if (!this.canAddToBag()) return;
    const maxAllowed = this.maxPurchasableQty();
    this.quantity.update(q => (q < maxAllowed ? q + 1 : maxAllowed));
  }

  decrementQty(): void {
    if (!this.canAddToBag()) return;
    this.quantity.update(q => (q > 1 ? q - 1 : 1));
  }

  toggleWishlist(): void {
    const p = this.product();
    if (p) {
      this.jewelleryService.toggleCurated(p.title);
    }
  }

  addToBag(): void {
    const p = this.product();
    if (p && this.canAddToBag()) {
      this.jewelleryService.addToBag(p, this.quantity(), this.selectedSize() || undefined);
      this.clampSelectedQty();
    }
  }

  getCategoryRoute(p: Product): string[] {
    const slug = p.categorySlug;
    if (slug === 'bracelets' || slug === 'bangles' || slug === 'pendants') {
      return ['/collection', slug];
    }
    if (slug === 'earrings' || slug === 'necklaces' || slug === 'rings') {
      return ['/jewellery', slug];
    }
    if (p.materialCategory) {
      return ['/jewellery', p.materialCategory];
    }
    return ['/collections'];
  }

  openAppointmentModal(): void {
    this.jewelleryService.openAppointmentModal();
  }

  setTab(tab: 'specs' | 'hallmark' | 'shipping' | 'care'): void {
    this.activeTab.set(tab);
  }
}
