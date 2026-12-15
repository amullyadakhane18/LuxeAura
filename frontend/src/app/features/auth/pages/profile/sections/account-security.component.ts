import { Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators
} from '@angular/forms';
import { CustomerUser } from '../../../models/auth.model';
import { CustomerAccountService } from '../../../services/customer-account.service';

function passwordMatchValidator(): ValidatorFn {
  return (group: AbstractControl): ValidationErrors | null => {
    const next = group.get('newPassword')?.value;
    const confirm = group.get('confirmPassword')?.value;
    if (!next || !confirm) return null;
    return next === confirm ? null : { passwordMismatch: true };
  };
}

@Component({
  selector: 'app-account-security',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './account-security.component.html',
  styleUrls: ['../account-sections.css', './account-security.component.css']
})
export class AccountSecurityComponent {
  private readonly fb = inject(FormBuilder);
  private readonly accountService = inject(CustomerAccountService);

  @Input() profile: CustomerUser | null = null;

  @Output() forgotPassword = new EventEmitter<void>();
  @Output() requestLogout = new EventEmitter<void>();
  @Output() requestDeleteAccount = new EventEmitter<void>();

  readonly showCurrent = signal<boolean>(false);
  readonly showNext = signal<boolean>(false);
  readonly showConfirm = signal<boolean>(false);
  readonly isSubmitting = signal<boolean>(false);
  readonly feedback = signal<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  readonly passwordForm = this.fb.nonNullable.group(
    {
      currentPassword: ['', [Validators.required]],
      newPassword: [
        '',
        [
          Validators.required,
          Validators.minLength(8),
          Validators.pattern(/^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])(?=.*[\W_]).{8,}$/)
        ]
      ],
      confirmPassword: ['', [Validators.required]]
    },
    { validators: passwordMatchValidator() }
  );

  submitPassword(): void {
    this.passwordForm.markAllAsTouched();
    if (this.passwordForm.invalid) {
      this.accountService.showToast('Please review the password requirements below.', 'error');
      return;
    }

    // Backend uses OTP-based password reset (/forgot-password -> /verify-reset-otp -> /reset-password)
    // and does not expose a direct /change-password endpoint.
    this.isSubmitting.set(true);
    setTimeout(() => {
      this.isSubmitting.set(false);
      const message =
        'Direct password change is not enabled on the server. Please use LuxeAura Email OTP verification to update your password securely.';
      this.feedback.set({ type: 'info', message });
      this.accountService.showToast(message, 'info');
    }, 250);
  }

  hasError(fieldName: string): boolean {
    const control = this.passwordForm.get(fieldName);
    return !!control && control.invalid && (control.dirty || control.touched);
  }
}
