import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Product } from '../../../../../models/jewellery.model';
import { isOutOfStock as checkIsOutOfStock, isProductAvailableForCart } from '../../../../../services/cart-storage.utils';
import { InrCurrencyPipe } from '../../../../../shared/pipes/inr-currency.pipe';

@Component({
  selector: 'app-account-wishlist',
  standalone: true,
  imports: [CommonModule, RouterModule, InrCurrencyPipe],
  templateUrl: './account-wishlist.component.html',
  styleUrls: ['../account-sections.css', './account-wishlist.component.css']
})
export class AccountWishlistComponent {
  @Input() products: Product[] = [];

  @Output() viewProduct = new EventEmitter<Product>();
  @Output() moveToBag = new EventEmitter<Product>();
  @Output() removeItem = new EventEmitter<Product>();

  isOutOfStock(product: Product): boolean {
    return checkIsOutOfStock(product);
  }

  canMoveToBag(product: Product): boolean {
    return isProductAvailableForCart(product);
  }

  getAvailabilityLabel(product: Product): string {
    if (this.isOutOfStock(product)) return 'Out of Stock';
    if (product.availability && product.availability !== 'In Stock') return product.availability;
    if (product.inventorySetupRequired) return 'Inventory Pending';
    return 'In Stock';
  }
}
