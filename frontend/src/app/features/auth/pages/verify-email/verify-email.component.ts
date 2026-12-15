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
  selector: 'app-verify-email',
  standalone: true,
  imports: [CommonModule, RouterModule, ReactiveFormsModule, AuthLayoutComponent],
  templateUrl: './verify-email.component.html',
  styleUrl: './verify-email.component.css'
})
export class VerifyEmailComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  @ViewChild('verifyFormEl') private formEl?: ElementRef<HTMLFormElement>;

  readonly storedEmail = signal<string | null>(null);
  readonly isLoading = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);

  readonly verifyForm: FormGroup = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
    otp: ['', [Validators.required, Validators.pattern(/^\d{6}$/)]]
  });

  ngOnInit(): void {
    const pendingEmail = this.authService.getPendingVerificationEmail();
    if (pendingEmail) {
      this.storedEmail.set(pendingEmail);
      this.verifyForm.patchValue({ email: pendingEmail });
    }
  }

  get emailControl() {
    return this.verifyForm.get('email');
  }

  get otpControl() {
    return this.verifyForm.get('otp');
  }

  isFieldInvalid(control: AbstractControl | null): boolean {
    return !!control && control.invalid && (control.touched || control.dirty);
  }

  onSubmit(): void {
    if (this.isLoading()) return;

    if (this.verifyForm.invalid) {
      this.verifyForm.markAllAsTouched();
      this.focusFirstInvalid();
      return;
    }

    this.errorMessage.set(null);
    this.successMessage.set(null);
    this.isLoading.set(true);

    const { email, otp } = this.verifyForm.value;

    this.authService
      .verifyEmailOTP({
        email: String(email).trim().toLowerCase(),
        otp: String(otp).trim()
      })
      .subscribe({
        next: (response) => {
          this.isLoading.set(false);
          this.successMessage.set(
            response.message || 'Email verified successfully! Redirecting to sign in...'
          );
          setTimeout(() => {
            this.router.navigate(['/login']);
          }, 1400);
        },
        error: (err) => {
          this.isLoading.set(false);
          this.errorMessage.set(
            this.authService.extractErrorMessage(err, 'Unable to verify OTP. Please check the code and try again.')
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
