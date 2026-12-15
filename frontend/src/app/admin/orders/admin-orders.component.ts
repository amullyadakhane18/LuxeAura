import {
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { Subject, debounceTime, distinctUntilChanged } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AdminOrderService } from '../services/admin-order.service';
import { AdminStatCardComponent } from '../components/stat-card/stat-card.component';
import {
  AdminCheckoutStateFilter,
  CanonicalTrackingStatus,
  DEFAULT_ADMIN_CHECKOUT_STATE,
  Order,
  OrderItem,
  OrderStatus,
  OrderUserSummary,
  PaymentMethod,
  PaymentStatus,
  PaymentStatusFilter,
  SHIPPING_PROGRESSION_STATUSES,
  filterAdminOrdersByCheckoutState,
  formatINR,
  getAllowedQuickTrackStatuses,
  getUnpaidOnlineCheckoutLabel,
  isOrderShippingLocked,
  isUnpaidOnlineCheckoutOrder,
  normalizeOrderTrackingStatus
} from '../../models/order.model';

@Component({
  selector: 'app-admin-orders',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, AdminStatCardComponent],
  templateUrl: './admin-orders.component.html',
  styleUrl: './admin-orders.component.css'
})
export class AdminOrdersComponent implements OnInit {
  private readonly adminOrderService = inject(AdminOrderService);
  private readonly destroyRef = inject(DestroyRef);

  readonly orders = signal<Order[]>([]);
  readonly isLoading = signal<boolean>(true);
  readonly errorMessage = signal<string | null>(null);

  readonly searchTerm = signal<string>('');
  readonly checkoutStateFilter = signal<AdminCheckoutStateFilter>(DEFAULT_ADMIN_CHECKOUT_STATE);
  readonly statusFilter = signal<'All' | OrderStatus>('All');
  readonly paymentStatusFilter = signal<'All' | PaymentStatusFilter>('All');
  readonly paymentMethodFilter = signal<'All' | PaymentMethod>('All');
  readonly startDateFilter = signal<string>('');
  readonly endDateFilter = signal<string>('');
  readonly latePaymentOnly = signal<boolean>(false);

  readonly currentPage = signal<number>(1);
  readonly pageSize = signal<number>(10);
  readonly totalOrders = signal<number>(0);
  readonly totalPages = signal<number>(1);
  readonly confirmedSummaryCount = signal<number>(0);
  readonly unpaidOnlineSummaryCount = signal<number>(0);
  readonly totalAllSummaryCount = signal<number>(0);

  readonly pageSizeOptions = [5, 10, 20, 50];
  readonly statusOptions: ReadonlyArray<'All' | OrderStatus> = [
    'All',
    'Pending',
    'Confirmed',
    'Packed',
    'Shipped',
    'Out for Delivery',
    'Delivered',
    'Cancelled'
  ];

  readonly quickTrackStatusOptions = computed<
    ReadonlyArray<{ value: CanonicalTrackingStatus; label: string }>
  >(() => {
    return getAllowedQuickTrackStatuses(this.quickTrackOrder());
  });

  // Quick Tracking Update modal state
  readonly quickTrackOrder = signal<Order | null>(null);
  readonly quickTrackStatus = signal<CanonicalTrackingStatus>('confirmed');
  readonly quickTrackId = signal<string>('');
  readonly quickTrackCourier = signal<string>('');
  readonly quickTrackLocation = signal<string>('');
  readonly quickTrackMessage = signal<string>('');
  readonly isSavingQuickTrack = signal<boolean>(false);
  readonly quickTrackError = signal<string | null>(null);
  readonly quickTrackSuccess = signal<string | null>(null);
  readonly paymentStatusOptions: ReadonlyArray<'All' | PaymentStatusFilter> = [
    'All',
    'Pending',
    'Failed',
    'Pending,Failed',
    'Paid',
    'Refunded'
  ];
  readonly paymentMethodOptions: ReadonlyArray<'All' | PaymentMethod> = [
    'All',
    'Online',
    'COD'
  ];

