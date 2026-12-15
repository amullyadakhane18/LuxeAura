import { Component, inject, computed, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router } from '@angular/router';
import { JewelleryService } from '../../services/jewellery.service';
import { ProductCardComponent } from '../../components/product-card/product-card.component';
import { Product } from '../../models/jewellery.model';
import { isProductAvailableForCart } from '../../services/cart-storage.utils';

@Component({
  selector: 'app-wishlist',
  standalone: true,
  imports: [CommonModule, RouterModule, ProductCardComponent],
  templateUrl: './wishlist.component.html',
  styleUrl: './wishlist.component.css'
})
export class WishlistComponent implements OnInit {
  private readonly jewelleryService = inject(JewelleryService);
  private readonly router = inject(Router);

  readonly wishlistProducts = computed<Product[]>(() => {
    return this.jewelleryService.getWishlistProducts();
  });

  readonly wishlistCount = computed<number>(() => {
    return this.wishlistProducts().length;
  });

  readonly hasAvailableWishlistItems = computed<boolean>(() => {
    return this.wishlistProducts().some(p => isProductAvailableForCart(p));
  });

  ngOnInit(): void {
    this.jewelleryService.refreshProducts();
  }

  addAllToBag(): void {
    const products = this.wishlistProducts().filter(p => isProductAvailableForCart(p));
    products.forEach(p => {
      this.jewelleryService.addToBag(p, 1);
    });
  }

  clearWishlist(): void {
    this.jewelleryService.clearWishlist();
  }

  openAppointmentModal(): void {
    this.jewelleryService.openAppointmentModal();
  }
}
