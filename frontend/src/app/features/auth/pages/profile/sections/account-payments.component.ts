import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CustomerOrder } from '../../../models/account.model';
import { InrCurrencyPipe } from '../../../../../shared/pipes/inr-currency.pipe';
import { OrderStatusBadgeComponent } from '../../../../../shared/components/order-status-badge/order-status-badge.component';

@Component({
  selector: 'app-account-payments',
  standalone: true,
  imports: [CommonModule, InrCurrencyPipe, OrderStatusBadgeComponent],
  templateUrl: './account-payments.component.html',
  styleUrls: ['../account-sections.css']
})
export class AccountPaymentsComponent {
  @Input() orders: CustomerOrder[] = [];
}
