import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { AbstractControl, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { CustomerUser } from '../../../models/auth.model';
import { CustomerAccountService } from '../../../services/customer-account.service';
import { AuthService } from '../../../../../core/services/auth.service';
@Component({
  selector: 'app-account-profile',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './account-profile.component.html',
  styleUrls: ['../account-sections.css', './account-profile.component.css']
})
export class AccountProfileComponent implements OnChanges {
  private readonly fb = inject(FormBuilder);
  private readonly accountService = inject(CustomerAccountService);
  private readonly authService = inject(AuthService);

  @Input() profile: CustomerUser | null = null;
  @Input() initials = 'LA';
  @Input() memberSince = 'LuxeAura Clientele';
  @Input() startInEditMode = false;

  @Output() editModeChanged = new EventEmitter<boolean>();
  @Output() profileUpdated = new EventEmitter<CustomerUser>();
  
  readonly isEditing = signal<boolean>(false);
  readonly isSaving = signal<boolean>(false);
  readonly feedback = signal<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  readonly showUnsavedWarning = signal<boolean>(false);

  readonly profileForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(80)]],
    mobile: ['', [Validators.required, Validators.pattern(/^[6-9]\d{9}$/)]]
  });

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['profile'] && this.profile && !this.isEditing()) {
      this.syncForm(this.profile);
    }
    if (changes['startInEditMode'] && this.startInEditMode) {
      this.enterEditMode();
    }
  }

  enterEditMode(): void {
    if (this.profile) {
      this.syncForm(this.profile);
    }
    this.feedback.set(null);
    this.showUnsavedWarning.set(false);
    this.isEditing.set(true);
    this.editModeChanged.emit(true);
  }

  attemptCancelEdit(): void {
    if (this.profileForm.dirty && !this.showUnsavedWarning()) {
      this.showUnsavedWarning.set(true);
      return;
    }
    this.discardAndExitEdit();
  }

  keepEditing(): void {
    this.showUnsavedWarning.set(false);
  }

  discardAndExitEdit(): void {
    if (this.profile) {
      this.syncForm(this.profile);
    }
    this.profileForm.markAsPristine();
    this.profileForm.markAsUntouched();
    this.feedback.set(null);
    this.showUnsavedWarning.set(false);
    this.isEditing.set(false);
    this.editModeChanged.emit(false);
  }

  submitUpdate(): void {
    this.profileForm.markAllAsTouched();

    if (this.profileForm.invalid) {
      this.accountService.showToast(
        'Please correct the highlighted profile fields.',
        'error'
      );
      return;
    }

    const { name, mobile } = this.profileForm.getRawValue();
    const trimmedName = name.trim();
    const trimmedMobile = mobile.trim();

    if (trimmedName.length < 2 || trimmedName.length > 80) {
      this.profileForm.get('name')?.setErrors({ minlength: true });
      this.accountService.showToast(
        'Please enter your full name (2–80 characters).',
        'error'
      );
      return;
    }

    const payload: { name?: string; mobile?: string } = {};
    if (!this.profile || trimmedName !== (this.profile.name || '').trim()) {
      payload.name = trimmedName;
    }
    if (!this.profile || trimmedMobile !== (this.profile.mobile || '').trim()) {
      payload.mobile = trimmedMobile;
    }

    if (Object.keys(payload).length === 0) {
      this.profileForm.markAsPristine();
      this.isEditing.set(false);
      this.editModeChanged.emit(false);
      const message = 'Your profile details are already up to date.';
      this.feedback.set({ type: 'info', message });
      this.accountService.showToast(message, 'info');
      return;
    }

    this.isSaving.set(true);
    this.feedback.set(null);

    this.authService.updateProfile(payload).subscribe({
      next: (updatedUser) => {
        this.isSaving.set(false);

        this.profile = updatedUser;
        this.syncForm(updatedUser);
        this.profileForm.markAsPristine();

        this.isEditing.set(false);
        this.editModeChanged.emit(false);

        this.profileUpdated.emit(updatedUser);

        const message = 'Your profile has been updated successfully.';
        this.feedback.set({ type: 'success', message });
        this.accountService.showToast(message, 'success');
      },

      error: (error) => {
        this.isSaving.set(false);

        const message = this.authService.extractErrorMessage(
          error,
          'Unable to update your profile. Please try again.'
        );

        this.feedback.set({ type: 'error', message });
        this.accountService.showToast(message, 'error');
      }
    });
  }
  hasError(fieldName: string): boolean {
    const control: AbstractControl | null = this.profileForm.get(fieldName);
    return !!control && control.invalid && (control.dirty || control.touched);
  }

  private syncForm(user: CustomerUser): void {
    this.profileForm.reset({
      name: user.name || '',
      mobile: user.mobile || ''
    });
  }
}
