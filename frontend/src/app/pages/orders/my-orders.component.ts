import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { OrderService } from '../../services/order.service';
import { InrCurrencyPipe } from '../../shared/pipes/inr-currency.pipe';
import { OrderStatusBadgeComponent } from '../../shared/components/order-status-badge/order-status-badge.component';
import {
  Order,
  OrderItem,
  OrderRefundDisplayInfo,
  OrderStatus,
  getOrderRefundDisplayInfo,
  isCustomerVisibleOrder
} from '../../models/order.model';

@Component({
  selector: 'app-my-orders',
  standalone: true,
  imports: [CommonModule, RouterModule, InrCurrencyPipe, OrderStatusBadgeComponent],
  templateUrl: './my-orders.component.html',
  styleUrl: './my-orders.component.css'
})
export class MyOrdersComponent implements OnInit {
  private readonly orderService = inject(OrderService);

  readonly orders = signal<Order[]>([]);
  readonly isLoading = signal<boolean>(true);
  readonly errorMessage = signal<string | null>(null);
  readonly selectedStatus = signal<'All' | OrderStatus>('All');
  readonly currentPage = signal<number>(1);
  readonly pageSize = 8;
  readonly totalOrders = signal<number>(0);
  readonly totalPages = signal<number>(1);

  readonly statusFilters: ReadonlyArray<'All' | OrderStatus> = [
    'All',
    'Pending',
    'Confirmed',
    'Packed',
    'Shipped',
    'Out for Delivery',
    'Delivered',
    'Cancelled'
  ];

  readonly filteredOrders = computed<Order[]>(() => {
    return this.orders();
  });

  readonly visiblePages = computed<number[]>(() => {
    const total = this.totalPages();
    const current = this.currentPage();
    if (total <= 5) return Array.from({ length: total }, (_, i) => i + 1);
    const pages: number[] = [];
    const start = Math.max(1, current - 1);
    const end = Math.min(total, current + 1);
    if (start > 1) pages.push(1);
    for (let i = start; i <= end; i++) pages.push(i);
    if (end < total) pages.push(total);
    return pages;
  });

  ngOnInit(): void {
    this.loadOrders();
  }

  loadOrders(): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    this.orderService
      .getMyOrders({
        page: this.currentPage(),
        limit: this.pageSize,
        status: this.selectedStatus()
      })
      .subscribe({
        next: (res) => {
          this.isLoading.set(false);
          const list = (Array.isArray(res.orders) ? res.orders : []).filter(isCustomerVisibleOrder);
          this.orders.set(list);
          this.totalOrders.set(typeof res.total === 'number' ? res.total : list.length);
          this.totalPages.set(Math.max(1, res.totalPages || 1));
        },
        error: (err) => {
          this.isLoading.set(false);
          this.errorMessage.set(
            this.orderService.extractErrorMessage(
              err,
              'Unable to load your orders. Please try again.'
            )
          );
        }
      });
  }

  selectStatus(status: 'All' | OrderStatus): void {
    this.selectedStatus.set(status);
    this.currentPage.set(1);
    this.loadOrders();
  }

  goToPage(page: number): void {
    if (page < 1 || page > this.totalPages() || page === this.currentPage()) return;
    this.currentPage.set(page);
    this.loadOrders();
  }

  getItemCount(items: OrderItem[]): number {
    return items.reduce((sum, item) => sum + item.quantity, 0);
  }

  getRefundInfo(order: Order): OrderRefundDisplayInfo {
    return getOrderRefundDisplayInfo(order);
  }
}
