import { Component, Input, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router } from '@angular/router';
import { Product } from '../../models/jewellery.model';
import { JewelleryService } from '../../services/jewellery.service';
import { getProductStock, isOutOfStock as checkIsOutOfStock } from '../../services/cart-storage.utils';

@Component({
  selector: 'app-product-card',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './product-card.component.html',
  styleUrl: './product-card.component.css'
})
export class ProductCardComponent {
  @Input({ required: true }) product!: Product;
  @Input() showSubcategory = true;

  private readonly jewelleryService = inject(JewelleryService);
  private readonly router = inject(Router);

  get liveProduct(): Product {
    return this.jewelleryService.getProductById(this.product.id) || this.product;
  }

  get liveStock(): number | null {
    return getProductStock(this.liveProduct);
  }

  get isOutOfStock(): boolean {
    return checkIsOutOfStock(this.liveProduct);
  }

  get isUnavailable(): boolean {
    const p = this.liveProduct;
    return (
      this.isOutOfStock ||
      (!!p.availability && p.availability !== 'In Stock') ||
      !!p.inventorySetupRequired ||
      this.liveStock === null
    );
  }

  get isMaxStockInBag(): boolean {
    const stock = this.liveStock;
    if (this.isUnavailable || stock === null || stock <= 0) {
      return false;
    }
    const maxAllowed = Math.min(20, stock);
    const inBag = this.jewelleryService
      .bagItems()
      .filter(item => item.product.id === this.liveProduct.id)
      .reduce((sum, item) => sum + item.quantity, 0);
    return inBag >= maxAllowed;
  }

  get availabilityText(): string {
    const p = this.liveProduct;
    if (this.isOutOfStock) return 'Out of Stock';
    if (p.availability && p.availability !== 'In Stock') {
      return p.availability;
    }
    if (p.inventorySetupRequired || this.liveStock === null) {
      return 'Inventory Pending';
    }
    if (this.liveStock <= 3) {
      return `Only ${this.liveStock} Left`;
    }
    return 'In Stock';
  }

  isWishlisted(): boolean {
    return this.jewelleryService.isCurated(this.liveProduct.title);
  }

  toggleWishlist(event: Event): void {
    event.stopPropagation();
    event.preventDefault();
    this.jewelleryService.toggleCurated(this.liveProduct.title);
  }

  addToBag(event: Event): void {
    event.stopPropagation();
    event.preventDefault();
    if (this.isUnavailable || this.isMaxStockInBag) {
      return;
    }
    const p = this.liveProduct;
    if (p.availableSizes && p.availableSizes.length > 1) {
      this.openProductDetail();
      return;
    }
    const defaultSize =
      p.availableSizes && p.availableSizes.length === 1
        ? p.availableSizes[0]
        : undefined;
    this.jewelleryService.addToBag(p, 1, defaultSize);
  }

  openProductDetail(): void {
    this.router.navigate(['/product', this.product.id]).then(() => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }
}
