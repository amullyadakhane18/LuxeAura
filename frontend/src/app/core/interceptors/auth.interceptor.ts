import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';

const PUBLIC_CUSTOMER_AUTH_ENDPOINTS = [
  '/api/users/register',
  '/api/users/verify-otp',
  '/api/users/login',
  '/api/users/forgot-password',
  '/api/users/verify-reset-otp',
  '/api/users/reset-password'
];

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthService);

  // Never interfere with admin, admin order, or upload endpoints
  if (
    req.url.includes('/api/admin') ||
    req.url.includes('/api/orders/admin') ||
    req.url.includes('/api/upload')
  ) {
    return next(req);
  }

  const isCustomerOrderApi =
    req.url.includes('/api/orders') && !req.url.includes('/api/orders/admin');
  const isCustomerPaymentApi = req.url.includes('/api/payments');
  const isCustomerApi =
    req.url.includes('/api/users') || isCustomerOrderApi || isCustomerPaymentApi;
  const isPublicCustomerAuth = PUBLIC_CUSTOMER_AUTH_ENDPOINTS.some((endpoint) =>
    req.url.includes(endpoint)
  );

  let modifiedReq = req;

  if (isCustomerApi && !isPublicCustomerAuth) {
    const token = authService.getToken();
    if (token && token.trim().length > 0) {
      modifiedReq = req.clone({
        setHeaders: {
          Authorization: `Bearer ${token}`
        }
      });
    }
  }

  return next(modifiedReq).pipe(
    catchError((error: HttpErrorResponse) => {
      if (error.status === 401 && isCustomerApi && !isPublicCustomerAuth) {
        authService.logout(true);
      }
      return throwError(() => error);
    })
  );
};
