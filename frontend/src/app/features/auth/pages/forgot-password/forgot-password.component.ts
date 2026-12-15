import { Component, ElementRef, ViewChild, inject, signal } from '@angular/core';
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
  selector: 'app-forgot-password',
  standalone: true,
  imports: [CommonModule, RouterModule, ReactiveFormsModule, AuthLayoutComponent],
  templateUrl: './forgot-password.component.html',
  styleUrl: './forgot-password.component.css'
})
export class ForgotPasswordComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  @ViewChild('forgotFormEl') private formEl?: ElementRef<HTMLFormElement>;

  readonly forgotForm: FormGroup = this.fb.group({
    email: ['', [Validators.required, Validators.email]]
  });

  readonly isLoading = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);

  get emailControl() {
    return this.forgotForm.get('email');
  }

  isFieldInvalid(control: AbstractControl | null): boolean {
    return !!control && control.invalid && (control.touched || control.dirty);
  }

  onSubmit(): void {
    if (this.isLoading()) return;

    if (this.forgotForm.invalid) {
      this.forgotForm.markAllAsTouched();
      this.focusFirstInvalid();
      return;
    }

    this.errorMessage.set(null);
    this.successMessage.set(null);
    this.isLoading.set(true);

    const email = String(this.forgotForm.value.email).trim().toLowerCase();

    this.authService.forgotPassword({ email }).subscribe({
      next: (response) => {
        this.isLoading.set(false);
        this.successMessage.set(
          response.message ||
            'If an eligible account exists, a password reset OTP will be sent to your email.'
        );
        setTimeout(() => {
          this.router.navigate(['/verify-reset-otp']);
        }, 1200);
      },
      error: (err) => {
        this.isLoading.set(false);
        this.errorMessage.set(
          this.authService.extractErrorMessage(
            err,
            'Unable to process password reset request. Please try again.'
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
