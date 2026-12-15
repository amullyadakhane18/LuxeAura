import { Component, inject, signal, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { JewelleryService, BagItem } from '../../services/jewellery.service';
import { getProductStock, isOutOfStock as checkIsOutOfStock } from '../../services/cart-storage.utils';
import { Product } from '../../models/jewellery.model';
import { AuthService } from '../../core/services/auth.service';

export interface MegaCategoryColumn {
  title: string;
  items: Array<{
    name: string;
    targetId: string;
    route?: string;
  }>;
}

export interface MegaEditorialPromo {
  label: string;
  title: string;
  image: string;
  alt: string;
  targetId: string;
  route?: string;
}

@Component({
  selector: 'app-navbar',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule],
  templateUrl: './navbar.component.html',
  styleUrl: './navbar.component.css'
})
export class NavbarComponent {
  private readonly jewelleryService = inject(JewelleryService);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  get isCustomerAuthenticated(): boolean {
    return this.authService.isLoggedIn();
  }

  // Responsive & Interactive UI Signals
  readonly isMobileMenuOpen = signal<boolean>(false);
  readonly isSearchOpen = signal<boolean>(false);
  readonly searchQuery = signal<string>('');
  readonly isCollectionsDropdownOpen = signal<boolean>(false);
  readonly isScrolled = signal<boolean>(false);
  readonly mobileCollectionsAccordionOpen = signal<boolean>(false);
  readonly mobileOpenCategories = signal<Record<string, boolean>>({
    JEWELLERY: true,
    ACCESSORIES: false,
    EXPLORE: false
  });

  // Mega Categories strictly specified with dedicated routes
  readonly megaCategories: MegaCategoryColumn[] = [
    {
      title: 'JEWELLERY',
      items: [
        { name: 'Earrings', targetId: 'featured-creations', route: '/jewellery/earrings' },
        { name: 'Necklaces', targetId: 'the-gold-edit', route: '/jewellery/necklaces' },
        { name: 'Rings', targetId: 'diamond-stories', route: '/jewellery/rings' }
      ]
    },
    {
      title: 'ACCESSORIES',
      items: [
        { name: 'Bracelets', targetId: 'modern-heirlooms', route: '/collection/bracelets' },
        { name: 'Bangles', targetId: 'the-gold-edit', route: '/collection/bangles' },
        { name: 'Pendants', targetId: 'featured-creations', route: '/collection/pendants' }
      ]
    },
    {
      title: 'EXPLORE',
      items: [
        { name: 'New Arrivals', targetId: 'featured-creations', route: '/collection/new-arrivals' },
        { name: 'Best Sellers', targetId: 'signature-collections', route: '/collection/best-sellers' }
      ]
    }
  ];

  // Two Editorial Promotional Image Sections strictly specified
  readonly editorialPromos: MegaEditorialPromo[] = [
    {
      label: 'TRENDING',
      title: 'Timeless Gold',
      image: 'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?auto=format&fit=crop&w=800&q=85',
      alt: 'LuxeAura 22K Hallmarked Indian Heritage Gold Jewellery',
      targetId: 'the-gold-edit',
      route: '/jewellery/gold'
    },
    {
      label: 'NEW ARRIVALS',
      title: 'The Diamond Vault',
      image: 'https://images.unsplash.com/photo-1603561591411-07134e71a2a9?auto=format&fit=crop&w=800&q=85',
      alt: 'LuxeAura GIA Certified Solitaires and Premium Diamond Jewellery',
      targetId: 'diamond-stories',
      route: '/jewellery/diamond'
    }
  ];

  readonly isBagDrawerOpen = this.jewelleryService.isBagDrawerOpen;
  readonly isWishlistDrawerOpen = this.jewelleryService.isWishlistDrawerOpen;

  @HostListener('window:scroll')
  onWindowScroll() {
    this.isScrolled.set(window.scrollY > 40);
  }

