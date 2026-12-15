import { Injectable, signal, computed, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, tap } from 'rxjs';
import { API_ENDPOINTS } from '../../core/config/api.config';
import { AdminLoginRequest, AdminLoginResponse, AdminUser } from '../models/admin.model';

@Injectable({
  providedIn: 'root'
})
export class AdminAuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  private readonly API_BASE = API_ENDPOINTS.admin;
  private readonly TOKEN_KEY = 'luxeaura_admin_token';
  private readonly USER_KEY = 'luxeaura_admin_user';
  private readonly REMEMBER_KEY = 'luxeaura_admin_remember';

  readonly currentUser = signal<AdminUser | null>(this.getStoredUser());
  readonly token = signal<string | null>(this.getStoredToken());
  readonly isAuthenticated = computed(() => {
    const t = this.token();
    const u = this.currentUser();
    return !!t && !!u && !this.isTokenExpired(t);
  });

  login(credentials: AdminLoginRequest, rememberMe: boolean = false): Observable<AdminLoginResponse> {
    return this.http.post<AdminLoginResponse>(`${this.API_BASE}/login`, credentials).pipe(
      tap((response) => {
        if (response.success && response.token && response.admin) {
          this.setSession(response.token, response.admin, rememberMe);
        }
      })
    );
  }

  logout(): void {
    try {
      localStorage.removeItem(this.TOKEN_KEY);
      localStorage.removeItem(this.USER_KEY);
      sessionStorage.removeItem(this.TOKEN_KEY);
      sessionStorage.removeItem(this.USER_KEY);
    } catch {
      // safe fallback if storage blocked
    }
    this.currentUser.set(null);
    this.token.set(null);
    this.router.navigate(['/admin/login']);
  }

  getToken(): string | null {
    const currentToken = this.token();
    if (currentToken && !this.isTokenExpired(currentToken)) {
      return currentToken;
    }
    return null;
  }

  private setSession(token: string, admin: AdminUser, rememberMe: boolean): void {
    this.token.set(token);
    this.currentUser.set(admin);

    try {
      if (rememberMe) {
        localStorage.setItem(this.TOKEN_KEY, token);
        localStorage.setItem(this.USER_KEY, JSON.stringify(admin));
        localStorage.setItem(this.REMEMBER_KEY, 'true');
      } else {
        sessionStorage.setItem(this.TOKEN_KEY, token);
        sessionStorage.setItem(this.USER_KEY, JSON.stringify(admin));
        localStorage.removeItem(this.TOKEN_KEY);
        localStorage.removeItem(this.USER_KEY);
        localStorage.removeItem(this.REMEMBER_KEY);
      }
    } catch (e) {
      console.warn('Storage unavailable:', e);
    }
  }

  private getStoredToken(): string | null {
    try {
      const token = localStorage.getItem(this.TOKEN_KEY) || sessionStorage.getItem(this.TOKEN_KEY);
      if (token && !this.isTokenExpired(token)) {
        return token;
      }
      return null;
    } catch {
      return null;
    }
  }

  private getStoredUser(): AdminUser | null {
    try {
      const userStr = localStorage.getItem(this.USER_KEY) || sessionStorage.getItem(this.USER_KEY);
      if (userStr) {
        return JSON.parse(userStr) as AdminUser;
      }
      return null;
    } catch {
      return null;
    }
  }

  private isTokenExpired(token: string): boolean {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return true;
      const payload = JSON.parse(atob(parts[1]));
      if (!payload.exp) return false;
      const now = Math.floor(Date.now() / 1000);
      return payload.exp < now;
    } catch {
      return false;
    }
  }
}
