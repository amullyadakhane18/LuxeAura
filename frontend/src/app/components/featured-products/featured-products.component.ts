import { Component, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router } from '@angular/router';
import { JewelleryService } from '../../services/jewellery.service';
import { Product } from '../../models/jewellery.model';
import { formatINR } from '../../models/order.model';
import { getProductStock, isOutOfStock as checkIsOutOfStock } from '../../services/cart-storage.utils';

@Component({
  selector: 'app-featured-products',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './featured-products.component.html',
  styleUrl: './featured-products.component.css'
})
export class FeaturedProductsComponent implements OnInit {
  readonly jewelleryService = inject(JewelleryService);
  private readonly router = inject(Router);

  readonly products = this.jewelleryService.featuredProducts;

  ngOnInit(): void {
    this.jewelleryService.refreshProducts();
    this.jewelleryService.loadEditorialProducts({
      silent: this.jewelleryService.editorialProducts().length > 0
    });
  }

  isOutOfStock(product: Product): boolean {
    return checkIsOutOfStock(product);
  }

  getStockStatusLabel(product: Product): string {
    if (this.isOutOfStock(product)) {
      return 'Out of Stock';
    }
    if (product.availability && product.availability !== 'In Stock') {
      return product.availability;
    }
    const stock = getProductStock(product);
    if (product.inventorySetupRequired || stock === null) {
      return 'Inventory Pending';
    }
    if (stock <= 3) {
      return `Only ${stock} Left`;
    }
    return `In Stock (${stock})`;
  }

  getEditorialTagLabel(product: Product): string {
    const customTag = typeof product.editorialTag === 'string' ? product.editorialTag.trim() : '';
    if (customTag) {
      return customTag;
    }
    if (product.badge) {
      return `EDITORIAL · ${product.badge}`;
    }
    return 'EDITORIAL CHOICE · PIÈCE UNIQUE';
  }

  formatProductPrice(product: Product): string {
    if (product.formattedPrice) {
      return product.formattedPrice;
    }
    return formatINR(Number(product.priceINR || 0));
  }

  openProductDetails(product: Product) {
    this.jewelleryService.openProductModal(product);
  }

  navigateToProduct(product: Product, event?: Event) {
    if (event) {
      event.stopPropagation();
    }
    this.router.navigate(['/product', product.id]).then(() => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  toggleCurate(product: Product, event: Event) {
    event.stopPropagation();
    this.jewelleryService.toggleCurated(product.title);
  }

  isCurated(product: Product): boolean {
    return this.jewelleryService.isCurated(product.title);
  }

  openAppointment(event?: Event) {
    if (event) {
      event.stopPropagation();
    }
    this.jewelleryService.openAppointmentModal();
  }
}
