import { Component, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { RecentProduct } from '../../models/admin.model';

@Component({
  selector: 'app-admin-recent-products',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './recent-products.component.html',
  styleUrl: './recent-products.component.css'
})
export class AdminRecentProductsComponent {
  products = input.required<RecentProduct[]>();

  formatPrice(price: number): string {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0
    }).format(price);
  }

  formatDate(dateStr: string): string {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    return d.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
  }
}
