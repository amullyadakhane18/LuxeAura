import {
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  ViewChild,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subject, debounceTime, distinctUntilChanged } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CustomerApiService } from '../services/customer-api.service';
import { AdminStatCardComponent } from '../components/stat-card/stat-card.component';
import {
  CustomerRecord,
  CustomerStats,
  CustomerStatusFilter,
  CustomerVerificationFilter
} from '../models/customer.model';

export type CustomerQuickFilter = 'all' | 'active' | 'inactive' | 'verified' | 'unverified';

@Component({
  selector: 'app-admin-customers',
  standalone: true,
  imports: [CommonModule, FormsModule, AdminStatCardComponent],
  templateUrl: './admin-customers.component.html',
  styleUrl: './admin-customers.component.css'
})
export class AdminCustomersComponent implements OnInit {
  private readonly customerApi = inject(CustomerApiService);
  private readonly destroyRef = inject(DestroyRef);

  @ViewChild('detailsDialog') detailsDialogRef?: ElementRef<HTMLDialogElement>;
  @ViewChild('confirmDialog') confirmDialogRef?: ElementRef<HTMLDialogElement>;

  // Statistics state
  readonly stats = signal<CustomerStats>({
    totalCustomers: 0,
    activeCustomers: 0,
    inactiveCustomers: 0,
    verifiedCustomers: 0,
    unverifiedCustomers: 0
  });
  readonly isStatsLoading = signal<boolean>(true);
  readonly statsError = signal<string | null>(null);

  // Customer list state
  readonly customers = signal<CustomerRecord[]>([]);
  readonly isLoading = signal<boolean>(true);
  readonly errorMessage = signal<string | null>(null);
  readonly notification = signal<{ type: 'success' | 'error'; text: string } | null>(null);

  // Search, filter & pagination state
  readonly searchTerm = signal<string>('');
  readonly activeFilter = signal<CustomerQuickFilter>('all');
  readonly statusFilter = signal<CustomerStatusFilter>('all');
  readonly verificationFilter = signal<CustomerVerificationFilter>('all');

  readonly currentPage = signal<number>(1);
  readonly pageSize = signal<number>(10);
  readonly totalCustomers = signal<number>(0);
  readonly totalPages = signal<number>(1);

  readonly pageSizeOptions = [5, 10, 20, 50];

  readonly paginationRange = computed(() => {
    const total = this.totalCustomers();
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

  // Customer details modal state
  readonly selectedCustomer = signal<CustomerRecord | null>(null);
  readonly isDetailsLoading = signal<boolean>(false);
  readonly detailsError = signal<string | null>(null);
  private lastRequestedDetailId: string | null = null;

  // Status confirmation modal state
  readonly customerPendingStatusChange = signal<CustomerRecord | null>(null);
  readonly targetActiveState = signal<boolean>(true);
  readonly isUpdatingStatus = signal<boolean>(false);

  private readonly searchSubject = new Subject<string>();
  private notificationTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    this.setupDebouncedSearch();
    this.fetchStats();
    this.fetchCustomers();

    this.destroyRef.onDestroy(() => {
      if (this.notificationTimer) {
        clearTimeout(this.notificationTimer);
      }
    });
  }

  private setupDebouncedSearch(): void {
    this.searchSubject
      .pipe(debounceTime(350), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe((term) => {
        this.searchTerm.set(term);
        this.currentPage.set(1);
        this.fetchCustomers();
      });
  }

  fetchStats(): void {
    this.isStatsLoading.set(true);
    this.statsError.set(null);

    this.customerApi.getCustomerStats().subscribe({
      next: (res) => {
        if (res.success && res.stats) {
          this.stats.set(res.stats);
        } else {
          this.statsError.set(res.message || 'Unable to load customer statistics.');
        }
        this.isStatsLoading.set(false);
      },
      error: (err) => {
        this.statsError.set(err.error?.message || 'Unable to load customer statistics.');
        this.isStatsLoading.set(false);
      }
    });
  }

  fetchCustomers(): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    this.customerApi
      .getCustomers({
        page: this.currentPage(),
        limit: this.pageSize(),
        search: this.searchTerm(),
        status: this.statusFilter(),
        verification: this.verificationFilter()
      })
      .subscribe({
        next: (res) => {
          if (res.success) {
            this.customers.set(res.customers || []);
            this.totalCustomers.set(res.pagination?.totalCustomers ?? 0);
            this.currentPage.set(res.pagination?.currentPage ?? 1);
            this.totalPages.set(Math.max(1, res.pagination?.totalPages ?? 1));
          } else {
            this.errorMessage.set(res.message || 'Unable to fetch customer records.');
          }
          this.isLoading.set(false);
        },
        error: (err) => {
          this.errorMessage.set(
            err.error?.message || 'Unable to connect to the server to retrieve customers.'
          );
          this.isLoading.set(false);
        }
      });
  }

  onSearchInput(value: string): void {
    this.searchSubject.next(value);
  }

  onSearchSubmit(): void {
    this.currentPage.set(1);
    this.fetchCustomers();
  }

  clearSearch(): void {
    this.searchTerm.set('');
    this.searchSubject.next('');
    this.currentPage.set(1);
    this.fetchCustomers();
  }

  applyQuickFilter(filter: CustomerQuickFilter): void {
    this.activeFilter.set(filter);

    switch (filter) {
      case 'active':
        this.statusFilter.set('active');
        this.verificationFilter.set('all');
        break;
      case 'inactive':
        this.statusFilter.set('inactive');
        this.verificationFilter.set('all');
        break;
      case 'verified':
        this.statusFilter.set('all');
        this.verificationFilter.set('verified');
        break;
      case 'unverified':
        this.statusFilter.set('all');
        this.verificationFilter.set('unverified');
        break;
      default:
        this.statusFilter.set('all');
        this.verificationFilter.set('all');
        break;
    }

    this.currentPage.set(1);
    this.fetchCustomers();
  }

  resetAllFilters(): void {
    this.searchTerm.set('');
    this.activeFilter.set('all');
    this.statusFilter.set('all');
    this.verificationFilter.set('all');
    this.currentPage.set(1);
    this.fetchCustomers();
  }

  onPageSizeChange(newLimit: number | string): void {
    const parsed = Number(newLimit);
    if (!Number.isNaN(parsed) && parsed > 0) {
      this.pageSize.set(parsed);
      this.currentPage.set(1);
      this.fetchCustomers();
    }
  }

  goToPage(page: number): void {
    if (page >= 1 && page <= this.totalPages() && page !== this.currentPage()) {
      this.currentPage.set(page);
      this.fetchCustomers();
    }
  }

  openCustomerDetails(customer: CustomerRecord): void {
    this.lastRequestedDetailId = customer._id;
    this.selectedCustomer.set(customer);
    this.detailsError.set(null);
    this.isDetailsLoading.set(true);

    const dialog = this.detailsDialogRef?.nativeElement;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }

    this.fetchCustomerDetails(customer._id);
  }

