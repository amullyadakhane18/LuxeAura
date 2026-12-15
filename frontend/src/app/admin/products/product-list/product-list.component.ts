import { Component, OnInit, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { AdminApiService } from '../../services/admin-api.service';
import { AdminCategory, AdminProduct } from '../../models/admin.model';

@Component({
  selector: 'app-admin-product-list',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule],
  templateUrl: './product-list.component.html',
  styleUrl: './product-list.component.css'
})
export class AdminProductListComponent implements OnInit {
  private readonly adminApi = inject(AdminApiService);

  readonly products = signal<AdminProduct[]>([]);
  readonly categories = signal<AdminCategory[]>([]);
  readonly isLoading = signal<boolean>(true);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);

  // Pagination & Filtering
  readonly currentPage = signal<number>(1);
  readonly totalPages = signal<number>(1);
  readonly totalProducts = signal<number>(0);
  readonly limit = signal<number>(10);

  searchTerm = '';
  selectedCategory = '';
  selectedStatus = 'all'; // 'all' | 'active' | 'inactive'
  selectedSort = 'newest';
  selectedEditorial = ''; // '' | 'true' | 'false'

  // Quick editorial toggle state
  readonly togglingEditorialId = signal<string | null>(null);

  // Delete modal state
  readonly productToDelete = signal<AdminProduct | null>(null);
  readonly isDeleting = signal<boolean>(false);

  // Inventory setup / adjustment modal state
  readonly inventoryProduct = signal<AdminProduct | null>(null);
  readonly inventoryQuantityInput = signal<number | null>(null);
  readonly inventoryReasonInput = signal<string>('');
  readonly isSavingInventory = signal<boolean>(false);
  readonly inventoryModalError = signal<string | null>(null);

  ngOnInit(): void {
    const navState = (window.history?.state ?? {}) as {
      createdProductId?: string;
      createdProductTitle?: string;
    };
    if (navState.createdProductId) {
      const titlePart = navState.createdProductTitle ? ` "${navState.createdProductTitle}"` : '';
      this.showSuccess(`Product${titlePart} created with ID ${navState.createdProductId}.`);
      const { createdProductId, createdProductTitle, ...rest } = navState;
      window.history?.replaceState?.(rest, document.title);
    }
    this.loadCategories();
    this.fetchProducts();
  }

  loadCategories(): void {
    this.adminApi.getCategories(true).subscribe({
      next: (response) => {
        if (response.success && response.categories) {
          this.categories.set(response.categories);
        }
      },
      error: () => {
        // Fallback options remain available in template if categories fail to load
      }
    });
  }

  fetchProducts(): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    this.adminApi.getProducts({
      page: this.currentPage(),
      limit: this.limit(),
      search: this.searchTerm ? this.searchTerm.trim() : undefined,
      category: this.selectedCategory || undefined,
      status: this.selectedStatus,
      sort: this.selectedSort,
      isEditorial:
        this.selectedEditorial === 'true'
          ? true
          : this.selectedEditorial === 'false'
            ? false
            : undefined
    }).subscribe({
      next: (response) => {
        if (response.success) {
          this.products.set(response.products);
          this.totalProducts.set(response.totalProducts);
          this.currentPage.set(response.currentPage);
          this.totalPages.set(response.totalPages || 1);
        } else {
          this.errorMessage.set('Failed to retrieve creations from the archive.');
        }
        this.isLoading.set(false);
      },
      error: (error) => {
        console.error('Fetch products error:', error);
        this.errorMessage.set(
          this.adminApi.extractErrorMessage(error, 'Error connecting to atelier server.')
        );
        this.isLoading.set(false);
      }
    });
  }

  onSearch(): void {
    this.currentPage.set(1);
    this.fetchProducts();
  }

  onFilterChange(): void {
    this.currentPage.set(1);
    this.fetchProducts();
  }

  resetFilters(): void {
    this.searchTerm = '';
    this.selectedCategory = '';
    this.selectedStatus = 'all';
    this.selectedSort = 'newest';
    this.selectedEditorial = '';
    this.currentPage.set(1);
    this.fetchProducts();
  }

  goToPage(page: number): void {
    if (page >= 1 && page <= this.totalPages() && page !== this.currentPage()) {
      this.currentPage.set(page);
      this.fetchProducts();
    }
  }

  confirmDelete(product: AdminProduct): void {
    this.productToDelete.set(product);
  }

  cancelDelete(): void {
    this.productToDelete.set(null);
  }

  executeDelete(): void {
    const product = this.productToDelete();
    if (!product) return;

    this.isDeleting.set(true);

    this.adminApi.deleteProduct(product.id).subscribe({
      next: () => {
        this.isDeleting.set(false);
        this.productToDelete.set(null);
        this.showSuccess(`Masterpiece "${product.title}" has been vaulted/deactivated.`);
        this.fetchProducts();
      },
      error: (error) => {
        this.isDeleting.set(false);
        this.errorMessage.set(
          this.adminApi.extractErrorMessage(error, 'Failed to deactivate masterpiece.')
        );
      }
    });
  }

  restoreProduct(product: AdminProduct): void {
    this.adminApi.restoreProduct(product.id).subscribe({
      next: () => {
        this.showSuccess(`Masterpiece "${product.title}" restored to active boutique display.`);
        this.fetchProducts();
      },
      error: (error) => {
        this.errorMessage.set(
          this.adminApi.extractErrorMessage(error, 'Failed to restore product.')
        );
      }
    });
  }

  openInventoryModal(product: AdminProduct): void {
    this.inventoryProduct.set(product);
    this.inventoryQuantityInput.set(
      typeof product.stockQuantity === 'number' ? product.stockQuantity : null
    );
    this.inventoryReasonInput.set('');
    this.inventoryModalError.set(null);
  }

  closeInventoryModal(): void {
    if (this.isSavingInventory()) return;
    this.inventoryProduct.set(null);
    this.inventoryModalError.set(null);
  }

  saveInventory(): void {
    const product = this.inventoryProduct();
    if (!product || this.isSavingInventory()) return;

    const rawQty = this.inventoryQuantityInput();
    const qty =
      rawQty === null || rawQty === undefined || String(rawQty).trim() === ''
        ? Number.NaN
        : Number(rawQty);
    if (!Number.isInteger(qty) || qty < 0) {
      this.inventoryModalError.set('Enter a valid non-negative integer stock quantity.');
      return;
    }

    const targetId = (product.id || product._id || '').trim();
    if (!targetId) {
      this.inventoryModalError.set('Unable to identify the selected product.');
      return;
    }

    this.isSavingInventory.set(true);
    this.inventoryModalError.set(null);

    const trimmedReason = this.inventoryReasonInput().trim();

    this.adminApi
      .updateProductInventory(targetId, {
        stockQuantity: qty,
        ...(trimmedReason ? { reason: trimmedReason } : {})
      })
      .subscribe({
        next: (res) => {
          this.isSavingInventory.set(false);
          this.inventoryProduct.set(null);
          this.showSuccess(
            res.message || `Inventory for "${product.title}" updated to ${qty} unit(s).`
          );
          this.fetchProducts();
        },
        error: (err) => {
          this.isSavingInventory.set(false);
          this.inventoryModalError.set(
            this.adminApi.extractErrorMessage(err, 'Unable to update product inventory.')
          );
        }
      });
  }

  isEditorialProduct(product: AdminProduct): boolean {
    return Boolean(product.isEditorial ?? product.isEditorialChoice);
  }

  toggleEditorial(product: AdminProduct): void {
    const targetId = (product.id || product._id || '').trim();
    if (!targetId || this.togglingEditorialId() === targetId) return;

    const nextState = !this.isEditorialProduct(product);
    this.togglingEditorialId.set(targetId);
    this.errorMessage.set(null);

    this.adminApi
      .updateProduct(targetId, {
        isEditorial: nextState,
        isEditorialChoice: nextState
      })
      .subscribe({
        next: (res) => {
          this.togglingEditorialId.set(null);
          const updated = res?.product;
          this.products.update((items) =>
            items.map((item) =>
              (item.id || item._id) === targetId
                ? {
                    ...item,
                    ...(updated || {}),
                    isEditorial: updated?.isEditorial ?? nextState,
                    isEditorialChoice: updated?.isEditorialChoice ?? nextState
                  }
                : item
            )
          );
          this.showSuccess(
            nextState
              ? `"${product.title}" is now featured in the Home Editorial section.`
              : `"${product.title}" removed from the Home Editorial section.`
          );
        },
        error: (err) => {
          this.togglingEditorialId.set(null);
          this.errorMessage.set(
            this.adminApi.extractErrorMessage(err, 'Failed to update Home Editorial status.')
          );
        }
      });
  }

  isInventorySetupRequired(product: AdminProduct): boolean {
    return (
      product.inventorySetupRequired === true ||
      product.stockQuantity === null ||
      product.stockQuantity === undefined
    );
  }

  formatPrice(price: number): string {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0
    }).format(price);
  }

  formatDate(dateStr?: string): string {
    if (!dateStr) return '—';
    return new Date(dateStr).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
  }

  private showSuccess(msg: string): void {
    this.successMessage.set(msg);
    setTimeout(() => {
      this.successMessage.set(null);
    }, 4000);
  }
}