  readonly hasActiveFilters = computed<boolean>(() => {
    return !!(
      this.searchTerm().trim() ||
      this.statusFilter() !== 'All' ||
      this.paymentStatusFilter() !== 'All' ||
      this.paymentMethodFilter() !== 'All' ||
      this.startDateFilter() ||
      this.endDateFilter() ||
      this.latePaymentOnly()
    );
  });

  readonly paginationRange = computed(() => {
    const total = this.totalOrders();
    if (total === 0) return { start: 0, end: 0 };
    const start = (this.currentPage() - 1) * this.pageSize() + 1;
    const end = Math.min(this.currentPage() * this.pageSize(), total);
    return { start, end };
  });

  readonly visiblePages = computed(() => {
    const total = this.totalPages();
    const current = this.currentPage();
    if (total <= 5) {
      return Array.from({ length: total }, (_, i) => i + 1);
    }
    const pages: number[] = [];
    const start = Math.max(1, current - 1);
    const end = Math.min(total, current + 1);
    if (start > 1) pages.push(1);
    for (let i = start; i <= end; i++) pages.push(i);
    if (end < total) pages.push(total);
    return pages;
  });

  readonly pageRevenue = computed<string>(() => {
    const sum = this.orders().reduce((acc, ord) => acc + (ord.totalAmount || 0), 0);
    return formatINR(sum);
  });

  readonly pendingOnPageCount = computed<number>(() => {
    return this.orders().filter((ord) => ord.orderStatus === 'Pending').length;
  });

  private readonly searchSubject = new Subject<string>();

  ngOnInit(): void {
    this.searchSubject
      .pipe(debounceTime(350), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe((term) => {
        this.searchTerm.set(term);
        this.currentPage.set(1);
        this.fetchOrders();
      });

    this.fetchOrders();
  }

  fetchOrders(): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    this.adminOrderService
      .getAllOrders({
        page: this.currentPage(),
        limit: this.pageSize(),
        checkoutState: this.checkoutStateFilter(),
        status: this.statusFilter(),
        paymentStatus: this.paymentStatusFilter(),
        paymentMethod: this.paymentMethodFilter(),
        startDate: this.startDateFilter() || undefined,
        endDate: this.endDateFilter() || undefined,
        latePaymentOnly: this.latePaymentOnly() || undefined,
        search: this.searchTerm()
      })
      .subscribe({
        next: (res) => {
          this.isLoading.set(false);
          const rawOrders = Array.isArray(res.orders) ? res.orders : [];
          this.orders.set(
            filterAdminOrdersByCheckoutState(rawOrders, this.checkoutStateFilter())
          );
          this.totalOrders.set(res.total || 0);
          this.totalPages.set(Math.max(1, res.totalPages || 1));
          if (res.summary) {
            this.confirmedSummaryCount.set(res.summary.confirmedCount || 0);
            this.unpaidOnlineSummaryCount.set(res.summary.unpaidOnlineCount || 0);
            this.totalAllSummaryCount.set(res.summary.totalAll || 0);
          }
        },
        error: (err) => {
          this.isLoading.set(false);
          this.errorMessage.set(
            this.adminOrderService.extractErrorMessage(
              err,
              'Unable to load orders from the server.'
            )
          );
        }
      });
  }

  onSearchInput(value: string): void {
    this.searchSubject.next(value);
  }

  onCheckoutStateChange(state: AdminCheckoutStateFilter): void {
    this.checkoutStateFilter.set(state);
    if (state === 'unpaid_online') {
      if (this.paymentMethodFilter() === 'COD') {
        this.paymentMethodFilter.set('All');
      }
      if (this.paymentStatusFilter() === 'Paid' || this.paymentStatusFilter() === 'Refunded') {
        this.paymentStatusFilter.set('All');
      }
    } else if (state === 'confirmed') {
      if (this.paymentStatusFilter() === 'Failed') {
        this.paymentStatusFilter.set('All');
      }
    }
    this.currentPage.set(1);
    this.fetchOrders();
  }

  onStatusFilterChange(status: 'All' | OrderStatus): void {
    this.statusFilter.set(status);
    this.currentPage.set(1);
    this.fetchOrders();
  }

  onPaymentStatusChange(status: 'All' | PaymentStatusFilter): void {
    this.paymentStatusFilter.set(status);
    this.currentPage.set(1);
    this.fetchOrders();
  }

