import { Component, EventEmitter, Input, Output, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { CustomerUser } from '../../../models/auth.model';
import {
  AccountActivityItem,
  AccountSection,
  CustomerAddress,
  CustomerOrder
} from '../../../models/account.model';
import { Product } from '../../../../../models/jewellery.model';
import { InrCurrencyPipe } from '../../../../../shared/pipes/inr-currency.pipe';

@Component({
  selector: 'app-account-overview',
  standalone: true,
  imports: [CommonModule, RouterModule, InrCurrencyPipe],
  templateUrl: './account-overview.component.html',
  styleUrls: ['../account-sections.css', './account-overview.component.css']
})
export class AccountOverviewComponent {
  @Input() profile: CustomerUser | null = null;
  @Input() firstName = 'Guest';
  @Input() memberSince = 'LuxeAura Clientele';
  @Input() orderCount = 0;
  @Input() wishlistCount = 0;
  @Input() addressCount = 0;
  @Input() recentOrders: CustomerOrder[] = [];
  @Input() wishlistProducts: Product[] = [];
  @Input() defaultAddress: CustomerAddress | null = null;
  @Input() activities: AccountActivityItem[] = [];

  @Output() navigate = new EventEmitter<AccountSection>();
  @Output() quickEditProfile = new EventEmitter<void>();
  @Output() inspectOrder = new EventEmitter<CustomerOrder>();
  @Output() viewProduct = new EventEmitter<Product>();
  @Output() moveToBag = new EventEmitter<Product>();

  readonly greeting = computed<string>(() => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good Morning';
    if (hour < 17) return 'Good Afternoon';
    return 'Good Evening';
  });

  get previewWishlist(): Product[] {
    return this.wishlistProducts.slice(0, 3);
  }

  get recentActivities(): AccountActivityItem[] {
    return this.activities.slice(0, 4);
  }
}
