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
import { AdminCategory } from '../../models/admin.model';

@Component({
  selector: 'app-admin-category-form',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule],
  templateUrl: './category-form.component.html',
  styleUrl: './category-form.component.css'
})
export class AdminCategoryFormComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly adminApi = inject(AdminApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly isEditMode = signal<boolean>(false);
  readonly categoryId = signal<string | null>(null);
  readonly isLoading = signal<boolean>(false);
  readonly isSubmitting = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);

  // Organized 3-section tab state
  readonly activeTab = signal<'core' | 'shortcuts' | 'editorial'>('core');

  // Cloudinary Upload Signals
  readonly isUploadingHero = signal<boolean>(false);
  readonly isUploadingEditorial = signal<boolean>(false);
  readonly uploadingShortcutIndex = signal<number | null>(null);
  readonly uploadError = signal<string | null>(null);

  readonly categoryForm: FormGroup;

  readonly slugOptions = [
    { label: 'Earrings (The Earring Edit)', value: 'earrings' },
    { label: 'Necklaces (Necklaces & Pendants)', value: 'necklaces' },
    { label: 'Rings (The Art of Adornment)', value: 'rings' },
    { label: 'Bracelets (Haute Bracelets & Cuffs)', value: 'bracelets' },
    { label: 'Bangles (Heritage Bangle Vault)', value: 'bangles' },
    { label: 'Pendants (Solitaire & Polki Pendants)', value: 'pendants' }
  ];

  constructor() {
    this.categoryForm = this.fb.group({
      name: ['', [Validators.required, Validators.minLength(2)]],
      slug: ['necklaces', Validators.required],
      isActive: [true],

      hero: this.fb.group({
        title: ['', Validators.required],
        subtitle: [''],
        kicker: ['CURATED ARCHIVE'],
        description: [''],
        image: ['', [Validators.required, Validators.pattern(/^https?:\/\/.+/)]],
        badgeText: ['Haute Collection'],
        curationLabel: ['Curation Atelier']
      }),

      shortcuts: this.fb.array([]),

      editorialSection: this.fb.group({
        title: [''],
        subtitle: [''],
        description: [''],
        quote: [''],
        image: [''],
        badge: ['Maison Craft']
      })
    });
  }

  get shortcutsArray(): FormArray {
    return this.categoryForm.get('shortcuts') as FormArray;
  }

  setTab(tab: 'core' | 'shortcuts' | 'editorial'): void {
    this.activeTab.set(tab);
  }

  hasTabErrors(tab: 'core' | 'shortcuts' | 'editorial'): boolean {
    if (tab === 'core') {
      const nameCtrl = this.categoryForm.get('name');
      const heroTitleCtrl = this.categoryForm.get('hero.title');
      const heroImgCtrl = this.categoryForm.get('hero.image');
      return [nameCtrl, heroTitleCtrl, heroImgCtrl].some(
        c => !!c && c.invalid && c.touched
      );
    }
    if (tab === 'shortcuts') {
      return this.shortcutsArray.invalid && this.shortcutsArray.touched;
    }
    return false;
  }

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      this.isEditMode.set(true);
      this.categoryId.set(id);
      this.loadCategory(id);
    } else {
      this.addShortcut('solitaire', 'Solitaires', 'type', 'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?auto=format&fit=crop&w=400&q=80', 'Classic Single Stone Brilliance');
      this.addShortcut('temple', 'Temple Heritage', 'style', 'https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?auto=format&fit=crop&w=400&q=80', 'Dravidian Architectural Gold');
    }
  }

  addShortcut(id = '', name = '', filterType = 'type', image = '', tagline = ''): void {
    this.shortcutsArray.push(
      this.fb.group({
        id: [id, Validators.required],
        name: [name, Validators.required],
        filterType: [filterType],
        image: [image],
        tagline: [tagline]
      })
    );
  }

  removeShortcut(index: number): void {
    this.shortcutsArray.removeAt(index);
  }

  clearImage(targetField: 'hero' | 'editorial'): void {
    if (targetField === 'hero') {
      this.categoryForm.get('hero.image')?.setValue('');
      this.categoryForm.get('hero.image')?.markAsTouched();
    } else {
      this.categoryForm.get('editorialSection.image')?.setValue('');
    }
  }

  loadCategory(id: string): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    this.adminApi.getCategoryById(id).subscribe({
      next: (response) => {
        if (response.success && response.category) {
          const c = response.category;

          this.shortcutsArray.clear();
          if (c.shortcuts && c.shortcuts.length > 0) {
            c.shortcuts.forEach(s => this.addShortcut(s.id, s.name, s.filterType, s.image, s.tagline));
          }

          this.categoryForm.patchValue({
            name: c.name,
            slug: c.slug,
            isActive: c.isActive !== false,
            hero: {
              title: c.hero?.title || '',
              subtitle: c.hero?.subtitle || '',
              kicker: c.hero?.kicker || '',
              description: c.hero?.description || '',
              image: c.hero?.image || '',
              badgeText: c.hero?.badgeText || '',
              curationLabel: c.hero?.curationLabel || ''
            },
            editorialSection: {
              title: c.editorialSection?.title || '',
              subtitle: c.editorialSection?.subtitle || '',
              description: c.editorialSection?.description || '',
              quote: c.editorialSection?.quote || '',
              image: c.editorialSection?.image || '',
              badge: c.editorialSection?.badge || ''
            }
          });

          this.categoryForm.get('slug')?.disable();
        } else {
          this.errorMessage.set('Category not found in database.');
        }
        this.isLoading.set(false);
      },
      error: (error) => {
        console.error('Load category error:', error);
        this.errorMessage.set(error.error?.message || 'Failed to load category.');
        this.isLoading.set(false);
      }
    });
  }

  handleImageUpload(event: Event, targetField: 'hero' | 'editorial'): void {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;

    const file = input.files[0];

    if (!this.validateImageFile(file)) {
      input.value = '';
      return;
    }

    this.uploadError.set(null);

    if (targetField === 'hero') this.isUploadingHero.set(true);
    if (targetField === 'editorial') this.isUploadingEditorial.set(true);

    this.adminApi.uploadImage(file).subscribe({
      next: (res) => {
        if (targetField === 'hero') {
          this.isUploadingHero.set(false);
          this.categoryForm.get('hero.image')?.setValue(res.imageUrl);
        } else if (targetField === 'editorial') {
          this.isUploadingEditorial.set(false);
          this.categoryForm.get('editorialSection.image')?.setValue(res.imageUrl);
        }
        input.value = '';
      },
      error: (err) => {
        console.error('Category image upload error:', err);
        if (targetField === 'hero') this.isUploadingHero.set(false);
        if (targetField === 'editorial') this.isUploadingEditorial.set(false);
        this.uploadError.set(err.error?.message || 'Cloudinary upload failed.');
        input.value = '';
      }
    });
  }

  handleShortcutImageUpload(event: Event, index: number): void {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;

    const file = input.files[0];
    if (!this.validateImageFile(file)) {
      input.value = '';
      return;
    }

    this.uploadError.set(null);
    this.uploadingShortcutIndex.set(index);

    this.adminApi.uploadImage(file).subscribe({
      next: (res) => {
        this.uploadingShortcutIndex.set(null);
        this.shortcutsArray.at(index)?.get('image')?.setValue(res.imageUrl);
        input.value = '';
      },
      error: (err) => {
        console.error('Shortcut image upload error:', err);
        this.uploadingShortcutIndex.set(null);
        this.uploadError.set(err.error?.message || 'Cloudinary upload failed.');
        input.value = '';
      }
    });
  }

  private validateImageFile(file: File): boolean {
    if (file.size > 5 * 1024 * 1024) {
      this.uploadError.set('File size exceeds 5MB limit.');
      return false;
    }
    const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
    if (!validTypes.includes(file.type)) {
      this.uploadError.set('Invalid image format. Allowed: JPG, PNG, WEBP.');
      return false;
    }
    return true;
  }

  onSubmit(): void {
    alert('Save button is working - onSubmit called');
    this.errorMessage.set(null);
    this.successMessage.set(null);

    if (this.categoryForm.invalid) {
      this.categoryForm.markAllAsTouched();
      if (this.hasTabErrors('core')) {
        this.activeTab.set('core');
      } else if (this.hasTabErrors('shortcuts')) {
        this.activeTab.set('shortcuts');
      }
      this.errorMessage.set('Please check all highlighted required fields.');
      return;
    }

    this.isSubmitting.set(true);

    const fv = this.categoryForm.getRawValue();

    const payload: Partial<AdminCategory> = {
      name: fv.name.trim(),
      slug: fv.slug,
      isActive: !!fv.isActive,
      hero: fv.hero,
      shortcuts: fv.shortcuts,
      editorialSection: fv.editorialSection
    };

    if (this.isEditMode() && this.categoryId()) {
      this.adminApi.updateCategory(this.categoryId()!, payload).subscribe({
        next: () => {
          this.isSubmitting.set(false);
          this.successMessage.set('Category updated successfully.');
          setTimeout(() => {
            this.router.navigate(['/admin/categories']);
          }, 1500);
        },
        error: (error) => {
          this.isSubmitting.set(false);
          this.errorMessage.set(error.error?.message || 'Failed to update category.');
        }
      });
    } else {
      this.adminApi.createCategory(payload).subscribe({
        next: () => {
          this.isSubmitting.set(false);
          this.successMessage.set('Category created successfully.');
          setTimeout(() => {
            this.router.navigate(['/admin/categories']);
          }, 1500);
        },
        error: (error) => {
          this.isSubmitting.set(false);
          this.errorMessage.set(error.error?.message || 'Failed to create category. Slug may already exist.');
        }
      });
    }
  }
}
