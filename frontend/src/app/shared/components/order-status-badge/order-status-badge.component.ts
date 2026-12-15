import { Component, computed, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  Order,
  getOrderDisplayStatus,
  getTrackingDisplayLabel,
  normalizeOrderTrackingStatus
} from '../../../models/order.model';

export type OrderBadgeTone =
  | 'pending'
  | 'active'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'refund-initiated'
  | 'refunded';

@Component({
  selector: 'app-order-status-badge',
  standalone: true,
  imports: [CommonModule],
  template: `
    <span class="la-status-badge" [ngClass]="'tone-' + tone()">
      {{ displayLabel() }}
    </span>
  `,
  styles: [
    `
      .la-status-badge {
        display: inline-flex;
        align-items: center;
        font-family: var(--font-sans);
        font-size: 0.68rem;
        text-transform: uppercase;
        letter-spacing: 0.14em;
        padding: 0.32rem 0.78rem;
        font-weight: 500;
        border: 1px solid transparent;
        line-height: 1.2;
        white-space: nowrap;
      }
      .tone-pending {
        background: #fdf6e7;
        color: #8b6623;
        border-color: #ead7ad;
      }
      .tone-active {
        background: #f2f5fa;
        color: #2f4b78;
        border-color: #cbd7ea;
      }
      .tone-shipped {
        background: #eef6f7;
        color: #25616b;
        border-color: #c3dfe3;
      }
      .tone-delivered,
      .tone-refunded {
        background: #edf5ef;
        color: #2c6642;
        border-color: #cce3d4;
      }
      .tone-cancelled {
        background: #fdf2f2;
        color: #8b2626;
        border-color: #e6b8b8;
      }
      .tone-refund-initiated {
        background: #fbf6ec;
        color: #8c6419;
        border-color: #dec48f;
      }
    `
  ]
})
export class OrderStatusBadgeComponent {
  readonly order = input<Partial<
    Pick<Order, 'status' | 'orderStatus' | 'paymentStatus' | 'refundStatus' | 'refund' | 'refunds' | 'totalAmount'>
  > | null>(null);
  readonly status = input<string | null | undefined>(null);

  readonly displayLabel = computed<string>(() => {
    const ord = this.order();
    if (ord) {
      return getOrderDisplayStatus(ord);
    }
    return getTrackingDisplayLabel(this.status());
  });

  readonly tone = computed<OrderBadgeTone>(() => {
    const ord = this.order();
    const label = this.displayLabel();
    const raw = ord ? ord.status || ord.orderStatus : this.status();
    const canonical = normalizeOrderTrackingStatus(raw);

    if (label === 'Refund Credited' || canonical === 'refunded') return 'refunded';
    if (label === 'Refund Initiated' || canonical === 'refund_initiated') return 'refund-initiated';
    if (label === 'Cancelled' || label === 'Rejected' || canonical === 'cancelled') return 'cancelled';
    if (label === 'Delivered' || label === 'Approved' || label === 'Completed' || label === 'Paid' || canonical === 'delivered') {
      return 'delivered';
    }
    if (label === 'Shipped' || label === 'Out for Delivery' || canonical === 'shipped' || canonical === 'out_for_delivery') {
      return 'shipped';
    }
    if (label === 'Confirmed' || label === 'Packed' || label === 'Processing' || canonical === 'confirmed' || canonical === 'packed') {
      return 'active';
    }
    return 'pending';
  });
}