  retryCustomerDetails(): void {
    if (!this.lastRequestedDetailId) return;
    this.isDetailsLoading.set(true);
    this.detailsError.set(null);
    this.fetchCustomerDetails(this.lastRequestedDetailId);
  }

  private fetchCustomerDetails(id: string): void {
    this.customerApi.getCustomerById(id).subscribe({
      next: (res) => {
        if (res.success && res.customer) {
          this.selectedCustomer.set(res.customer);
        } else {
          this.detailsError.set(res.message || 'Unable to load customer profile.');
        }
        this.isDetailsLoading.set(false);
      },
      error: (err) => {
        this.detailsError.set(
          err.error?.message || 'Failed to retrieve customer details from the server.'
        );
        this.isDetailsLoading.set(false);
      }
    });
  }

  closeDetailsDialog(): void {
    const dialog = this.detailsDialogRef?.nativeElement;
    if (dialog?.open) {
      dialog.close();
      dialog.returnValue = '';
    }
    this.detailsError.set(null);
  }

  onDetailsDialogClose(): void {
    const dialog = this.detailsDialogRef?.nativeElement;
    if (dialog) {
      dialog.returnValue = '';
    }
  }

  openStatusConfirmation(customer: CustomerRecord, nextIsActive: boolean): void {
    // If details dialog is open, close it first so confirmation dialog sits cleanly on top
    if (this.detailsDialogRef?.nativeElement?.open) {
      this.closeDetailsDialog();
    }

    this.customerPendingStatusChange.set(customer);
    this.targetActiveState.set(nextIsActive);

    const dialog = this.confirmDialogRef?.nativeElement;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  cancelStatusConfirmation(): void {
    const dialog = this.confirmDialogRef?.nativeElement;
    if (dialog?.open) {
      dialog.close('cancel');
      dialog.returnValue = '';
    }
    this.customerPendingStatusChange.set(null);
  }

  onConfirmDialogClose(): void {
    const dialog = this.confirmDialogRef?.nativeElement;
    if (dialog) {
      dialog.returnValue = '';
    }
    if (!this.isUpdatingStatus()) {
      this.customerPendingStatusChange.set(null);
    }
  }

  confirmStatusUpdate(): void {
    const target = this.customerPendingStatusChange();
    if (!target || this.isUpdatingStatus()) return;

    const nextActive = this.targetActiveState();
    this.isUpdatingStatus.set(true);

    this.customerApi.updateCustomerStatus(target._id, nextActive).subscribe({
      next: (res) => {
        this.isUpdatingStatus.set(false);
        this.cancelStatusConfirmation();

        if (res.success) {
          this.showNotification(
            'success',
            res.message ||
              `Customer account ${nextActive ? 'activated' : 'deactivated'} successfully.`
          );
          this.fetchStats();
          this.fetchCustomers();
        } else {
          this.showNotification('error', res.message || 'Failed to update customer status.');
        }
      },
      error: (err) => {
        this.isUpdatingStatus.set(false);
        this.cancelStatusConfirmation();
        this.showNotification(
          'error',
          err.error?.message || 'Unable to update customer account status.'
        );
      }
    });
  }

  dismissNotification(): void {
    this.notification.set(null);
    if (this.notificationTimer) {
      clearTimeout(this.notificationTimer);
      this.notificationTimer = null;
    }
  }

  private showNotification(type: 'success' | 'error', text: string): void {
    this.notification.set({ type, text });
    if (this.notificationTimer) {
      clearTimeout(this.notificationTimer);
    }
    this.notificationTimer = setTimeout(() => {
      this.notification.set(null);
      this.notificationTimer = null;
    }, 5000);
  }

  getInitials(name: string | undefined): string {
    if (!name) return 'L';
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }
}
