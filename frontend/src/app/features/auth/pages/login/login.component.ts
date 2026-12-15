import { Component, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router, ActivatedRoute } from '@angular/router';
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
  selector: 'app-customer-login',
  standalone: true,
  imports: [CommonModule, RouterModule, ReactiveFormsModule, AuthLayoutComponent],
  templateUrl: './login.component.html',
  styleUrl: './login.component.css'
})
export class CustomerLoginComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  @ViewChild('loginFormEl') private formEl?: ElementRef<HTMLFormElement>;

  readonly loginForm: FormGroup = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
    rememberMe: [false]
  });

  readonly showPassword = signal<boolean>(false);
  readonly isLoading = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly needsEmailVerification = signal<boolean>(false);

  get emailControl() {
    return this.loginForm.get('email');
  }

  get passwordControl() {
    return this.loginForm.get('password');
  }

  togglePasswordVisibility(): void {
    this.showPassword.update((v) => !v);
  }

  isFieldInvalid(control: AbstractControl | null): boolean {
    return !!control && control.invalid && (control.touched || control.dirty);
  }

  onSubmit(): void {
    if (this.isLoading()) return;

    if (this.loginForm.invalid) {
      this.loginForm.markAllAsTouched();
      this.focusFirstInvalid();
      return;
    }

    this.errorMessage.set(null);
    this.needsEmailVerification.set(false);
    this.isLoading.set(true);

    const { email, password, rememberMe } = this.loginForm.value;
    const normalizedEmail = String(email).trim().toLowerCase();

    this.authService
      .login(
        {
          email: normalizedEmail,
          password: String(password)
        },
        !!rememberMe
      )
      .subscribe({
        next: () => {
          this.isLoading.set(false);
          const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
          const isSafeInternalUrl =
            typeof returnUrl === 'string' &&
            returnUrl.startsWith('/') &&
            !returnUrl.startsWith('//') &&
            !returnUrl.startsWith('/admin');
          this.router.navigateByUrl(isSafeInternalUrl ? returnUrl : '/profile');
        },
        error: (err) => {
          this.isLoading.set(false);
          const message = this.authService.extractErrorMessage(
            err,
            'Unable to sign in. Please check your credentials and try again.'
          );
          this.errorMessage.set(message);

          if (err?.status === 403 && message.toLowerCase().includes('verify your email')) {
            this.authService.setPendingVerificationEmail(normalizedEmail);
            this.needsEmailVerification.set(true);
          }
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
