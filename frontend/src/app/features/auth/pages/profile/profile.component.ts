import {
  Component,
  ElementRef,
  OnInit,
  ViewChild,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { AuthService } from '../../../../core/services/auth.service';
import { CustomerUser } from '../../models/auth.model';
import {
  AccountSection,
  CustomerAddress,
  CustomerOrder
} from '../../models/account.model';
import { CustomerAccountService } from '../../services/customer-account.service';
import { JewelleryService } from '../../../../services/jewellery.service';
import { OrderService } from '../../../../services/order.service';
import { Order, isCustomerVisibleOrder } from '../../../../models/order.model';
import { Product } from '../../../../models/jewellery.model';

import { AccountOverviewComponent } from './sections/account-overview.component';
import { AccountProfileComponent } from './sections/account-profile.component';
import { AccountAddressesComponent } from './sections/account-addresses.component';
import { AccountOrdersComponent } from './sections/account-orders.component';
import { AccountWishlistComponent } from './sections/account-wishlist.component';
import { AccountCollectionComponent } from './sections/account-collection.component';
import { AccountPaymentsComponent } from './sections/account-payments.component';
import { AccountNotificationsComponent } from './sections/account-notifications.component';
import { AccountSecurityComponent } from './sections/account-security.component';
import { AccountSupportComponent } from './sections/account-support.component';

interface ConfirmDialogState {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  isDestructive: boolean;
  onConfirm: () => void;
}

export interface NavItemConfig {
  id: AccountSection;
  label: string;
  badge?: () => number | null;
}

export interface NavGroupConfig {
  title: string;
  items: NavItemConfig[];
}

const VALID_SECTIONS: AccountSection[] = [
  'overview',
  'profile',
  'addresses',
  'orders',
  'wishlist',
  'collection',
  'payments',
  'notifications',
  'security',
  'support'
];

@Component({
  selector: 'app-customer-profile',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    AccountOverviewComponent,
    AccountProfileComponent,
    AccountAddressesComponent,
    AccountOrdersComponent,
    AccountWishlistComponent,
    AccountCollectionComponent,
    AccountPaymentsComponent,
    AccountNotificationsComponent,
    AccountSecurityComponent,
    AccountSupportComponent
  ],
  templateUrl: './profile.component.html',
  styleUrl: './profile.component.css'
})
export class CustomerProfileComponent implements OnInit {
  private readonly authService = inject(AuthService);
  private readonly accountService = inject(CustomerAccountService);
  private readonly jewelleryService = inject(JewelleryService);
  private readonly orderService = inject(OrderService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  @ViewChild('confirmDialog') confirmDialogRef?: ElementRef<HTMLDialogElement>;

  readonly profile = signal<CustomerUser | null>(this.authService.currentUser());
  readonly isLoading = signal<boolean>(true);
  readonly errorMessage = signal<string | null>(null);

  readonly activeSection = signal<AccountSection>('overview');
  readonly isMobileNavOpen = signal<boolean>(false);
  readonly openProfileInEdit = signal<boolean>(false);
  readonly confirmState = signal<ConfirmDialogState | null>(null);

  readonly addresses = this.accountService.addresses;
  readonly defaultAddress = this.accountService.defaultAddress;
  readonly addressCount = this.accountService.addressCount;
  readonly orders = this.accountService.orders;
  readonly orderCount = this.accountService.orderCount;
  readonly recentOrders = computed<CustomerOrder[]>(() => this.orders().slice(0, 3));
  readonly notificationPreferences = this.accountService.notificationPreferences;
  readonly activities = this.accountService.activities;
  readonly toasts = this.accountService.toasts;

  readonly wishlistProducts = computed<Product[]>(() =>
    this.jewelleryService.getWishlistProducts()
  );
  readonly wishlistCount = computed<number>(() => this.wishlistProducts().length);

  readonly firstName = computed<string>(() => {
    const name = this.profile()?.name?.trim();
    if (!name) return 'Guest';
    return name.split(/\s+/)[0];
  });

  readonly initials = computed<string>(() => {
    const name = this.profile()?.name?.trim();
    if (!name) return 'LA';
    const parts = name.split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  });

  readonly memberSince = computed<string>(() => {
    const createdAt = this.profile()?.createdAt;
    if (!createdAt) return 'LuxeAura Clientele';
    const date = new Date(createdAt);
    if (Number.isNaN(date.getTime())) return 'LuxeAura Clientele';
    return date.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  });

  readonly navGroups: NavGroupConfig[] = [
    {
      title: 'Atelier',
      items: [
        { id: 'overview', label: 'Overview' },
        { id: 'profile', label: 'My Profile' },
        { id: 'addresses', label: 'My Addresses', badge: () => this.addressCount() || null }
      ]
    },
    {
      title: 'Acquisitions',
      items: [
        { id: 'orders', label: 'My Orders', badge: () => this.orderCount() || null },
        { id: 'wishlist', label: 'My Wishlist', badge: () => this.wishlistCount() || null },
        { id: 'collection', label: 'My Jewellery Collection' }
      ]
    },
    {
      title: 'Privilège & Ledger',
      items: [
        { id: 'payments', label: 'Payment & Refunds' }
      ]
    },
    {
      title: 'Preferences & Care',
      items: [
        { id: 'notifications', label: 'Notifications' },
        { id: 'security', label: 'Account Security' },
        { id: 'support', label: 'Help & Support' }
      ]
    }
  ];

  ngOnInit(): void {
    const sectionParam = this.route.snapshot.queryParamMap.get('section') as AccountSection | null;
    if (sectionParam && VALID_SECTIONS.includes(sectionParam)) {
      this.activeSection.set(sectionParam);
    }
    this.loadProfile();
    this.loadMyOrders();
  }

  private loadMyOrders(): void {
    this.orderService.getMyOrders().subscribe({
      next: (res) => {
        const mapped: CustomerOrder[] = (res.orders || [])
          .filter(isCustomerVisibleOrder)
          .map((ord: Order) => ({
          id: ord._id,
          orderNumber: ord.orderNumber,
          createdAt: ord.createdAt,
          items: ord.items.map((item) => ({
            productId: item.productId,
            title: item.productName,
            image: item.productImage,
            priceINR: item.unitPrice,
            quantity: item.quantity
          })),
          totalAmountINR: ord.totalAmount,
          paymentStatus: ord.paymentStatus === 'Failed' ? 'Pending' : ord.paymentStatus,
          paymentMethod: ord.paymentMethod,
          orderStatus: ord.orderStatus,
          trackingNumber: ord.tracking?.trackingId || ord.tracking?.trackingNumber || undefined,
          courierName: ord.tracking?.courierName || undefined,
          estimatedDelivery: ord.tracking?.estimatedDelivery || undefined,
          shippingAddress: ord.shippingAddress
            ? `${ord.shippingAddress.address}, ${ord.shippingAddress.city}, ${ord.shippingAddress.state} ${ord.shippingAddress.pincode}`
            : undefined
        }));
        this.accountService.orders.set(mapped);
      },
      error: () => {
        // Leave orders empty if fetch fails; dedicated /orders page handles error UI
      }
    });
  }

  loadProfile(): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    this.authService.getProfile().subscribe({
      next: (user) => {
        this.profile.set(user);
        this.isLoading.set(false);
      },
      error: (err) => {
        this.isLoading.set(false);
        this.errorMessage.set(
          this.authService.extractErrorMessage(err, 'Unable to verify your customer profile.')
        );
      }
    });
  }

