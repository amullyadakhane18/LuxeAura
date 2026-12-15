import { Component, input, output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { AdminAuthService } from '../../services/admin-auth.service';

interface NavItem {
  label: string;
  route: string;
  icon: string;
  badge?: string;
}

@Component({
  selector: 'app-admin-sidebar',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.css'
})
export class AdminSidebarComponent {
  private readonly authService = inject(AdminAuthService);

  isOpen = input<boolean>(true);
  isCollapsed = input<boolean>(false);
  closeSidebar = output<void>();

  readonly currentUser = this.authService.currentUser;

  readonly navItems: NavItem[] = [
    { label: 'Dashboard', route: '/admin/dashboard', icon: 'dashboard' },
    { label: 'Products', route: '/admin/products', icon: 'gem' },
    { label: 'Categories', route: '/admin/categories', icon: 'layers' },
    { label: 'Orders', route: '/admin/orders', icon: 'shopping-bag' },
    { label: 'Customers', route: '/admin/customers', icon: 'users' }
  ];

  onNavigate(): void {
    if (window.innerWidth <= 768) {
      this.closeSidebar.emit();
    }
  }

  logout(): void {
    this.authService.logout();
  }
}