  // Getters from JewelleryService
  get wishlistCount(): number {
    return this.wishlistProducts.length;
  }

  get wishlistItems(): string[] {
    return this.jewelleryService.curatedList();
  }

  get wishlistProducts(): Product[] {
    return this.jewelleryService.getWishlistProducts();
  }

  get bagCount(): number {
    return this.jewelleryService.bagItems().reduce((acc, item) => acc + item.quantity, 0);
  }

  get bagItems() {
    return this.jewelleryService.bagItems();
  }

  get bagSubtotal(): string {
    return this.jewelleryService.formattedBagSubtotal;
  }

  // Navigation Dropdown Handlers
  openDropdown() {
    this.isCollectionsDropdownOpen.set(true);
  }

  closeDropdown() {
    this.isCollectionsDropdownOpen.set(false);
  }

  toggleDropdown() {
    this.isCollectionsDropdownOpen.update(v => !v);
  }

  toggleMobileCollectionsAccordion() {
    this.mobileCollectionsAccordionOpen.update(v => !v);
  }

  // Mobile Menu Handlers
  toggleMobileMenu() {
    this.isMobileMenuOpen.update(v => !v);
  }

  closeMobileMenu() {
    this.isMobileMenuOpen.set(false);
  }

  // Search Handlers
  toggleSearch() {
    this.isSearchOpen.update(v => !v);
    if (!this.isSearchOpen()) {
      this.searchQuery.set('');
    }
  }