  togglePendingFailedPayments(): void {
    const next = this.paymentStatusFilter() === 'Pending,Failed' ? 'All' : 'Pending,Failed';
    this.paymentStatusFilter.set(next);
    this.currentPage.set(1);
    this.fetchOrders();
  }

  onPaymentMethodChange(method: 'All' | PaymentMethod): void {
    this.paymentMethodFilter.set(method);
    this.currentPage.set(1);
    this.fetchOrders();
  }

  onDateFilterChange(): void {
    this.currentPage.set(1);
    this.fetchOrders();
  }

  toggleLatePaymentOnly(): void {
    this.latePaymentOnly.update((v) => !v);
    this.currentPage.set(1);
    this.fetchOrders();
  }

  onPageSizeChange(size: number): void {
    this.pageSize.set(Number(size) || 10);
    this.currentPage.set(1);
    this.fetchOrders();
  }

  goToPage(page: number): void {
    if (page < 1 || page > this.totalPages() || page === this.currentPage()) {
      return;
    }
    this.currentPage.set(page);
    this.fetchOrders();
  }

  resetFilters(): void {
    this.searchTerm.set('');
    this.statusFilter.set('All');
    this.paymentStatusFilter.set('All');
    this.paymentMethodFilter.set('All');
    this.startDateFilter.set('');
    this.endDateFilter.set('');
    this.latePaymentOnly.set(false);
    this.currentPage.set(1);
    this.fetchOrders();
  }

  getCustomerName(order: Order): string {
    if (order.user && typeof order.user === 'object') {
      return (order.user as OrderUserSummary).name || order.shippingAddress?.recipientName || 'Customer';
    }
    return order.shippingAddress?.recipientName || 'Customer';
  }

  getCustomerEmail(order: Order): string {
    if (order.user && typeof order.user === 'object') {
      return (order.user as OrderUserSummary).email || '';
    }
    return '';
  }

  getCustomerMobile(order: Order): string {
    if (order.user && typeof order.user === 'object' && (order.user as OrderUserSummary).mobile) {
      return (order.user as OrderUserSummary).mobile || '';
    }
    return order.shippingAddress?.mobile || '';
  }

  getItemCount(items: OrderItem[]): number {
    return items.reduce((sum, item) => sum + item.quantity, 0);
  }

  formatPrice(amount: number): string {
    return formatINR(amount);
  }

  getStatusClass(status: OrderStatus): string {
    switch (status) {
      case 'Delivered':
        return 'badge-delivered';
      case 'Cancelled':
        return 'badge-cancelled';
      case 'Shipped':
      case 'Out for Delivery':
        return 'badge-shipped';
      case 'Processing':
      case 'Packed':
      case 'Confirmed':
        return 'badge-active';
      default:
        return 'badge-pending';
    }
  }

  isOrderLocked(order: Order): boolean {
    return isOrderShippingLocked(order);
  }

  canQuickTrackOrder(order: Order): boolean {
    const canonical = normalizeOrderTrackingStatus(order.status || order.orderStatus);
    return canonical !== 'delivered' && !this.isOrderLocked(order);
  }

  isRefundInitiatedOrder(order: Order): boolean {
    const canonical = normalizeOrderTrackingStatus(order.status || order.orderStatus);
    return canonical === 'refund_initiated' || order.refund?.status === 'initiated';
  }

  isRefundCompletedOrder(order: Order): boolean {
    const canonical = normalizeOrderTrackingStatus(order.status || order.orderStatus);
    return (
      canonical === 'refunded' ||
      order.refund?.status === 'completed' ||
      order.paymentStatus === 'Refunded'
    );
  }

  canCompleteRefundOrder(order: Order): boolean {
    return this.isRefundInitiatedOrder(order) && !this.isRefundCompletedOrder(order);
  }

  getOrderRefundId(order: Order): string {
    const latest = order.refunds && order.refunds.length > 0 ? order.refunds[order.refunds.length - 1] : null;
    return String(order.refund?.refundId || latest?.refundId || '').trim();
  }

  getOrderRefundAmount(order: Order): number {
    const latest = order.refunds && order.refunds.length > 0 ? order.refunds[order.refunds.length - 1] : null;
    return Number(order.refund?.amount || latest?.amount || order.totalAmount || 0);
  }

