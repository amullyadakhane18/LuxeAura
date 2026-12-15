import { Component, OnInit, inject, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router } from '@angular/router';
import { JewelleryService, BagItem } from '../../services/jewellery.service';
import { Product } from '../../models/jewellery.model';
import { formatINR } from '../../models/order.model';
import { getProductStock, isOutOfStock as checkIsOutOfStock } from '../../services/cart-storage.utils';

@Component({
  selector: 'app-cart',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './cart.component.html',
  styleUrl: './cart.component.css'
})
export class CartComponent implements OnInit {
  private readonly jewelleryService = inject(JewelleryService);
  private readonly router = inject(Router);

  readonly bagItems = this.jewelleryService.bagItems;
  readonly validationError = signal<string | null>(null);

  readonly bagCount = computed<number>(() => {
    return this.bagItems().reduce((acc, item) => acc + item.quantity, 0);
  });

  readonly subtotalINR = computed<number>(() => {
    return this.jewelleryService.bagSubtotalINR;
  });

  readonly formattedSubtotal = computed<string>(() => {
    return formatINR(this.subtotalINR());
  });

  // 3% GST included in price per Indian gold jewel regulations
  readonly estimatedGst = computed<string>(() => {
    const total = this.subtotalINR();
    const gstPortion = Math.round(total * 0.03);
    return formatINR(gstPortion);
  });

  readonly hasOutOfStockItems = computed<boolean>(() => {
    return this.bagItems().some(item => this.isItemOutOfStock(item));
  });

  readonly hasStockExceededItems = computed<boolean>(() => {
    const totals = new Map<string, { qty: number; stock: number | null }>();
    for (const item of this.bagItems()) {
      const stock = this.getLiveStock(item);
      const entry = totals.get(item.product.id) || { qty: 0, stock };
      entry.qty += item.quantity;
      totals.set(item.product.id, entry);
    }
    for (const entry of totals.values()) {
      if (typeof entry.stock === 'number' && entry.stock > 0 && entry.qty > entry.stock) {
        return true;
      }
    }
    return false;
  });

  ngOnInit(): void {
    this.jewelleryService.refreshProducts();
  }

  getLiveProduct(item: BagItem): Product {
    return this.jewelleryService.getProductById(item.product.id) || item.product;
  }

  getLiveStock(item: BagItem): number | null {
    return getProductStock(this.getLiveProduct(item));
  }

  getMaxStock(item: BagItem): number {
    const prod = this.getLiveProduct(item);
    const liveStock = getProductStock(prod);
    if (
      checkIsOutOfStock(prod) ||
      (prod.availability && prod.availability !== 'In Stock') ||
      prod.inventorySetupRequired
    ) {
      return 0;
    }
    if (typeof liveStock === 'number') {
      return liveStock <= 0 ? 0 : Math.min(20, liveStock);
    }
    return 20;
  }

  isItemOutOfStock(item: BagItem): boolean {
    const prod = this.getLiveProduct(item);
    return (
      checkIsOutOfStock(prod) ||
      (!!prod.availability && prod.availability !== 'In Stock')
    );
  }

  getTotalQtyForProduct(productId: string): number {
    return this.bagItems()
      .filter(i => i.product.id === productId)
      .reduce((sum, i) => sum + i.quantity, 0);
  }

  canIncreaseQty(item: BagItem): boolean {
    if (this.isItemOutOfStock(item)) return false;
    const maxStock = this.getMaxStock(item);
    return maxStock > 0 && this.getTotalQtyForProduct(item.product.id) < maxStock;
  }

  isAtStockLimit(item: BagItem): boolean {
    const liveStock = this.getLiveStock(item);
    return (
      typeof liveStock === 'number' &&
      liveStock > 0 &&
      this.getTotalQtyForProduct(item.product.id) >= Math.min(20, liveStock)
    );
  }

  increaseQty(item: BagItem): void {
    if (!this.canIncreaseQty(item)) return;
    this.jewelleryService.updateBagItemQuantity(item.product.id, item.selectedSize, 1);
  }

  decreaseQty(item: BagItem): void {
    this.jewelleryService.updateBagItemQuantity(item.product.id, item.selectedSize, -1);
  }

  removeItem(item: BagItem): void {
    this.jewelleryService.removeFromBag(item.product.id, item.selectedSize);
    if (!this.hasOutOfStockItems() && !this.hasStockExceededItems()) {
      this.validationError.set(null);
    }
  }

  clearCart(): void {
    this.jewelleryService.clearBag();
    this.validationError.set(null);
  }

  viewProduct(id: string): void {
    this.router.navigate(['/product', id]).then(() => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  proceedToCheckout(): void {
    if (this.bagItems().length === 0) {
      this.validationError.set('Your shopping bag is empty.');
      return;
    }

    const totalByProduct = new Map<
      string,
      { title: string; qty: number; stock: number | null; outOfStock: boolean; unavailable: boolean }
    >();
    for (const item of this.bagItems()) {
      const prod = this.getLiveProduct(item);
      const entry = totalByProduct.get(prod.id) || {
        title: prod.title,
        qty: 0,
        stock: getProductStock(prod),
        outOfStock: checkIsOutOfStock(prod),
        unavailable: !!prod.availability && prod.availability !== 'In Stock'
      };
      entry.qty += item.quantity;
      totalByProduct.set(prod.id, entry);
    }

    const stockIssues: string[] = [];
    for (const info of totalByProduct.values()) {
      if (info.outOfStock) {
        stockIssues.push(`${info.title} is out of stock — please remove it to proceed`);
      } else if (info.unavailable) {
        stockIssues.push(`${info.title} is currently unavailable`);
      } else if (typeof info.stock === 'number' && info.qty > info.stock) {
        stockIssues.push(`${info.title} has only ${info.stock} available (in bag: ${info.qty})`);
      }
    }

    if (stockIssues.length > 0) {
      this.validationError.set(stockIssues.join('; ') + '.');
      return;
    }

    const check = this.jewelleryService.validateBagAgainstCatalog();
    if (!check.valid) {
      this.validationError.set(
        `Removed unavailable creation(s): ${check.removedTitles.join(', ')}. Please review your bag before proceeding.`
      );
      return;
    }

    this.validationError.set(null);
    this.router.navigate(['/checkout']);
  }
}