  selectSection(section: AccountSection, editProfile: boolean = false): void {
    this.openProfileInEdit.set(section === 'profile' && editProfile);
    this.activeSection.set(section);
    this.isMobileNavOpen.set(false);

    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { section },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });

    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  getSectionTitle(): string {
    const map: Record<AccountSection, string> = {
      overview: 'Account Overview',
      profile: 'My Profile',
      addresses: 'My Addresses',
      orders: 'My Orders',
      wishlist: 'My Wishlist',
      collection: 'My Jewellery Collection',
      payments: 'Payment & Refunds',
      notifications: 'Notifications',
      security: 'Account Security',
      support: 'Help & Support'
    };
    return map[this.activeSection()];
  }

  toggleMobileNav(): void {
    this.isMobileNavOpen.update((v) => !v);
  }

  closeMobileNav(): void {
    this.isMobileNavOpen.set(false);
  }

  confirmDeleteAddress(address: CustomerAddress): void {
    this.openConfirmDialog({
      title: 'Remove Saved Address',
      message: `Remove "${address.addressType} — ${address.houseFlat}, ${address.city}" from your saved addresses?`,
      confirmLabel: 'Remove Address',
      cancelLabel: 'Keep Address',
      isDestructive: true,
      onConfirm: () => {
        this.accountService.deleteAddress(address.id);
        this.accountService.showToast('Address removed.', 'success');
      }
    });
  }

  viewProductDetail(product: Product): void {
    this.router.navigate(['/product', product.id]).then(() => {
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  }

  moveWishlistItemToCart(product: Product): void {
    const moved = this.jewelleryService.moveToBagFromWishlist(product);
    if (moved) {
      this.accountService.showToast(`"${product.title}" moved to your shopping bag.`, 'success');
    } else {
      this.accountService.showToast(`"${product.title}" is currently out of stock.`, 'error');
    }
  }

  confirmRemoveWishlistItem(product: Product): void {
    this.openConfirmDialog({
      title: 'Remove from Wishlist',
      message: `Remove "${product.title}" from your curated wishlist?`,
      confirmLabel: 'Remove',
      cancelLabel: 'Keep Piece',
      isDestructive: true,
      onConfirm: () => {
        this.jewelleryService.toggleCurated(product.title);
        this.accountService.showToast('Removed from your wishlist.', 'info');
      }
    });
  }

  viewOrderDetails(order: CustomerOrder): void {
    this.router.navigate(['/orders', order.id]);
  }

  goToForgotPasswordFlow(): void {
    const email = this.profile()?.email;
    if (email) {
      this.authService.setResetEmail(email);
    }
    this.router.navigate(['/forgot-password']);
  }

  requestAccountDeletion(): void {
    this.openConfirmDialog({
      title: 'Request Account Deletion',
      message:
        'Permanent account closure requires identity verification through our Private Concierge to protect your archival records and warranties. Proceed to Customer Support?',
      confirmLabel: 'Contact Concierge',
      cancelLabel: 'Cancel',
      isDestructive: true,
      onConfirm: () => {
        this.selectSection('support');
        this.accountService.showToast(
          'Please contact concierge@luxeaura.com or call +91 (011) 4567 8900 to initiate verified account closure.',
          'info'
        );
      }
    });
  }

  confirmLogout(): void {
    this.closeMobileNav();
    this.openConfirmDialog({
      title: 'Sign Out of LuxeAura',
      message: 'Are you sure you want to sign out of your LuxeAura clientele account?',
      confirmLabel: 'Sign Out',
      cancelLabel: 'Stay Signed In',
      isDestructive: false,
      onConfirm: () => {
        this.authService.logout(true);
      }
    });
  }

  private openConfirmDialog(state: ConfirmDialogState): void {
    this.confirmState.set(state);
    const dialog = this.confirmDialogRef?.nativeElement;
    if (dialog && !dialog.open) {
      dialog.returnValue = '';
      dialog.showModal();
    }
  }

  onConfirmDialogClose(): void {
    const dialog = this.confirmDialogRef?.nativeElement;
    if (!dialog) return;
    const action = dialog.returnValue;
    dialog.returnValue = '';

    const current = this.confirmState();
    this.confirmState.set(null);

    if (action === 'confirm' && current) {
      current.onConfirm();
    }
  }

  dismissToast(id: string): void {
    this.accountService.dismissToast(id);
  }
}
