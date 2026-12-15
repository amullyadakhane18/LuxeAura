import { Injectable, signal, computed, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, tap, map } from 'rxjs';
import { API_ENDPOINTS } from '../config/api.config';
import {
  ApiBasicResponse,
  CustomerUser,
  ForgotPasswordRequest,
  LoginRequest,
  LoginResponse,
  ProfileResponse,
  RegisterRequest,
  RegisterResponse,
  ResetPasswordRequest,
  VerifyEmailOtpRequest,
  VerifyEmailOtpResponse,
  VerifyResetOtpRequest,
  VerifyResetOtpResponse
} from '../../features/auth/models/auth.model';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  private readonly API_BASE = API_ENDPOINTS.users;
  private readonly TOKEN_KEY = 'luxeaura_customer_token';
  private readonly USER_KEY = 'luxeaura_customer_user';
  private readonly PENDING_EMAIL_KEY = 'luxeaura_pending_verify_email';
  private readonly RESET_EMAIL_KEY = 'luxeaura_reset_email';
  private readonly RESET_TOKEN_KEY = 'luxeaura_reset_token';

  private readonly tokenSignal = signal<string | null>(this.readStoredToken());
  readonly currentUser = signal<CustomerUser | null>(this.readStoredUser());

  readonly isLoggedIn = computed<boolean>(() => {
    const token = this.tokenSignal();
    return !!token && !this.isTokenExpired(token);
  });

  // Temporary flow state (email for OTP verification / password reset)
  private readonly pendingVerificationEmailSignal = signal<string | null>(
    this.readSessionValue(this.PENDING_EMAIL_KEY)
  );
  private readonly resetEmailSignal = signal<string | null>(
    this.readSessionValue(this.RESET_EMAIL_KEY)
  );
  private readonly resetTokenSignal = signal<string | null>(
    this.readSessionValue(this.RESET_TOKEN_KEY)
  );

  register(payload: RegisterRequest): Observable<RegisterResponse> {
    return this.http.post<RegisterResponse>(`${this.API_BASE}/register`, payload).pipe(
      tap((response) => {
        if (response.success) {
          this.setPendingVerificationEmail(payload.email.trim().toLowerCase());
        }
      })
    );
  }

  verifyEmailOTP(payload: VerifyEmailOtpRequest): Observable<VerifyEmailOtpResponse> {
    return this.http.post<VerifyEmailOtpResponse>(`${this.API_BASE}/verify-otp`, payload).pipe(
      tap((response) => {
        if (response.success) {
          this.clearPendingVerificationEmail();
        }
      })
    );
  }

  login(payload: LoginRequest, rememberMe: boolean = false): Observable<LoginResponse> {
    return this.http.post<LoginResponse>(`${this.API_BASE}/login`, payload).pipe(
      tap((response) => {
        if (response.success && response.token && response.user) {
          this.setSession(response.token, this.sanitizeUser(response.user), rememberMe);
        }
      })
    );
  }

  forgotPassword(payload: ForgotPasswordRequest): Observable<ApiBasicResponse> {
    return this.http.post<ApiBasicResponse>(`${this.API_BASE}/forgot-password`, payload).pipe(
      tap((response) => {
        if (response.success) {
          this.setResetEmail(payload.email.trim().toLowerCase());
          this.clearResetToken();
        }
      })
    );
  }

  verifyResetOTP(payload: VerifyResetOtpRequest): Observable<VerifyResetOtpResponse> {
    return this.http.post<VerifyResetOtpResponse>(`${this.API_BASE}/verify-reset-otp`, payload).pipe(
      tap((response) => {
        if (response.success && response.resetToken) {
          this.setResetEmail(payload.email.trim().toLowerCase());
          this.setResetToken(response.resetToken);
        }
      })
    );
  }

  resetPassword(payload: ResetPasswordRequest): Observable<ApiBasicResponse> {
    return this.http.post<ApiBasicResponse>(`${this.API_BASE}/reset-password`, payload).pipe(
      tap((response) => {
        if (response.success) {
          this.clearResetFlowState();
        }
      })
    );
  }

  getProfile(): Observable<CustomerUser> {
    return this.http.get<ProfileResponse>(`${this.API_BASE}/profile`).pipe(
      map((response) => {
        if (!response.success || !response.user) {
          throw new Error(response.message || 'Unable to load customer profile.');
        }
        const safeUser = this.sanitizeUser(response.user);
        this.updateStoredUser(safeUser);
        return safeUser;
      })
    );
  }

  updateProfile(payload: { name?: string; mobile?: string }): Observable<CustomerUser> {
    return this.http.patch<ProfileResponse>(
      `${this.API_BASE}/profile`,
      payload
    ).pipe(
      map((response) => {
        if (!response.success || !response.user) {
          throw new Error(response.message || 'Unable to update customer profile.');
        }

        const safeUser = this.sanitizeUser(response.user);

        // Update current user signal and stored user
        this.updateStoredUser(safeUser);

        return safeUser;
      })
    );
  }

  logout(redirectToLogin: boolean = true): void {
    this.clearStorage();
    this.tokenSignal.set(null);
    this.currentUser.set(null);

    if (redirectToLogin && !this.router.url.startsWith('/login')) {
      this.router.navigate(['/login']);
    }
  }

  isAuthenticated(): boolean {
    const token = this.getToken();
    return !!token;
  }

  getToken(): string | null {
    const token = this.tokenSignal();
    if (!token) {
      return null;
    }
    if (this.isTokenExpired(token)) {
      this.clearStorage();
      this.tokenSignal.set(null);
      this.currentUser.set(null);
      return null;
    }
    return token;
  }

  // Pending Email Verification state helpers
  setPendingVerificationEmail(email: string): void {
    const normalized = email.trim().toLowerCase();
    this.pendingVerificationEmailSignal.set(normalized);
    this.writeSessionValue(this.PENDING_EMAIL_KEY, normalized);
  }

  getPendingVerificationEmail(): string | null {
    return this.pendingVerificationEmailSignal();
  }

  clearPendingVerificationEmail(): void {
    this.pendingVerificationEmailSignal.set(null);
    this.removeSessionValue(this.PENDING_EMAIL_KEY);
  }

  // Password Reset flow state helpers
  setResetEmail(email: string): void {
    const normalized = email.trim().toLowerCase();
    this.resetEmailSignal.set(normalized);
    this.writeSessionValue(this.RESET_EMAIL_KEY, normalized);
  }

  getResetEmail(): string | null {
    return this.resetEmailSignal();
  }

  private setResetToken(token: string): void {
    this.resetTokenSignal.set(token);
    this.writeSessionValue(this.RESET_TOKEN_KEY, token);
  }

  getResetToken(): string | null {
    return this.resetTokenSignal();
  }

  private clearResetToken(): void {
    this.resetTokenSignal.set(null);
    this.removeSessionValue(this.RESET_TOKEN_KEY);
  }

  clearResetFlowState(): void {
    this.resetEmailSignal.set(null);
    this.resetTokenSignal.set(null);
    this.removeSessionValue(this.RESET_EMAIL_KEY);
    this.removeSessionValue(this.RESET_TOKEN_KEY);
  }

  extractErrorMessage(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return 'Unable to reach the LuxeAura server. Please ensure the backend is running and this origin is allowed.';
      }
      const serverMsg = error.error?.message;
      if (typeof serverMsg === 'string' && serverMsg.trim()) {
        return serverMsg.trim();
      }
      if (error.status === 401) {
        return 'Authentication failed. Please check your credentials and try again.';
      }
      if (error.status === 403) {
        return 'Access denied for this request.';
      }
      if (error.status === 429) {
        return 'Too many requests. Please wait a moment and try again.';
      }
      if (error.status >= 500) {
        return 'The LuxeAura server encountered an error. Please try again later.';
      }
      return fallback;
    }
    if (error instanceof Error && error.message) {
      return error.message;
    }
    return fallback;
  }

  private sanitizeUser(user: CustomerUser): CustomerUser {
    return {
      id: user.id || user._id,
      name: user.name,
      email: user.email,
      mobile: user.mobile,
      isEmailVerified: user.isEmailVerified,
      isActive: user.isActive,
      createdAt: user.createdAt
    };
  }

  private setSession(token: string, user: CustomerUser, rememberMe: boolean): void {
    this.tokenSignal.set(token);
    this.currentUser.set(user);

    try {
      if (rememberMe) {
        localStorage.setItem(this.TOKEN_KEY, token);
        localStorage.setItem(this.USER_KEY, JSON.stringify(user));
        sessionStorage.removeItem(this.TOKEN_KEY);
        sessionStorage.removeItem(this.USER_KEY);
      } else {
        sessionStorage.setItem(this.TOKEN_KEY, token);
        sessionStorage.setItem(this.USER_KEY, JSON.stringify(user));
        localStorage.removeItem(this.TOKEN_KEY);
        localStorage.removeItem(this.USER_KEY);
      }
    } catch {
      // Storage unavailable (e.g., private browsing restriction); in-memory signals still work
    }
  }

  private updateStoredUser(user: CustomerUser): void {
    this.currentUser.set(user);
    try {
      if (localStorage.getItem(this.TOKEN_KEY)) {
        localStorage.setItem(this.USER_KEY, JSON.stringify(user));
      } else if (sessionStorage.getItem(this.TOKEN_KEY)) {
        sessionStorage.setItem(this.USER_KEY, JSON.stringify(user));
      }
    } catch {
      // Ignore storage errors
    }
  }

  private readStoredToken(): string | null {
    try {
      const token = localStorage.getItem(this.TOKEN_KEY) || sessionStorage.getItem(this.TOKEN_KEY);
      if (token && !this.isTokenExpired(token)) {
        return token;
      }
      if (token) {
        this.clearStorage();
      }
      return null;
    } catch {
      return null;
    }
  }

  private readStoredUser(): CustomerUser | null {
    try {
      const raw = localStorage.getItem(this.USER_KEY) || sessionStorage.getItem(this.USER_KEY);
      if (!raw) return null;
      return this.sanitizeUser(JSON.parse(raw) as CustomerUser);
    } catch {
      return null;
    }
  }

  private clearStorage(): void {
    try {
      localStorage.removeItem(this.TOKEN_KEY);
      localStorage.removeItem(this.USER_KEY);
      sessionStorage.removeItem(this.TOKEN_KEY);
      sessionStorage.removeItem(this.USER_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  private readSessionValue(key: string): string | null {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  }

  private writeSessionValue(key: string, value: string): void {
    try {
      sessionStorage.setItem(key, value);
    } catch {
      // Ignore storage errors
    }
  }

  private removeSessionValue(key: string): void {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Ignore storage errors
    }
  }

  private isTokenExpired(token: string): boolean {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return true;
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const payload = JSON.parse(atob(base64));
      if (!payload.exp) return false;
      const nowSeconds = Math.floor(Date.now() / 1000);
      return payload.exp <= nowSeconds;
    } catch {
      return true;
    }
  }
}
