import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { AdminApiService } from '../services/admin-api.service';
import { AdminAuthService } from '../services/admin-auth.service';
import {
  DashboardCharts,
  DashboardOrderStats,
  DashboardRevenueStats,
  DashboardStats,
  RecentProduct
} from '../models/admin.model';
import { formatINR } from '../../models/order.model';
import { AdminStatCardComponent } from '../components/stat-card/stat-card.component';
import { AdminRecentProductsComponent } from '../components/recent-products/recent-products.component';

const EMPTY_ORDER_STATS: DashboardOrderStats = {
  totalOrders: 0,
  pendingOrders: 0,
  confirmedOrders: 0,
  processingOrders: 0,
  shippedOrders: 0,
  deliveredOrders: 0,
  cancelledOrders: 0,
  pendingPayments: 0,
  paidOnlineOrders: 0,
  codCollections: 0,
  pendingRefunds: 0,
  completedRefunds: 0,
  latePaymentReviews: 0
};

const EMPTY_REVENUE_STATS: DashboardRevenueStats = {
  orderValue: 0,
  paidOnlineRevenue: 0,
  codCollectedRevenue: 0,
  paidRevenue: 0,
  completedRefundsAmount: 0,
  nonCancelledRefundedAmount: 0,
  pendingRefundsAmount: 0,
  netRevenue: 0
};

@Component({
  selector: 'app-admin-dashboard',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    AdminStatCardComponent,
    AdminRecentProductsComponent
  ],
  templateUrl: './admin-dashboard.component.html',
  styleUrl: './admin-dashboard.component.css'
})
export class AdminDashboardComponent implements OnInit {
  private readonly adminApi = inject(AdminApiService);
  private readonly authService = inject(AdminAuthService);

  readonly currentUser = this.authService.currentUser;
  readonly isLoading = signal<boolean>(true);
  readonly errorMessage = signal<string | null>(null);

  readonly selectedRange = signal<'all' | '7d' | '30d' | '90d' | 'custom'>('all');
  readonly startDate = signal<string>('');
  readonly endDate = signal<string>('');

  readonly stats = signal<DashboardStats>({
    totalProducts: 0,
    activeProducts: 0,
    inactiveProducts: 0,
    totalCategories: 0,
    unconfiguredInventoryProducts: 0,
    outOfStockProducts: 0,
    lowStockProducts: 0
  });

  readonly orderStats = signal<DashboardOrderStats>({ ...EMPTY_ORDER_STATS });
  readonly revenueStats = signal<DashboardRevenueStats>({ ...EMPTY_REVENUE_STATS });
  readonly charts = signal<DashboardCharts>({
    dailyTrend: [],
    statusBreakdown: [],
    paymentBreakdown: []
  });

  readonly recentProducts = signal<RecentProduct[]>([]);
  readonly currentDate = signal<string>('');

  readonly maxTrendValue = computed<number>(() => {
    const trend = this.charts().dailyTrend || [];
    const max = trend.reduce(
      (acc, point) => Math.max(acc, point.orderValue || 0, point.paidRevenue || 0),
      0
    );
    return max > 0 ? max : 1;
  });

  readonly maxStatusCount = computed<number>(() => {
    const list = this.charts().statusBreakdown || [];
    const max = list.reduce((acc, s) => Math.max(acc, s.count || 0), 0);
    return max > 0 ? max : 1;
  });

  readonly recentTrend = computed(() => {
    const list = this.charts().dailyTrend || [];
    return list.slice(-14);
  });

  ngOnInit(): void {
    this.setCurrentDate();
    this.loadDashboardData();
  }

  selectRange(range: 'all' | '7d' | '30d' | '90d'): void {
    this.selectedRange.set(range);
    this.startDate.set('');
    this.endDate.set('');
    this.loadDashboardData();
  }

  applyCustomDateRange(): void {
    this.selectedRange.set('custom');
    this.loadDashboardData();
  }

  loadDashboardData(): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    const range = this.selectedRange();
    const filters =
      range === 'custom'
        ? {
            startDate: this.startDate() || undefined,
            endDate: this.endDate() || undefined
          }
        : { range };

    this.adminApi.getDashboardStats(filters).subscribe({
      next: (response) => {
        if (response.success && response.stats) {
          this.stats.set(response.stats);
          this.orderStats.set(response.orderStats || { ...EMPTY_ORDER_STATS });
          this.revenueStats.set(response.revenueStats || { ...EMPTY_REVENUE_STATS });
          this.charts.set(
            response.charts || {
              dailyTrend: [],
              statusBreakdown: [],
              paymentBreakdown: []
            }
          );
          this.recentProducts.set(response.recentProducts || []);
        } else {
          this.errorMessage.set(response.message || 'Unable to load atelier dashboard data.');
        }
        this.isLoading.set(false);
      },
      error: (error) => {
        console.error('Admin Dashboard API Error:', error);
        this.errorMessage.set(
          error.error?.message || 'Failed to connect to atelier server. Please verify your connection.'
        );
        this.isLoading.set(false);
      }
    });
  }

  formatPrice(amount: number): string {
    return formatINR(amount);
  }

  getTrendHeightPct(value: number): number {
    return Math.max(4, Math.round(((value || 0) / this.maxTrendValue()) * 100));
  }

  getStatusWidthPct(count: number): number {
    return Math.round(((count || 0) / this.maxStatusCount()) * 100);
  }

  private setCurrentDate(): void {
    const today = new Date();
    const formatted = today.toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
    this.currentDate.set(formatted);
  }
}
