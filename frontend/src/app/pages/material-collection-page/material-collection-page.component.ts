import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterModule, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { JewelleryService } from '../../services/jewellery.service';
import { Product, CategoryPageData, CategoryShortcut } from '../../models/jewellery.model';
import { MATERIAL_DATA } from '../../data/jewellery-materials.data';
import { ProductCardComponent } from '../../components/product-card/product-card.component';

export type MaterialType = 'gold' | 'silver' | 'diamond';
export type MaterialSortOption = 'featured' | 'newest' | 'price-asc' | 'price-desc' | 'bestsellers';

@Component({
  selector: 'app-material-collection-page',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, ProductCardComponent],
  templateUrl: './material-collection-page.component.html',
  styleUrl: './material-collection-page.component.css'
})
export class MaterialCollectionPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly jewelleryService = inject(JewelleryService);

  readonly currentMaterial = signal<MaterialType>('gold');

  readonly materialData = computed<CategoryPageData>(() => {
    const mat = this.currentMaterial();
    return MATERIAL_DATA[mat] || MATERIAL_DATA.gold;
  });

  // Filter State
  readonly selectedCategory = signal<string>('All');
  readonly selectedPriceRange = signal<string>('all');
  readonly selectedPurity = signal<string>('All');
  readonly selectedAvailability = signal<string>('All');
  readonly selectedSort = signal<MaterialSortOption>('featured');

  // UI State
  readonly isFilterDrawerOpen = signal<boolean>(false);
  readonly isFilterBarExpanded = signal<boolean>(false);

  // Category Options tailored for current material
  readonly categoryOptions = computed<string[]>(() => {
    const mat = this.currentMaterial();
    if (mat === 'diamond') {
      return ['All', 'Earrings', 'Necklaces', 'Rings', 'Bracelets', 'Pendants'];
    }
    return ['All', 'Earrings', 'Necklaces', 'Rings', 'Bracelets', 'Bangles', 'Pendants'];
  });

  // Purity / Sub-material options tailored for each material
  readonly purityOptions = computed<string[]>(() => {
    const mat = this.currentMaterial();
    if (mat === 'gold') {
      return ['All', '22K Yellow Gold', '18K Yellow Gold', '22K Antique Finish'];
    } else if (mat === 'silver') {
      return ['All', '925 Sterling Silver', '925 Oxidized Silver', '925 Fine Silver'];
    } else {
      return ['All', 'Platinum 950', '18K White Gold', '18K Rose Gold'];
    }
  });

  // Price range options tailored to material value tier
  readonly priceRangeOptions = computed<Array<{ label: string; value: string }>>(() => {
    const mat = this.currentMaterial();
    if (mat === 'silver') {
      return [
        { label: 'All Prices', value: 'all' },
        { label: 'Under ₹25,000', value: 'under-25k' },
        { label: '₹25,000 – ₹40,000', value: '25k-40k' },
        { label: '₹40,000 – ₹60,000', value: '40k-60k' },
        { label: 'Above ₹60,000', value: 'above-60k' }
      ];
    } else if (mat === 'diamond') {
      return [
        { label: 'All Prices', value: 'all' },
        { label: 'Under ₹5,00,000', value: 'under-500k' },
        { label: '₹5,00,000 – ₹10,00,000', value: '500k-1m' },
        { label: '₹10,00,000 – ₹15,00,000', value: '1m-1.5m' },
        { label: 'Above ₹15,00,000', value: 'above-1.5m' }
      ];
    } else {
      return [
        { label: 'All Prices', value: 'all' },
        { label: 'Under ₹3,00,000', value: 'under-300k' },
        { label: '₹3,00,000 – ₹6,00,000', value: '300k-600k' },
        { label: '₹6,00,000 – ₹10,00,000', value: '600k-1m' },
        { label: 'Above ₹10,00,000', value: 'above-1m' }
      ];
    }
  });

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
    if (this.selectedCategory() !== 'All') count++;
    if (this.selectedPriceRange() !== 'all') count++;
    if (this.selectedPurity() !== 'All') count++;
    if (this.selectedAvailability() !== 'All') count++;
    return count;
  });

  // Strictly filter products of ONLY the current material
  readonly filteredProducts = computed<Product[]>(() => {
    const mat = this.currentMaterial();

    // Get products only from backend
    let list = this.jewelleryService.apiProducts().filter(
      product => product.materialCategory?.toLowerCase() === mat
    );

    // Filter by Category
    const cat = this.selectedCategory();
    if (cat !== 'All') {
      list = list.filter(p => p.category.toLowerCase() === cat.toLowerCase());
    }

    // Filter by Purity
    const purity = this.selectedPurity();
    if (purity !== 'All') {
      list = list.filter(p => 
        p.material.toLowerCase().includes(purity.toLowerCase()) || 
        p.karat.toLowerCase().includes(purity.toLowerCase())
      );
    }

    // Filter by Availability
    const avail = this.selectedAvailability();
    if (avail !== 'All') {
      list = list.filter(p => p.availability === avail);
    }

    // Filter by Price Range
    const priceRange = this.selectedPriceRange();
   

    if (mat === 'silver') {
      if (priceRange === 'under-25k') list = list.filter(p => p.priceINR < 25000);
      else if (priceRange === '25k-40k') list = list.filter(p => p.priceINR >= 25000 && p.priceINR <= 40000);
      else if (priceRange === '40k-60k') list = list.filter(p => p.priceINR > 40000 && p.priceINR <= 60000);
      else if (priceRange === 'above-60k') list = list.filter(p => p.priceINR > 60000);
    } else if (mat === 'diamond') {
      if (priceRange === 'under-500k') list = list.filter(p => p.priceINR < 500000);
      else if (priceRange === '500k-1m') list = list.filter(p => p.priceINR >= 500000 && p.priceINR <= 1000000);
      else if (priceRange === '1m-1.5m') list = list.filter(p => p.priceINR > 1000000 && p.priceINR <= 1500000);
      else if (priceRange === 'above-1.5m') list = list.filter(p => p.priceINR > 1500000);
    } else {
      if (priceRange === 'under-300k') list = list.filter(p => p.priceINR < 300000);
      else if (priceRange === '300k-600k') list = list.filter(p => p.priceINR >= 300000 && p.priceINR <= 600000);
      else if (priceRange === '600k-1m') list = list.filter(p => p.priceINR > 600000 && p.priceINR <= 1000000);
      else if (priceRange === 'above-1m') list = list.filter(p => p.priceINR > 1000000);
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
    const mat = this.currentMaterial();

    return this.jewelleryService.apiProducts()
      .filter(product =>
        product.materialCategory?.toLowerCase() === mat
      )
      .slice(0, 4);
  });
  

  constructor() {
    this.route.paramMap.subscribe(params => {
      const matParam = params.get('material') as MaterialType | null;
      if (matParam && (matParam === 'gold' || matParam === 'silver' || matParam === 'diamond')) {
        this.setMaterial(matParam);
      }
    });

    this.route.data.subscribe(data => {
      if (data && data['material']) {
        this.setMaterial(data['material']);
      }
    });
  }

  ngOnInit(): void {
    this.jewelleryService.refreshProducts();
  }

  setMaterial(mat: MaterialType) {
    this.currentMaterial.set(mat);
    this.resetFilters();
  }

  selectShortcut(shortcut: CategoryShortcut) {
    if (this.selectedCategory() === shortcut.filterType) {
      this.selectedCategory.set('All');
    } else {
      this.selectedCategory.set(shortcut.filterType);
    }
    this.scrollToCollection();
  }

  isShortcutActive(shortcut: CategoryShortcut): boolean {
    return this.selectedCategory() === shortcut.filterType;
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
    this.selectedCategory.set('All');
    this.selectedPriceRange.set('all');
    this.selectedPurity.set('All');
    this.selectedAvailability.set('All');
  }

  clearCategoryFilter() {
    this.selectedCategory.set('All');
  }

  clearPriceFilter() {
    this.selectedPriceRange.set('all');
  }

  clearPurityFilter() {
    this.selectedPurity.set('All');
  }

  clearAvailabilityFilter() {
    this.selectedAvailability.set('All');
  }

  scrollToCollection() {
    const el = document.getElementById('material-collection-grid-anchor');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  }

  getPriceRangeLabel(): string {
    const match = this.priceRangeOptions().find(p => p.value === this.selectedPriceRange());
    return match ? match.label : '';
  }

  openAppointment() {
    this.jewelleryService.openAppointmentModal();
  }
}
