import { Component, Input, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { CustomerOrder, CustomerOrderItem } from '../../../models/account.model';

export interface CollectionPiece {
  orderNumber: string;
  purchaseDate: string;
  item: CustomerOrderItem;
}

@Component({
  selector: 'app-account-collection',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './account-collection.component.html',
  styleUrls: ['../account-sections.css', './account-collection.component.css']
})
export class AccountCollectionComponent {
  private readonly ordersSignal = signal<CustomerOrder[]>([]);

  @Input() set orders(value: CustomerOrder[]) {
    this.ordersSignal.set(value || []);
  }

  readonly ownedPieces = computed<CollectionPiece[]>(() => {
    const pieces: CollectionPiece[] = [];
    for (const order of this.ordersSignal()) {
      if (order.orderStatus === 'Cancelled' || order.orderStatus === 'Returned') continue;
      for (const item of order.items) {
        pieces.push({
          orderNumber: order.orderNumber,
          purchaseDate: order.createdAt,
          item
        });
      }
    }
    return pieces;
  });
}
