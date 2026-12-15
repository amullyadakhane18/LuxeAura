import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { OrderService } from '../../services/order.service';
import { InrCurrencyPipe } from '../../shared/pipes/inr-currency.pipe';
import { OrderStatusBadgeComponent } from '../../shared/components/order-status-badge/order-status-badge.component';
import { Order } from '../../models/order.model';

@Component({
  selector: 'app-order-confirmation',
  standalone: true,
  imports: [CommonModule, RouterModule, InrCurrencyPipe, OrderStatusBadgeComponent],
  templateUrl: './order-confirmation.component.html',
  styleUrl: './order-confirmation.component.css'
})
export class OrderConfirmationComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly orderService = inject(OrderService);

  readonly order = signal<Order | null>(null);
  readonly isLoading = signal<boolean>(true);
  readonly errorMessage = signal<string | null>(null);

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    const stateOrder = (history.state as { order?: Order } | null)?.order;

    if (stateOrder && (!id || stateOrder._id === id)) {
      this.order.set(stateOrder);
      this.isLoading.set(false);
    }

    if (!id) {
      if (!this.order()) {
        this.isLoading.set(false);
        this.errorMessage.set('Order reference is missing.');
      }
      return;
    }

    this.fetchOrder(id);
  }

  fetchOrder(id: string): void {
    if (!this.order()) {
      this.isLoading.set(true);
    }
    this.errorMessage.set(null);

    this.orderService.getOrderById(id).subscribe({
      next: (res) => {
        this.isLoading.set(false);
        if (res.success && res.order) {
          this.order.set(res.order);
        } else if (!this.order()) {
          this.errorMessage.set('Unable to load order confirmation.');
        }
      },
      error: (err) => {
        this.isLoading.set(false);
        if (!this.order()) {
          this.errorMessage.set(
            this.orderService.extractErrorMessage(
              err,
              'Unable to load your order confirmation.'
            )
          );
        }
      }
    });
  }
}
