import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AdminAuthService } from '../services/admin-auth.service';

export const adminAuthGuard: CanActivateFn = (route, state) => {
  const authService = inject(AdminAuthService);
  const router = inject(Router);

  if (authService.isAuthenticated()) {
    return true;
  }

  // Not authenticated, redirect to admin login
  return router.createUrlTree(['/admin/login'], {
    queryParams: { returnUrl: state.url }
  });
};

export const adminLoginGuard: CanActivateFn = () => {
  const authService = inject(AdminAuthService);
  const router = inject(Router);

  if (authService.isAuthenticated()) {
    // Already logged in, redirect to admin dashboard
    return router.createUrlTree(['/admin/dashboard']);
  }

  return true;
};
