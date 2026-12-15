import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AdminAuthService } from '../services/admin-auth.service';
import { API_BASE_URL } from '../../core/config/api.config';

export const adminAuthInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AdminAuthService);
  const token = authService.getToken();

  // Do not attach token to admin login endpoint
  const isLoginEndpoint = req.url.includes('/api/admin/login');

  // Strictly scope admin token to admin-only endpoints (never attach to /api/users or customer /api/orders)
  const isAdminEndpoint =
    req.url.includes('/api/admin') ||
    req.url.includes('/api/orders/admin') ||
    req.url.includes('/api/upload') ||
    ((req.url.includes('/api/products') || req.url.includes('/api/categories')) &&
      (req.method !== 'GET' || window.location.pathname.startsWith('/admin')));

  let modifiedReq = req;

  if (token && !isLoginEndpoint && isAdminEndpoint && req.url.startsWith(API_BASE_URL)) {
    modifiedReq = req.clone({
      setHeaders: {
        Authorization: `Bearer ${token}`
      }
    });
  }

  return next(modifiedReq).pipe(
    catchError((error: HttpErrorResponse) => {
      // If 401 Unauthorized occurs on admin API calls
      if (error.status === 401 && !isLoginEndpoint && isAdminEndpoint) {
        authService.logout();
      }
      return throwError(() => error);
    })
  );
};
