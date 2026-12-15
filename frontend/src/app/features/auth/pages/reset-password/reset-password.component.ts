import { Component, ElementRef, OnInit, ViewChild, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router } from '@angular/router';
import {
  AbstractControl,
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators
} from '@angular/forms';
import { AuthService } from '../../../../core/services/auth.service';
import { AuthLayoutComponent } from '../../components/auth-layout/auth-layout.component';

function newPasswordMatchValidator(group: AbstractControl): ValidationErrors | null {
  const newPassword = group.get('newPassword')?.value;
  const confirmPassword = group.get('confirmPassword')?.value;
  if (!newPassword || !confirmPassword) {
    return null;
  }
  return newPassword === confirmPassword ? null : { passwordMismatch: true };
}

@Component({
  selector: 'app-reset-password',
  standalone: true,
  imports: [CommonModule, RouterModule, ReactiveFormsModule, AuthLayoutComponent],
  templateUrl: './reset-password.component.html',
  styleUrl: './reset-password.component.css'
})
export class ResetPasswordComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  @ViewChild('resetFormEl') private formEl?: ElementRef<HTMLFormElement>;

  readonly resetForm: FormGroup = this.fb.group(
    {
      newPassword: ['', [Validators.required, Validators.minLength(8)]],
      confirmPassword: ['', [Validators.required]]
    },
    { validators: newPasswordMatchValidator }
  );

  readonly showNewPassword = signal<boolean>(false);
  readonly showConfirmPassword = signal<boolean>(false);
  readonly isLoading = signal<boolean>(false);
  readonly hasValidResetSession = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);

  ngOnInit(): void {
    const email = this.authService.getResetEmail();
    const token = this.authService.getResetToken();
    const valid = !!email && !!token;
    this.hasValidResetSession.set(valid);
    if (!valid) {
      this.errorMessage.set(
        'Your password reset session is missing or expired. Please request a new reset OTP.'
      );
    }
  }

  get newPasswordControl() {
    return this.resetForm.get('newPassword');
  }

  get confirmPasswordControl() {
    return this.resetForm.get('confirmPassword');
  }

  get hasPasswordMismatch(): boolean {
    return (
      !!this.resetForm.hasError('passwordMismatch') &&
      !!(this.confirmPasswordControl?.touched || this.confirmPasswordControl?.dirty)
    );
  }

  toggleNewPasswordVisibility(): void {
    this.showNewPassword.update((v) => !v);
  }

  toggleConfirmPasswordVisibility(): void {
    this.showConfirmPassword.update((v) => !v);
  }

  isFieldInvalid(control: AbstractControl | null): boolean {
    return !!control && control.invalid && (control.touched || control.dirty);
  }

  onSubmit(): void {
    if (this.isLoading()) return;

    const email = this.authService.getResetEmail();
    const resetToken = this.authService.getResetToken();

    if (!email || !resetToken) {
      this.hasValidResetSession.set(false);
      this.errorMessage.set(
        'Your password reset session is missing or expired. Please request a new reset OTP.'
      );
      return;
    }

    if (this.resetForm.invalid) {
      this.resetForm.markAllAsTouched();
      this.focusFirstInvalid();
      return;
    }

    this.errorMessage.set(null);
    this.successMessage.set(null);
    this.isLoading.set(true);

    const { newPassword } = this.resetForm.value;

    this.authService
      .resetPassword({
        email,
        resetToken,
        newPassword: String(newPassword)
      })
      .subscribe({
        next: (response) => {
          this.isLoading.set(false);
          this.successMessage.set(
            response.message || 'Password reset successfully. Redirecting to sign in...'
          );
          setTimeout(() => {
            this.router.navigate(['/login']);
          }, 1500);
        },
        error: (err) => {
          this.isLoading.set(false);
          this.errorMessage.set(
            this.authService.extractErrorMessage(
              err,
              'Unable to reset password. Your reset token may have expired.'
            )
          );
        }
      });
  }

  private focusFirstInvalid(): void {
    const firstInvalid = this.formEl?.nativeElement.querySelector(
      '.ng-invalid[formControlName]'
    ) as HTMLElement | null;
    firstInvalid?.focus();
  }
}