  onSearchSubmit() {
    const q = this.searchQuery().trim();
    if (q) {
      this.isSearchOpen.set(false);
      this.closeMobileMenu();
      this.router.navigate(['/collections'], { queryParams: { search: q } }).then(() => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
  }

  // Modal & Drawer Toggles
  openAppointment() {
    this.jewelleryService.openAppointmentModal();
    this.closeMobileMenu();
  }

  toggleWishlistDrawer() {
    if (this.isWishlistDrawerOpen()) {
      this.jewelleryService.closeWishlistDrawer();
    } else {
      this.jewelleryService.openWishlistDrawer();
      this.closeMobileMenu();
    }
  }

  closeWishlistDrawer() {
    this.jewelleryService.closeWishlistDrawer();
  }

  toggleBagDrawer() {
    if (this.isBagDrawerOpen()) {
      this.jewelleryService.closeBagDrawer();
    } else {
      this.jewelleryService.openBagDrawer();
      this.closeMobileMenu();
    }
  }

  closeBagDrawer() {
    this.jewelleryService.closeBagDrawer();
  }

  canIncreaseBagQty(item: BagItem): boolean {
    const prod = this.jewelleryService.getProductById(item.product.id) || item.product;
    const liveStock = getProductStock(prod);
    if (
      checkIsOutOfStock(prod) ||
      (prod.availability && prod.availability !== 'In Stock') ||
      prod.inventorySetupRequired
    ) {
      return false;
    }
    const maxStock =
      typeof liveStock === 'number' && liveStock > 0
        ? Math.min(20, liveStock)
        : 20;
    const totalForSku = this.bagItems
      .filter(i => i.product.id === item.product.id)
      .reduce((sum, i) => sum + i.quantity, 0);
    return totalForSku < maxStock;
  }

  isProductOutOfStock(product: Product): boolean {
    const prod = this.jewelleryService.getProductById(product.id) || product;
    return (
      checkIsOutOfStock(prod) ||
      (!!prod.availability && prod.availability !== 'In Stock') ||
      !!prod.inventorySetupRequired
    );
  }

  get hasOutOfStockBagItems(): boolean {
    return this.bagItems.some(item => this.isProductOutOfStock(item.product));
  }

  increaseBagQty(item: BagItem) {
    if (!this.canIncreaseBagQty(item)) return;
    this.jewelleryService.updateBagItemQuantity(item.product.id, item.selectedSize, 1);
  }

  decreaseBagQty(item: BagItem) {
    this.jewelleryService.updateBagItemQuantity(item.product.id, item.selectedSize, -1);
  }

  removeItemFromBag(productId: string, selectedSize?: string) {
    this.jewelleryService.removeFromBag(productId, selectedSize);
  }

  removeFromWishlist(title: string) {
    this.jewelleryService.toggleCurated(title);
  }

  moveWishlistToBag(product: Product) {
    this.jewelleryService.moveToBagFromWishlist(product);
  }

  isProductInWishlistList(title: string): boolean {
    return this.wishlistProducts.some(p => p.title.toLowerCase() === title.toLowerCase());
  }

  viewProduct(productId: string) {
    this.closeBagDrawer();
    this.closeWishlistDrawer();
    this.closeMobileMenu();
    this.router.navigate(['/product', productId]).then(() => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  // Mega Dropdown & Mobile Collapsible Category Handlers
  toggleMobileCategory(title: string, event?: Event) {
    if (event) {
      event.stopPropagation();
    }
    this.mobileOpenCategories.update(state => ({
      ...state,
      [title]: !state[title]
    }));
  }

  isMobileCategoryOpen(title: string): boolean {
    return !!this.mobileOpenCategories()[title];
  }

  navigateTo(targetId: string = 'signature-collections', event?: Event, route?: string) {
    if (event) {
      event.stopPropagation();
    }
    this.closeDropdown();
    this.closeMobileMenu();

    if (route) {
      this.router.navigateByUrl(route).then(() => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
      return;
    }

    if (this.router.url !== '/') {
      this.router.navigate(['/']).then(() => {
        setTimeout(() => {
          const element = document.getElementById(targetId);
          if (element) {
            element.scrollIntoView({ behavior: 'smooth' });
          } else {
            this.scrollToTop();
          }
        }, 120);
      });
      return;
    }

    const element = document.getElementById(targetId);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth' });
    } else {
      this.scrollToTop();
    }
  }

  onSubcategoryClick(subcategory: string, targetId: string = 'signature-collections', event?: Event) {
    this.navigateTo(targetId, event);
  }

  onCategoryClick(targetId: string = 'signature-collections', event?: Event) {
    this.navigateTo(targetId, event);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (this.isCollectionsDropdownOpen() && !target.closest('.has-dropdown')) {
      this.closeDropdown();
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKey() {
    this.closeDropdown();
    this.closeMobileMenu();
    this.closeWishlistDrawer();
    this.closeBagDrawer();
  }

  // Smooth Scroll & Category Navigation
  scrollToTop() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    this.closeMobileMenu();
    this.closeDropdown();
  }

  scrollToSection(sectionId: string) {
    this.closeMobileMenu();
    this.closeDropdown();
    if (this.router.url !== '/') {
      this.router.navigate(['/']).then(() => {
        setTimeout(() => {
          const element = document.getElementById(sectionId);
          if (element) {
            element.scrollIntoView({ behavior: 'smooth' });
          }
        }, 120);
      });
      return;
    }
    const element = document.getElementById(sectionId);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth' });
    }
  }

  scrollToCategory(categorySlug: string) {
    this.closeMobileMenu();
    this.closeDropdown();
    if (this.router.url !== '/') {
      this.router.navigate(['/']).then(() => {
        setTimeout(() => {
          const element = document.getElementById('signature-collections');
          if (element) {
            element.scrollIntoView({ behavior: 'smooth' });
          }
        }, 120);
      });
      return;
    }
    // Smoothly scroll to the corresponding signature collection or creations view
    const element = document.getElementById('signature-collections');
    if (element) {
      element.scrollIntoView({ behavior: 'smooth' });
    }
  }

  selectCollection(collectionType: string) {
    this.closeDropdown();
    this.closeMobileMenu();
    const element = document.getElementById('signature-collections');
    if (element) {
      element.scrollIntoView({ behavior: 'smooth' });
    }
  }
}
