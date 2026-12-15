import { Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { CustomerOrder, OrderStatus } from '../../../models/account.model';
import { InrCurrencyPipe } from '../../../../../shared/pipes/inr-currency.pipe';
import { OrderStatusBadgeComponent } from '../../../../../shared/components/order-status-badge/order-status-badge.component';

export type OrderDateFilter = 'all' | '30d' | '6m' | 'year';

@Component({
  selector: 'app-account-orders',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, InrCurrencyPipe, OrderStatusBadgeComponent],
  templateUrl: './account-orders.component.html',
  styleUrls: ['../account-sections.css', './account-orders.component.css']
})
export class AccountOrdersComponent {
  private readonly ordersSignal = signal<CustomerOrder[]>([]);

  @Input() set orders(value: CustomerOrder[]) {
    this.ordersSignal.set(value || []);
  }
  get orders(): CustomerOrder[] {
    return this.ordersSignal();
  }

  @Output() inspectOrder = new EventEmitter<CustomerOrder>();

  readonly searchQuery = signal<string>('');
  readonly selectedStatus = signal<'All' | OrderStatus>('All');
  readonly selectedDateFilter = signal<OrderDateFilter>('all');

  readonly orderStatuses: Array<'All' | OrderStatus> = [
    'All',
    'Pending',
    'Confirmed',
    'Processing',
    'Packed',
    'Shipped',
    'Out for Delivery',
    'Delivered',
    'Cancelled',
    'Returned'
  ];

  readonly filteredOrders = computed<CustomerOrder[]>(() => {
    const query = this.searchQuery().trim().toLowerCase();
    const status = this.selectedStatus();
    const dateFilter = this.selectedDateFilter();
    const now = Date.now();

    return this.ordersSignal().filter((order) => {
      if (status !== 'All' && order.orderStatus !== status) {
        return false;
      }

      if (dateFilter !== 'all') {
        const created = new Date(order.createdAt).getTime();
        if (!Number.isNaN(created)) {
          if (dateFilter === '30d' && now - created > 30 * 86400000) return false;
          if (dateFilter === '6m' && now - created > 183 * 86400000) return false;
          if (dateFilter === 'year') {
            const yearStart = new Date(new Date().getFullYear(), 0, 1).getTime();
            if (created < yearStart) return false;
          }
        }
      }

      if (query) {
        const matchesOrderNo = order.orderNumber.toLowerCase().includes(query);
        const matchesItem = order.items.some((item) => item.title.toLowerCase().includes(query));
        if (!matchesOrderNo && !matchesItem) return false;
      }

      return true;
    });
  });

  resetFilters(): void {
    this.searchQuery.set('');
    this.selectedStatus.set('All');
    this.selectedDateFilter.set('all');
  }
}
