import { Component, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router, NavigationEnd, ActivatedRoute } from '@angular/router';
import { filter } from 'rxjs';
import { AdminSidebarComponent } from '../components/sidebar/sidebar.component';
import { AdminHeaderComponent } from '../components/header/header.component';

@Component({
  selector: 'app-admin-layout',
  standalone: true,
  imports: [CommonModule, RouterModule, AdminSidebarComponent, AdminHeaderComponent],
  templateUrl: './admin-layout.component.html',
  styleUrl: './admin-layout.component.css'
})
export class AdminLayoutComponent {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly isSidebarOpen = signal<boolean>(false);
  readonly isSidebarCollapsed = signal<boolean>(
    typeof window !== 'undefined' && window.innerWidth <= 1024 && window.innerWidth > 768
  );
  readonly currentPageTitle = signal<string>('Atelier Dashboard');

  constructor() {
    this.updateTitle();

    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd)
    ).subscribe(() => {
      this.updateTitle();
    });
  }

  toggleSidebar(): void {
    if (typeof window !== 'undefined' && window.innerWidth <= 768) {
      this.isSidebarOpen.update(v => !v);
    } else {
      this.isSidebarCollapsed.update(v => !v);
    }
  }

  closeSidebar(): void {
    this.isSidebarOpen.set(false);
  }

  private updateTitle(): void {
    const url = this.router.url;
    if (url.includes('/admin/products/add')) {
      this.currentPageTitle.set('Add New Creation');
    } else if (url.includes('/admin/products/edit')) {
      this.currentPageTitle.set('Edit Masterpiece');
    } else if (url.includes('/admin/products')) {
      this.currentPageTitle.set('Masterpiece Archive');
    } else if (url.includes('/admin/categories/add')) {
      this.currentPageTitle.set('Add Category');
    } else if (url.includes('/admin/categories/edit')) {
      this.currentPageTitle.set('Edit Category');
    } else if (url.includes('/admin/categories')) {
      this.currentPageTitle.set('Category Curation');
    } else if (url.includes('/admin/orders')) {
      this.currentPageTitle.set('Orders & Commissions');
    } else if (url.includes('/admin/customers')) {
      this.currentPageTitle.set('Clientele Archive');
    } else {
      this.currentPageTitle.set('Atelier Dashboard');
    }
  }
}