  openQuickTrackModal(order: Order): void {
    const isRefundCompletion = this.canCompleteRefundOrder(order);
    if (this.isOrderLocked(order) && !isRefundCompletion) {
      return;
    }
    const current = normalizeOrderTrackingStatus(order.status || order.orderStatus);
    const nextDefault: CanonicalTrackingStatus = isRefundCompletion
      ? 'refunded'
      : current === 'pending'
        ? 'confirmed'
        : current === 'confirmed'
          ? 'packed'
          : current === 'packed'
            ? 'shipped'
            : current === 'shipped'
              ? 'out_for_delivery'
              : current === 'out_for_delivery'
                ? 'delivered'
                : current;
    this.quickTrackOrder.set(order);
    this.quickTrackStatus.set(nextDefault);
    this.quickTrackId.set(order.tracking?.trackingId || order.tracking?.trackingNumber || '');
    this.quickTrackCourier.set(order.tracking?.courierName || '');
    this.quickTrackLocation.set('');
    this.quickTrackMessage.set('');
    this.quickTrackError.set(null);
  }

  closeQuickTrackModal(): void {
    if (this.isSavingQuickTrack()) return;
    this.quickTrackOrder.set(null);
    this.quickTrackError.set(null);
  }

  submitQuickTrackUpdate(): void {
    const ord = this.quickTrackOrder();
    if (!ord || this.isSavingQuickTrack()) return;

    const isRefundCompletion = this.canCompleteRefundOrder(ord);
    if (this.isOrderLocked(ord) && !isRefundCompletion) {
      this.quickTrackError.set('Cannot update shipping status for a cancelled or refunded order.');
      return;
    }

    if (
      this.isOrderLocked(ord) &&
      SHIPPING_PROGRESSION_STATUSES.includes(this.quickTrackStatus())
    ) {
      this.quickTrackError.set('Cannot update shipping status for a cancelled or refunded order.');
      return;
    }

    this.isSavingQuickTrack.set(true);
    this.quickTrackError.set(null);
    this.quickTrackSuccess.set(null);

    const payload = isRefundCompletion
      ? {
          status: 'refunded' as CanonicalTrackingStatus,
          refundStatus: 'completed' as const,
          message: this.quickTrackMessage().trim() || 'Refund marked completed by administrator'
        }
      : {
          status: this.quickTrackStatus(),
          trackingId: this.quickTrackId().trim(),
          courierName: this.quickTrackCourier().trim(),
          location: this.quickTrackLocation().trim(),
          message: this.quickTrackMessage().trim()
        };

    this.adminOrderService
      .updateOrderTracking(ord._id, payload)
      .subscribe({
        next: (res) => {
          this.isSavingQuickTrack.set(false);
          if (res.success && res.order) {
            this.orders.update((list) =>
              list.map((item) => (item._id === res.order._id ? { ...item, ...res.order } : item))
            );
            this.quickTrackOrder.set(null);
            this.quickTrackSuccess.set(
              isRefundCompletion
                ? `Refund completed for Order #${ord.orderNumber}.`
                : `Order #${ord.orderNumber} updated to ${res.order.orderStatus}${res.tracking?.trackingId ? ` (${res.tracking.trackingId})` : ''}.`
            );
          } else {
            this.quickTrackError.set(res.message || 'Unable to update order tracking.');
          }
        },
        error: (err) => {
          this.isSavingQuickTrack.set(false);
          this.quickTrackError.set(
            this.adminOrderService.extractErrorMessage(err, 'Unable to update order tracking.')
          );
        }
      });
  }

  isUnpaidCheckout(order: Order): boolean {
    return isUnpaidOnlineCheckoutOrder(order);
  }

  getUnpaidCheckoutBadge(order: Order): string | null {
    return getUnpaidOnlineCheckoutLabel(order);
  }

  getPaymentStatusClass(status: PaymentStatus): string {
    switch (status) {
      case 'Paid':
        return 'pay-paid';
      case 'Failed':
        return 'pay-failed';
      case 'Refunded':
        return 'pay-refunded';
      default:
        return 'pay-pending';
    }
  }
}
