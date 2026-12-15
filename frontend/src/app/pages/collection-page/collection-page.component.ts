import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterModule, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { JewelleryService } from '../../services/jewellery.service';
import { Product, CategoryPageData, CategoryShortcut } from '../../models/jewellery.model';
import { COLLECTIONS_DATA } from '../../data/jewellery-collections.data';
import { ProductCardComponent } from '../../components/product-card/product-card.component';

export type CollectionSortOption = 'featured' | 'newest' | 'price-asc' | 'price-desc' | 'bestsellers';

@Component({
  selector: 'app-collection-page',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, ProductCardComponent],
  templateUrl: './collection-page.component.html',
  styleUrl: './collection-page.component.css'
})
export class CollectionPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly jewelleryService = inject(JewelleryService);

  readonly currentSlug = signal<string>('bracelets');
  readonly searchQuery = signal<string>('');

  readonly collectionData = computed<CategoryPageData>(() => {
    const slug = this.currentSlug();
    return COLLECTIONS_DATA[slug] || COLLECTIONS_DATA['bracelets'];
  });

  // Filter State
  readonly selectedType = signal<string>('All');
  readonly selectedMaterial = signal<string>('All');
  readonly selectedPriceRange = signal<string>('all');
  readonly selectedAvailability = signal<string>('All');
  readonly selectedSort = signal<CollectionSortOption>('featured');

  // UI State
  readonly isFilterDrawerOpen = signal<boolean>(false);
  readonly isFilterBarExpanded = signal<boolean>(false);

  // Material Filter Options
  readonly materialOptions = [
    'All',
    'Gold',
    'Silver',
    'Diamond'
  ];

  // Price Range Options
  readonly priceRangeOptions = [
    { label: 'All Prices', value: 'all' },
    { label: 'Under ₹1,00,000', value: 'under-100k' },
    { label: '₹1,00,000 – ₹5,00,000', value: '100k-500k' },
    { label: '₹5,00,000 – ₹10,00,000', value: '500k-1m' },
    { label: 'Above ₹10,00,000', value: 'above-1m' }
  ];

  // Availability Options
  readonly availabilityOptions = [
    'All',
    'In Stock',
    'Available in Salon',
    'Made to Order'
  ];

  // Active filter count
  readonly activeFilterCount = computed<number>(() => {
    let count = 0;
    if (this.selectedType() !== 'All') count++;
    if (this.selectedMaterial() !== 'All') count++;
    if (this.selectedPriceRange() !== 'all') count++;
    if (this.selectedAvailability() !== 'All') count++;
    return count;
  });

  // Filtered & Sorted Products
  readonly filteredProducts = computed<Product[]>(() => {
    const q = this.searchQuery().trim().toLowerCase();
    let list: Product[];

    if (q) {
      // Cross-collection search across MongoDB products
      const all = this.jewelleryService.apiProducts();
      list = all.filter(p => 
        p.title.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.subCategory && p.subCategory.toLowerCase().includes(q)) ||
        p.material.toLowerCase().includes(q) ||
        p.gemstone.toLowerCase().includes(q) ||
        p.karat.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
      );
    } else {
      const slug = this.currentSlug();
      const all = this.jewelleryService.apiProducts();

      if (slug === 'new-arrivals') {
        list = all.filter(p => p.badge === 'New Arrival');
      } else if (slug === 'best-sellers') {
        list = all.filter(p => p.badge === 'Bestseller');
      } else if (slug === 'all') {
        list = [...all];
      } else {
        list = all.filter(
          p => p.categorySlug === slug || p.category.toLowerCase() === slug.toLowerCase()
        );
      }
    }

    // Filter by Type / Subcategory / Category
    const type = this.selectedType();
    if (type !== 'All') {
      list = list.filter(p => 
        p.subCategory === type || 
        p.category.toLowerCase() === type.toLowerCase()
      );
    }

    // Filter by Material Category
    const mat = this.selectedMaterial();
    if (mat !== 'All') {
      list = list.filter(p => {
        if (mat === 'Gold') return p.materialCategory === 'gold' || p.material.toLowerCase().includes('gold');
        if (mat === 'Silver') return p.materialCategory === 'silver' || p.material.toLowerCase().includes('silver');
        if (mat === 'Diamond') return p.materialCategory === 'diamond' || p.material.toLowerCase().includes('diamond') || p.gemstone.toLowerCase().includes('diamond');
        return true;
      });
    }

    // Filter by Availability
    const avail = this.selectedAvailability();
    if (avail !== 'All') {
      list = list.filter(p => p.availability === avail);
    }

    // Filter by Price Range
    const priceRange = this.selectedPriceRange();
    if (priceRange === 'under-100k') {
      list = list.filter(p => p.priceINR < 100000);
    } else if (priceRange === '100k-500k') {
      list = list.filter(p => p.priceINR >= 100000 && p.priceINR <= 500000);
    } else if (priceRange === '500k-1m') {
      list = list.filter(p => p.priceINR > 500000 && p.priceINR <= 1000000);
    } else if (priceRange === 'above-1m') {
      list = list.filter(p => p.priceINR > 1000000);
    }

    // Sorting
    const sort = this.selectedSort();
    if (sort === 'price-asc') {
      list.sort((a, b) => a.priceINR - b.priceINR);
    } else if (sort === 'price-desc') {
      list.sort((a, b) => b.priceINR - a.priceINR);
    } else if (sort === 'newest') {
      list.sort((a, b) => (b.badge === 'New Arrival' ? 1 : 0) - (a.badge === 'New Arrival' ? 1 : 0));
    } else if (sort === 'bestsellers') {
      list.sort((a, b) => (b.badge === 'Bestseller' ? 1 : 0) - (a.badge === 'Bestseller' ? 1 : 0));
    } else {
      // 'featured'
      list.sort((a, b) => (b.isEditorialChoice ? 1 : 0) - (a.isEditorialChoice ? 1 : 0));
    }

    return list;
  });

  readonly relatedProducts = computed<Product[]>(() => {
    const all = this.jewelleryService.apiProducts();
    if (all.length === 0) return [];

    const current = this.filteredProducts();
    const currentIds = new Set(current.map(p => p.id));

    const explicitIds = new Set<string>();
    for (const p of current) {
      if (p.relatedProductIds) {
        for (const relId of p.relatedProductIds) {
          if (!currentIds.has(relId)) {
            explicitIds.add(relId);
          }
        }
      }
    }

    const explicit = all.filter(p => explicitIds.has(p.id));
    if (explicit.length > 0) {
      return explicit.slice(0, 4);
    }

    return all.filter(p => !currentIds.has(p.id)).slice(0, 4);
  });

  constructor() {
    this.route.paramMap.subscribe(params => {
      const slugParam = params.get('slug');
      if (slugParam && COLLECTIONS_DATA[slugParam]) {
        this.setSlug(slugParam);
      }
    });

    this.route.data.subscribe(data => {
      if (data && data['collectionSlug']) {
        this.setSlug(data['collectionSlug']);
      }
    });

    this.route.queryParamMap.subscribe(queryParams => {
      const search = queryParams.get('search');
      if (search) {
        this.searchQuery.set(search);
      } else {
        this.searchQuery.set('');
      }
    });
  }

  ngOnInit(): void {
    this.jewelleryService.refreshProducts();
  }

  clearSearch(): void {
    this.searchQuery.set('');
    this.router.navigate([], { queryParams: { search: null }, queryParamsHandling: 'merge' });
  }

  setSlug(slug: string) {
    this.currentSlug.set(slug);
    this.resetFilters();
  }

  selectShortcut(shortcut: CategoryShortcut) {
    if (this.selectedType() === shortcut.filterType) {
      this.selectedType.set('All');
    } else {
      this.selectedType.set(shortcut.filterType);
    }
    this.scrollToCollection();
  }

  isShortcutActive(shortcut: CategoryShortcut): boolean {
    return this.selectedType() === shortcut.filterType;
  }

  openFilterDrawer() {
    this.isFilterDrawerOpen.set(true);
    document.body.style.overflow = 'hidden';
  }

  closeFilterDrawer() {
    this.isFilterDrawerOpen.set(false);
    document.body.style.overflow = '';
  }

  toggleFilterBar() {
    this.isFilterBarExpanded.update(v => !v);
  }

  resetFilters() {
    this.selectedType.set('All');
    this.selectedMaterial.set('All');
    this.selectedPriceRange.set('all');
    this.selectedAvailability.set('All');
  }

  clearTypeFilter() {
    this.selectedType.set('All');
  }

  clearMaterialFilter() {
    this.selectedMaterial.set('All');
  }

  clearPriceFilter() {
    this.selectedPriceRange.set('all');
  }

  clearAvailabilityFilter() {
    this.selectedAvailability.set('All');
  }

  scrollToCollection() {
    const el = document.getElementById('collection-page-grid-anchor');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  }

  getPriceRangeLabel(): string {
    const match = this.priceRangeOptions.find(p => p.value === this.selectedPriceRange());
    return match ? match.label : '';
  }

  openAppointment() {
    this.jewelleryService.openAppointmentModal();
  }
}
