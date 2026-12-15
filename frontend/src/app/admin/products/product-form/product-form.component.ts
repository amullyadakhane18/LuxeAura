import { Component, OnInit, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  FormBuilder,
  FormGroup,
  FormArray,
  ReactiveFormsModule,
  Validators
} from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { AdminApiService } from '../../services/admin-api.service';
import { AdminProduct, ProductSpecification } from '../../models/admin.model';

@Component({
  selector: 'app-admin-product-form',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule],
  templateUrl: './product-form.component.html',
  styleUrl: './product-form.component.css'
})
export class AdminProductFormComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly adminApi = inject(AdminApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly isEditMode = signal<boolean>(false);
  readonly productId = signal<string | null>(null);
  readonly isLoading = signal<boolean>(false);
  readonly isSubmitting = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);
  readonly previewProductId = signal<string | null>(null);
  readonly isLoadingPreviewId = signal<boolean>(false);
  private previewRequestSeq = 0;

  // Organized 3-tab state
  readonly activeTab = signal<'basic' | 'media' | 'specs'>('basic');

  // Cloudinary upload states
  readonly isUploadingMain = signal<boolean>(false);
  readonly isUploadingSecondary = signal<boolean>(false);
  readonly isUploadingGallery = signal<boolean>(false);
  readonly uploadError = signal<string | null>(null);

  readonly productForm: FormGroup;

  // Options
  readonly categoryOptions = [
    { name: 'Earrings', slug: 'earrings' },
    { name: 'Necklaces', slug: 'necklaces' },
    { name: 'Rings', slug: 'rings' },
    { name: 'Bracelets', slug: 'bracelets' },
    { name: 'Bangles', slug: 'bangles' },
    { name: 'Pendants', slug: 'pendants' }
  ];

  readonly materialCategoryOptions = [
    { label: 'Gold Collection', value: 'gold' },
    { label: 'Sterling Silver Collection', value: 'silver' },
    { label: 'Diamond Vault', value: 'diamond' }
  ];

  readonly layoutVariantOptions = [
    { label: 'Featured Wide (Hero Banner)', value: 'featured-wide' },
    { label: 'Tall Editorial (Portrait Masterpiece)', value: 'tall-editorial' },
    { label: 'Compact Offset (Asymmetric Grid)', value: 'compact-offset' },
    { label: 'Panoramic (Full Width Showcase)', value: 'panoramic' }
  ];

  readonly badgeOptions = [
    'None',
    'New Arrival',
    'Bestseller',
    'Pièce Unique',
    'Limited Edition'
  ];

  readonly availabilityOptions = [
    'In Stock',
    'Available in Salon',
    'Made to Order'
  ];

  constructor() {
    this.productForm = this.fb.group({
      id: [{ value: '', disabled: true }],
      title: ['', [Validators.required, Validators.minLength(3)]],
      category: ['Necklaces', Validators.required],
      categorySlug: ['necklaces', Validators.required],
      materialCategory: ['gold', Validators.required],
      subCategory: [''],
      priceINR: [0, [Validators.required, Validators.min(0)]],
      material: ['22K Yellow Gold', Validators.required],
      gemstone: ['Natural Diamond'],
      karat: ['22K'],
      image: ['', [Validators.required, Validators.pattern(/^https?:\/\/.+/)]],
      secondaryImage: [''],
      galleryText: [''],
      description: ['', [Validators.required, Validators.minLength(10)]],
      longDescription: [''],
      specifications: this.fb.array([]),
      availableSizesText: [''],
      careInstructionsText: ['Store in original velvet casing\nClean with soft microfibre cloth\nAvoid exposure to perfumes and water'],
      isEditorial: [false],
      editorialTag: [''],
      layoutVariant: ['tall-editorial'],
      badge: ['New Arrival'],
      availability: ['In Stock'],
      stockQuantity: [null as number | null, [Validators.min(0)]],
      relatedProductIdsText: [''],
      isActive: [true]
    });
  }

  get specificationsArray(): FormArray {
    return this.productForm.get('specifications') as FormArray;
  }

  get galleryUrls(): string[] {
    const raw = this.productForm.get('galleryText')?.value || '';
    return raw
      .split('\n')
      .map((u: string) => u.trim())
      .filter((u: string) => !!u);
  }

  setTab(tab: 'basic' | 'media' | 'specs'): void {
    this.activeTab.set(tab);
  }

  hasTabErrors(tab: 'basic' | 'media' | 'specs'): boolean {
    if (tab === 'basic') {
      return ['title', 'categorySlug', 'materialCategory', 'priceINR', 'material'].some(
        key => {
          const ctrl = this.productForm.get(key);
          return !!ctrl && ctrl.invalid && ctrl.touched;
        }
      );
    }
    if (tab === 'media') {
      return ['image', 'description'].some(key => {
        const ctrl = this.productForm.get(key);
        return !!ctrl && ctrl.invalid && ctrl.touched;
      });
    }
    return this.specificationsArray.invalid && this.specificationsArray.touched;
  }

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      this.isEditMode.set(true);
      this.productId.set(id);
      this.loadProduct(id);
    } else {
      this.addSpecification('Gold Weight', '14.8 grams approx.');
      this.addSpecification('Hallmarking', 'BIS 916 Hallmarked');
      this.addSpecification('Certification', 'GIA / IGI Certified');
      const initialCategory = this.productForm.get('category')?.value || 'Necklaces';
      this.loadNextProductIdPreview(initialCategory);
    }
  }

  skuDisplayValue(): string {
    if (this.isEditMode()) {
      return this.productForm.get('id')?.value || this.productId() || '';
    }
    if (this.previewProductId()) {
      return this.previewProductId()!;
    }
    if (this.isLoadingPreviewId()) {
      return 'Generating next ID...';
    }
    return `Auto-generated (e.g., ${this.getFallbackExampleId()})`;
  }

  private getFallbackExampleId(): string {
    const slug = String(this.productForm.get('categorySlug')?.value || '').toLowerCase();
    const map: Record<string, string> = {
      necklaces: 'NECK-01',
      earrings: 'EARR-01',
      rings: 'RING-01',
      bracelets: 'BRAC-01',
      bangles: 'BRAC-01',
      pendants: 'CHAI-01'
    };
    return map[slug] || 'PROD-01';
  }

  private loadNextProductIdPreview(category: string): void {
    const requestSeq = ++this.previewRequestSeq;
    this.isLoadingPreviewId.set(true);
    this.previewProductId.set(null);

    this.adminApi.getNextProductId(category).subscribe({
      next: (res) => {
        if (requestSeq !== this.previewRequestSeq) return;
        this.isLoadingPreviewId.set(false);
        if (res.success && res.nextId) {
          this.previewProductId.set(res.nextId);
        }
      },
      error: () => {
        if (requestSeq !== this.previewRequestSeq) return;
        this.isLoadingPreviewId.set(false);
        this.previewProductId.set(null);
      }
    });
  }

  addSpecification(label = '', value = ''): void {
    this.specificationsArray.push(
      this.fb.group({
        label: [label, Validators.required],
        value: [value, Validators.required]
      })
    );
  }

  removeSpecification(index: number): void {
    this.specificationsArray.removeAt(index);
  }

  clearImage(targetField: 'main' | 'secondary'): void {
    if (targetField === 'main') {
      this.productForm.patchValue({ image: '' });
      this.productForm.get('image')?.markAsTouched();
    } else {
      this.productForm.patchValue({ secondaryImage: '' });
    }
  }

  removeGalleryImage(index: number): void {
    const urls = this.galleryUrls;
    urls.splice(index, 1);
    this.productForm.patchValue({ galleryText: urls.join('\n') });
  }

  onCategoryChange(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const cat = this.categoryOptions.find(c => c.slug === select.value);
    if (cat) {
      this.productForm.patchValue({
        category: cat.name,
        categorySlug: cat.slug
      });
      if (!this.isEditMode()) {
        this.loadNextProductIdPreview(cat.name);
      }
    }
  }

  loadProduct(id: string): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    this.adminApi.getProductById(id).subscribe({
      next: (response) => {
        if (response.success && response.product) {
          const p = response.product;

          this.specificationsArray.clear();
          if (p.specifications && p.specifications.length > 0) {
            p.specifications.forEach(s => this.addSpecification(s.label, s.value));
          }

          this.productForm.patchValue({
            id: p.id,
            title: p.title,
            category: p.category,
            categorySlug: p.categorySlug || 'necklaces',
            materialCategory: p.materialCategory || 'gold',
            subCategory: p.subCategory || '',
            priceINR: p.priceINR,
            material: p.material || '',
            gemstone: p.gemstone || '',
            karat: p.karat || '',
            image: p.image,
            secondaryImage: p.secondaryImage || '',
            galleryText: (p.gallery || []).join('\n'),
            description: p.description,
            longDescription: p.longDescription || '',
            availableSizesText: (p.availableSizes || []).join(', '),
            careInstructionsText: (p.careInstructions || []).join('\n'),
            isEditorial: Boolean(p.isEditorial ?? p.isEditorialChoice),
            editorialTag: p.editorialTag || '',
            layoutVariant: p.layoutVariant || 'tall-editorial',
            badge: p.badge || 'None',
            availability: p.availability || 'In Stock',
            stockQuantity: typeof p.stockQuantity === 'number' ? p.stockQuantity : null,
            relatedProductIdsText: (p.relatedProductIds || []).join(', '),
            isActive: p.isActive !== false
          });

          this.productForm.get('id')?.disable();
        } else {
          this.errorMessage.set('Masterpiece not found in archive.');
        }
        this.isLoading.set(false);
      },
      error: (error) => {
        console.error('Load product error:', error);
        this.errorMessage.set(error.error?.message || 'Failed to load product details.');
        this.isLoading.set(false);
      }
    });
  }

  handleImageUpload(event: Event, targetField: 'main' | 'secondary' | 'gallery'): void {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;

    const file = input.files[0];

    if (file.size > 5 * 1024 * 1024) {
      this.uploadError.set('File size exceeds 5MB limit. Please select an optimized image.');
      return;
    }

    const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
    if (!validTypes.includes(file.type)) {
      this.uploadError.set('Invalid image format. Allowed: JPG, PNG, WEBP.');
      return;
    }

    this.uploadError.set(null);

    if (targetField === 'main') this.isUploadingMain.set(true);
    if (targetField === 'secondary') this.isUploadingSecondary.set(true);
    if (targetField === 'gallery') this.isUploadingGallery.set(true);

    this.adminApi.uploadImage(file).subscribe({
      next: (res) => {
        if (targetField === 'main') {
          this.isUploadingMain.set(false);
          this.productForm.patchValue({ image: res.imageUrl });
        } else if (targetField === 'secondary') {
          this.isUploadingSecondary.set(false);
          this.productForm.patchValue({ secondaryImage: res.imageUrl });
        } else if (targetField === 'gallery') {
          this.isUploadingGallery.set(false);
          const current = this.productForm.get('galleryText')?.value || '';
          const updated = current ? `${current.trim()}\n${res.imageUrl}` : res.imageUrl;
          this.productForm.patchValue({ galleryText: updated });
        }
        input.value = '';
      },
      error: (err) => {
        console.error('Upload error:', err);
        if (targetField === 'main') this.isUploadingMain.set(false);
        if (targetField === 'secondary') this.isUploadingSecondary.set(false);
        if (targetField === 'gallery') this.isUploadingGallery.set(false);
        this.uploadError.set(err.error?.message || 'Failed to upload to Cloudinary CDN.');
        input.value = '';
      }
    });
  }

  onSubmit(): void {
    this.errorMessage.set(null);
    this.successMessage.set(null);

    if (this.productForm.invalid) {
      this.productForm.markAllAsTouched();
      if (this.hasTabErrors('basic')) {
        this.activeTab.set('basic');
      } else if (this.hasTabErrors('media')) {
        this.activeTab.set('media');
      } else if (this.hasTabErrors('specs')) {
        this.activeTab.set('specs');
      }
      this.errorMessage.set('Please check all highlighted required fields before saving.');
      return;
    }

    this.isSubmitting.set(true);

    const fv = this.productForm.getRawValue();

    const gallery = fv.galleryText
      ? fv.galleryText.split('\n').map((u: string) => u.trim()).filter((u: string) => !!u)
      : [];

    const availableSizes = fv.availableSizesText
      ? fv.availableSizesText.split(',').map((s: string) => s.trim()).filter((s: string) => !!s)
      : [];

    const careInstructions = fv.careInstructionsText
      ? fv.careInstructionsText.split('\n').map((c: string) => c.trim()).filter((c: string) => !!c)
      : [];

    const relatedProductIds = fv.relatedProductIdsText
      ? fv.relatedProductIdsText.split(',').map((r: string) => r.trim()).filter((r: string) => !!r)
      : [];

    const payload: Partial<AdminProduct> = {
      ...(this.isEditMode() && fv.id ? { id: String(fv.id).trim() } : {}),
      title: fv.title.trim(),
      category: fv.category,
      categorySlug: fv.categorySlug,
      materialCategory: fv.materialCategory,
      subCategory: fv.subCategory ? fv.subCategory.trim() : undefined,
      priceINR: Number(fv.priceINR),
      material: fv.material ? fv.material.trim() : undefined,
      gemstone: fv.gemstone ? fv.gemstone.trim() : undefined,
      karat: fv.karat ? fv.karat.trim() : undefined,
      image: fv.image.trim(),
      secondaryImage: fv.secondaryImage ? fv.secondaryImage.trim() : undefined,
      gallery,
      description: fv.description.trim(),
      longDescription: fv.longDescription ? fv.longDescription.trim() : undefined,
      specifications: fv.specifications as ProductSpecification[],
      availableSizes,
      careInstructions,
      isEditorial: !!fv.isEditorial,
      isEditorialChoice: !!fv.isEditorial,
      editorialTag: fv.editorialTag ? fv.editorialTag.trim() : '',
      layoutVariant: fv.layoutVariant,
      badge: fv.badge === 'None' ? undefined : fv.badge,
      availability: fv.availability,
      ...(fv.stockQuantity !== null && fv.stockQuantity !== '' && fv.stockQuantity !== undefined
        ? { stockQuantity: Math.floor(Number(fv.stockQuantity)) }
        : {}),
      relatedProductIds,
      isActive: !!fv.isActive
    };

    if (this.isEditMode() && this.productId()) {
      this.adminApi.updateProduct(this.productId()!, payload).subscribe({
        next: () => {
          this.isSubmitting.set(false);
          this.successMessage.set('Masterpiece updated successfully in Maison archive.');
          setTimeout(() => {
            this.router.navigate(['/admin/products']);
          }, 1500);
        },
        error: (error) => {
          this.isSubmitting.set(false);
          this.errorMessage.set(error.error?.message || 'Failed to update masterpiece.');
        }
      });
    } else {
      this.adminApi.createProduct(payload).subscribe({
        next: (res) => {
          this.isSubmitting.set(false);
          const generatedId = res.product?.id || res.productId || '';
          if (generatedId) {
            this.previewProductId.set(generatedId);
          }
          const createdTitle = res.product?.title || payload.title || '';
          this.successMessage.set(
            generatedId
              ? `Product "${createdTitle}" created with ID ${generatedId}.`
              : 'New creation added successfully to the LuxeAura vault.'
          );
          setTimeout(() => {
            this.router.navigate(['/admin/products'], {
              state: {
                createdProductId: generatedId,
                createdProductTitle: createdTitle
              }
            });
          }, 1500);
        },
        error: (error) => {
          this.isSubmitting.set(false);
          this.errorMessage.set(
            this.adminApi.extractErrorMessage(error, 'Failed to create product.')
          );
        }
      });
    }
  }
}
