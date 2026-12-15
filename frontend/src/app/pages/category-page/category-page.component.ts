import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterModule, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { JewelleryService } from '../../services/jewellery.service';
import {
  Product,
  CategoryShortcut,
  AdminCategory,
  JewelleryCategorySlug
} from '../../models/jewellery.model';
import { CATEGORY_DATA } from '../../data/jewellery-categories.data';
import { ProductCardComponent } from '../../components/product-card/product-card.component';

type SortOption = 'featured' | 'newest' | 'price-asc' | 'price-desc' | 'bestsellers';

@Component({
  selector: 'app-category-page',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, ProductCardComponent],
  templateUrl: './category-page.component.html',
  styleUrl: './category-page.component.css'
})
export class CategoryPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly jewelleryService = inject(JewelleryService);
  // Category Configuration
  readonly currentSlug = signal<JewelleryCategorySlug>('earrings');

  // Get category data from backend
  readonly categoryData = computed<AdminCategory>(() => {
    const slug = this.currentSlug();

    // First priority: Backend category data
    const backendCategory = this.jewelleryService.apiCategories()
      .find(category => category.slug === slug);

    if (backendCategory) {
      return backendCategory;
    }

    // Metadata fallback while backend categories are loading
    const fallback =
      slug === 'earrings' || slug === 'necklaces' || slug === 'rings'
        ? CATEGORY_DATA[slug]
        : CATEGORY_DATA.earrings;

    return {
      name: slug,
      slug: slug,
      isActive: true,
      hero: fallback.hero,
      shortcuts: fallback.shortcuts
    };
  });
 
  // Filter State
  readonly selectedType = signal<string>('All');
  readonly selectedPriceRange = signal<string>('all');
  readonly selectedMaterial = signal<string>('All');
  readonly selectedAvailability = signal<string>('All');
  readonly selectedSort = signal<SortOption>('featured');

  // UI State
  readonly isFilterDrawerOpen = signal<boolean>(false);
  readonly isFilterBarExpanded = signal<boolean>(false);

  // Material Options
  readonly materialOptions = [
    'All',
    '22K Yellow Gold',
    '18K White Gold',
    '18K Rose Gold',
    'Platinum 950'
  ];

  // Price Range Options
  readonly priceRangeOptions = [
    { label: 'All Prices', value: 'all' },
    { label: 'Under ₹2,00,000', value: 'under-200k' },
    { label: '₹2,00,000 – ₹5,00,000', value: '200k-500k' },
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
    if (this.selectedPriceRange() !== 'all') count++;
    if (this.selectedMaterial() !== 'All') count++;
    if (this.selectedAvailability() !== 'All') count++;
    return count;
  });

  // Filtered & Sorted Products for Current Category only
  readonly filteredProducts = computed<Product[]>(() => {
    
    const slug = this.currentSlug();

    const backendProducts = this.jewelleryService.apiProducts();

    let list = backendProducts.filter(
      product => product.categorySlug === slug
    );
    // Filter by Type / Subcategory
    const type = this.selectedType();
    if (type !== 'All') {
      list = list.filter(p => p.subCategory === type);
    }

    // Filter by Price Range
    const priceRange = this.selectedPriceRange();
    if (priceRange === 'under-200k') {
      list = list.filter(p => p.priceINR < 200000);
    } else if (priceRange === '200k-500k') {
      list = list.filter(p => p.priceINR >= 200000 && p.priceINR <= 500000);
    } else if (priceRange === '500k-1m') {
      list = list.filter(p => p.priceINR > 500000 && p.priceINR <= 1000000);
    } else if (priceRange === 'above-1m') {
      list = list.filter(p => p.priceINR > 1000000);
    }

    // Filter by Material
    const mat = this.selectedMaterial();
    if (mat !== 'All') {
      list = list.filter(p => p.material.toLowerCase().includes(mat.toLowerCase()));
    }

    // Filter by Availability
    const avail = this.selectedAvailability();
    if (avail !== 'All') {
      list = list.filter(p => p.availability === avail);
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
      // 'featured' - prioritizes editorial choices and bestsellers
      list.sort((a, b) => (b.isEditorialChoice ? 1 : 0) - (a.isEditorialChoice ? 1 : 0));
    }

    return list;
  });

  // Related products for "Complete Your Look"
  readonly relatedProducts = computed<Product[]>(() => {
    const currentProducts = this.filteredProducts();
    const currentProductIds = currentProducts.map(product => product.id);

    const allProducts = this.jewelleryService.apiProducts();

    const related = allProducts.filter(product =>
      product.categorySlug !== this.currentSlug() &&
      product.relatedProductIds?.some(id => currentProductIds.includes(id))
    );

    return related.slice(0, 4);
  });

  constructor() {
    this.route.paramMap.subscribe(params => {
      const catParam = params.get('category');

      if (catParam && this.isJewelleryCategorySlug(catParam)) {
        this.setCategory(catParam);
      } else if (
        catParam === 'gold' ||
        catParam === 'silver' ||
        catParam === 'diamond'
      ) {
        this.router.navigate(['/jewellery', catParam]);
      }
    });

    this.route.data.subscribe(data => {
      const slug = data['categorySlug'];

      if (
        typeof slug === 'string' &&
        this.isJewelleryCategorySlug(slug)
      ) {
        this.setCategory(slug);
      }
    });
  }
  ngOnInit(): void {
    this.jewelleryService.refreshProducts();
  }

  private isJewelleryCategorySlug(
    slug: string
  ): slug is JewelleryCategorySlug {
    return [
      'earrings',
      'necklaces',
      'rings',
      'bracelets',
      'bangles',
      'pendants'
    ].includes(slug);
  }

  setCategory(slug: JewelleryCategorySlug) {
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
    this.selectedPriceRange.set('all');
    this.selectedMaterial.set('All');
    this.selectedAvailability.set('All');
  }

  clearTypeFilter() {
    this.selectedType.set('All');
  }

  clearPriceFilter() {
    this.selectedPriceRange.set('all');
  }

  clearMaterialFilter() {
    this.selectedMaterial.set('All');
  }

  clearAvailabilityFilter() {
    this.selectedAvailability.set('All');
  }

  scrollToCollection() {
    const el = document.getElementById('collection-grid-anchor');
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
