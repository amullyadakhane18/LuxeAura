import { Component, ElementRef, OnInit, ViewChild, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router } from '@angular/router';
import {
  AbstractControl,
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  Validators
} from '@angular/forms';
import { AuthService } from '../../../../core/services/auth.service';
import { AuthLayoutComponent } from '../../components/auth-layout/auth-layout.component';

@Component({
  selector: 'app-verify-reset-otp',
  standalone: true,
  imports: [CommonModule, RouterModule, ReactiveFormsModule, AuthLayoutComponent],
  templateUrl: './verify-reset-otp.component.html',
  styleUrl: './verify-reset-otp.component.css'
})
export class VerifyResetOtpComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  @ViewChild('resetOtpFormEl') private formEl?: ElementRef<HTMLFormElement>;

  readonly storedEmail = signal<string | null>(null);
  readonly isLoading = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);

  readonly verifyResetForm: FormGroup = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
    otp: ['', [Validators.required, Validators.pattern(/^\d{6}$/)]]
  });

  ngOnInit(): void {
    const resetEmail = this.authService.getResetEmail();
    if (resetEmail) {
      this.storedEmail.set(resetEmail);
      this.verifyResetForm.patchValue({ email: resetEmail });
    }
  }

  get emailControl() {
    return this.verifyResetForm.get('email');
  }

  get otpControl() {
    return this.verifyResetForm.get('otp');
  }

  isFieldInvalid(control: AbstractControl | null): boolean {
    return !!control && control.invalid && (control.touched || control.dirty);
  }

  onSubmit(): void {
    if (this.isLoading()) return;

    if (this.verifyResetForm.invalid) {
      this.verifyResetForm.markAllAsTouched();
      this.focusFirstInvalid();
      return;
    }

    this.errorMessage.set(null);
    this.successMessage.set(null);
    this.isLoading.set(true);

    const { email, otp } = this.verifyResetForm.value;

    this.authService
      .verifyResetOTP({
        email: String(email).trim().toLowerCase(),
        otp: String(otp).trim()
      })
      .subscribe({
        next: (response) => {
          this.isLoading.set(false);
          if (response.success && response.resetToken) {
            this.successMessage.set(
              response.message || 'OTP verified successfully. Redirecting to set your new password...'
            );
            setTimeout(() => {
              this.router.navigate(['/reset-password']);
            }, 900);
          } else {
            this.errorMessage.set('Verification succeeded, but no reset token was received. Please try again.');
          }
        },
        error: (err) => {
          this.isLoading.set(false);
          this.errorMessage.set(
            this.authService.extractErrorMessage(
              err,
              'Invalid or expired OTP. Please check your code or request a new one.'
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
