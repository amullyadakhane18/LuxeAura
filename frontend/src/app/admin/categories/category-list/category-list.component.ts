import { Component, OnInit, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { AdminApiService } from '../../services/admin-api.service';
import { AdminCategory } from '../../models/admin.model';

@Component({
  selector: 'app-admin-category-list',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './category-list.component.html',
  styleUrl: './category-list.component.css'
})
export class AdminCategoryListComponent implements OnInit {
  private readonly adminApi = inject(AdminApiService);

  readonly categories = signal<AdminCategory[]>([]);
  readonly isLoading = signal<boolean>(true);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);

  // Deactivate modal state
  readonly categoryToDeactivate = signal<AdminCategory | null>(null);
  readonly isDeactivating = signal<boolean>(false);

  ngOnInit(): void {
    this.fetchCategories();
  }

  fetchCategories(): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    this.adminApi.getCategories(true).subscribe({
      next: (response) => {
        if (response.success) {
          this.categories.set(response.categories || []);
        } else {
          this.errorMessage.set('Failed to retrieve categories from archive.');
        }
        this.isLoading.set(false);
      },
      error: (error) => {
        console.error('Fetch categories error:', error);
        this.errorMessage.set(error.error?.message || 'Error communicating with atelier server.');
        this.isLoading.set(false);
      }
    });
  }

  confirmDeactivate(cat: AdminCategory): void {
    this.categoryToDeactivate.set(cat);
  }

  cancelDeactivate(): void {
    this.categoryToDeactivate.set(null);
  }

  executeDeactivate(): void {
    const cat = this.categoryToDeactivate();
    if (!cat) return;

    this.isDeactivating.set(true);

    this.adminApi.deleteCategory(cat._id).subscribe({
      next: () => {
        this.isDeactivating.set(false);
        this.categoryToDeactivate.set(null);
        this.showSuccess(`Category "${cat.name}" deactivated.`);
        this.fetchCategories();
      },
      error: (error) => {
        this.isDeactivating.set(false);
        this.errorMessage.set(error.error?.message || 'Failed to deactivate category.');
      }
    });
  }

  reactivateCategory(cat: AdminCategory): void {
    this.adminApi.updateCategory(cat._id, { isActive: true }).subscribe({
      next: () => {
        this.showSuccess(`Category "${cat.name}" restored to active.`);
        this.fetchCategories();
      },
      error: (error) => {
        this.errorMessage.set(error.error?.message || 'Failed to reactivate category.');
      }
    });
  }

  private showSuccess(msg: string): void {
    this.successMessage.set(msg);
    setTimeout(() => {
      this.successMessage.set(null);
    }, 4000);
  }
}
