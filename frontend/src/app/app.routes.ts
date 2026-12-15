import { Routes } from '@angular/router';
import { HomeComponent } from './pages/home/home.component';
import { CategoryPageComponent } from './pages/category-page/category-page.component';
import { ProductDetailComponent } from './pages/product-detail/product-detail.component';
import { MaterialCollectionPageComponent } from './pages/material-collection-page/material-collection-page.component';
import { CollectionPageComponent } from './pages/collection-page/collection-page.component';
import { CustomerLoginComponent } from './features/auth/pages/login/login.component';
import { CustomerRegisterComponent } from './features/auth/pages/register/register.component';
import { VerifyEmailComponent } from './features/auth/pages/verify-email/verify-email.component';
import { ForgotPasswordComponent } from './features/auth/pages/forgot-password/forgot-password.component';
import { VerifyResetOtpComponent } from './features/auth/pages/verify-reset-otp/verify-reset-otp.component';
import { ResetPasswordComponent } from './features/auth/pages/reset-password/reset-password.component';
import { CustomerProfileComponent } from './features/auth/pages/profile/profile.component';
import { customerAuthGuard, customerGuestGuard } from './core/guards/auth.guard';
import { CartComponent } from './pages/cart/cart.component';
import { CheckoutComponent } from './pages/checkout/checkout.component';
import { OrderConfirmationComponent } from './pages/order-confirmation/order-confirmation.component';
import { PaymentResultComponent } from './pages/payment-result/payment-result.component';
import { MyOrdersComponent } from './pages/orders/my-orders.component';
import { OrderDetailComponent } from './pages/order-detail/order-detail.component';
import { WishlistComponent } from './pages/wishlist/wishlist.component';
import { AboutComponent } from './pages/about/about.component';
import { ContactComponent } from './pages/contact/contact.component';
import { FaqComponent } from './pages/faq/faq.component';
import { PrivacyPolicyComponent } from './pages/privacy-policy/privacy-policy.component';
import { TermsComponent } from './pages/terms/terms.component';
import { ShippingPolicyComponent } from './pages/shipping-policy/shipping-policy.component';

// Admin Imports
import { AdminLoginComponent } from './admin/login/admin-login.component';
import { AdminLayoutComponent } from './admin/layout/admin-layout.component';
import { AdminDashboardComponent } from './admin/dashboard/admin-dashboard.component';
import { AdminProductListComponent } from './admin/products/product-list/product-list.component';
import { AdminProductFormComponent } from './admin/products/product-form/product-form.component';
import { AdminCategoryListComponent } from './admin/categories/category-list/category-list.component';
import { AdminCategoryFormComponent } from './admin/categories/category-form/category-form.component';
import { AdminOrdersComponent } from './admin/orders/admin-orders.component';
import { AdminOrderDetailComponent } from './admin/orders/admin-order-detail.component';
import { AdminCustomersComponent } from './admin/customers/admin-customers.component';
import { adminAuthGuard, adminLoginGuard } from './admin/guards/admin-auth.guard';

export const routes: Routes = [
  {
    path: '',
    component: HomeComponent,
    title: 'LuxeAura — Haute Joaillerie & Modern Heirlooms'
  },
  // Individual Category Pages
  {
    path: 'jewellery/earrings',
    component: CategoryPageComponent,
    data: { categorySlug: 'earrings' },
    title: 'The Earring Edit — LuxeAura'
  },
  {
    path: 'jewellery/necklaces',
    component: CategoryPageComponent,
    data: { categorySlug: 'necklaces' },
    title: 'Necklaces & Pendants — LuxeAura'
  },
  {
    path: 'jewellery/rings',
    component: CategoryPageComponent,
    data: { categorySlug: 'rings' },
    title: 'The Art of Adornment · Rings — LuxeAura'
  },
  // Separate Jewellery Material Pages (Strictly Dedicated)
  {
    path: 'jewellery/gold',
    component: MaterialCollectionPageComponent,
    data: { material: 'gold' },
    title: 'Imperial Gold Collection — 22K & 18K Hallmarked Heirlooms | LuxeAura'
  },
  {
    path: 'jewellery/silver',
    component: MaterialCollectionPageComponent,
    data: { material: 'silver' },
    title: 'Sterling Silver Collection — 925 Pure Silver Atelier | LuxeAura'
  },
  {
    path: 'jewellery/diamond',
    component: MaterialCollectionPageComponent,
    data: { material: 'diamond' },
    title: 'The Diamond Vault — GIA Certified Solitaires & Fine Diamonds | LuxeAura'
  },
  // Collection Category Pages (Accessories & Explore)
  {
    path: 'collection/bracelets',
    component: CollectionPageComponent,
    data: { collectionSlug: 'bracelets' },
    title: 'Haute Bracelets & Cuffs — LuxeAura'
  },
  {
    path: 'collection/bangles',
    component: CollectionPageComponent,
    data: { collectionSlug: 'bangles' },
    title: 'The Heritage Bangle & Kada Vault — LuxeAura'
  },
  {
    path: 'collection/pendants',
    component: CollectionPageComponent,
    data: { collectionSlug: 'pendants' },
    title: 'Solitaire & Polki Pendants — LuxeAura'
  },
  {
    path: 'collection/new-arrivals',
    component: CollectionPageComponent,
    data: { collectionSlug: 'new-arrivals' },
    title: 'New Arrivals · The New Edit Archive 2026 — LuxeAura'
  },
  {
    path: 'collection/best-sellers',
    component: CollectionPageComponent,
    data: { collectionSlug: 'best-sellers' },
    title: 'Best Sellers · Iconic Masterpieces — LuxeAura'
  },
  // Dynamic fallbacks
  {
    path: 'collections',
    component: CollectionPageComponent,
    title: 'Curated Collections — LuxeAura'
  },
  {
    path: 'collection',
    redirectTo: 'collections',
    pathMatch: 'full'
  },
  {
    path: 'collection/:slug',
    component: CollectionPageComponent,
    title: 'Curated Collection — LuxeAura'
  },
  {
    path: 'jewellery/:category',
    component: CategoryPageComponent,
    title: 'Haute Joaillerie — LuxeAura'
  },
  {
    path: 'product/:id',
    component: ProductDetailComponent,
    title: 'Haute Creation · LuxeAura'
  },
  // Cart, Checkout, Orders & Wishlist Pages
  {
    path: 'cart',
    component: CartComponent,
    title: 'Your Shopping Bag — LuxeAura'
  },
  {
    path: 'checkout',
    component: CheckoutComponent,
    canActivate: [customerAuthGuard],
    title: 'Secure Checkout — LuxeAura'
  },
  {
    path: 'order-confirmation/:id',
    component: OrderConfirmationComponent,
    canActivate: [customerAuthGuard],
    title: 'Order Confirmation — LuxeAura'
  },
  {
    path: 'payment/success',
    component: PaymentResultComponent,
    canActivate: [customerAuthGuard],
    data: { expectedOutcome: 'success' },
    title: 'Payment Verification — LuxeAura'
  },
  {
    path: 'payment/failure',
    component: PaymentResultComponent,
    canActivate: [customerAuthGuard],
    data: { expectedOutcome: 'failure' },
    title: 'Payment Status — LuxeAura'
  },
  {
    path: 'orders',
    component: MyOrdersComponent,
    canActivate: [customerAuthGuard],
    title: 'My Orders — LuxeAura'
  },
  {
    path: 'orders/:id',
    component: OrderDetailComponent,
    canActivate: [customerAuthGuard],
    title: 'Order Details — LuxeAura'
  },
  {
    path: 'wishlist',
    component: WishlistComponent,
    title: 'Curated Wishlist — LuxeAura'
  },
  // Customer Authentication Pages
  {
    path: 'login',
    component: CustomerLoginComponent,
    canActivate: [customerGuestGuard],
    title: 'Welcome Back — Client Sign In | LuxeAura Haute Joaillerie'
  },
  {
    path: 'register',
    component: CustomerRegisterComponent,
    canActivate: [customerGuestGuard],
    title: 'Create Account — Maison LuxeAura Privilège'
  },
  {
    path: 'verify-email',
    component: VerifyEmailComponent,
    title: 'Verify Email — LuxeAura Haute Joaillerie'
  },
  {
    path: 'forgot-password',
    component: ForgotPasswordComponent,
    title: 'Forgot Password — LuxeAura Haute Joaillerie'
  },
  {
    path: 'verify-reset-otp',
    component: VerifyResetOtpComponent,
    title: 'Verify Reset OTP — LuxeAura Haute Joaillerie'
  },
  {
    path: 'reset-password',
    component: ResetPasswordComponent,
    title: 'Reset Password — LuxeAura Haute Joaillerie'
  },
  {
    path: 'profile',
    component: CustomerProfileComponent,
    canActivate: [customerAuthGuard],
    title: 'My Account — LuxeAura Haute Joaillerie'
  },
  // Maison Information & Support Pages
  {
    path: 'about',
    component: AboutComponent,
    title: 'The Jaipur Ateliers & Maison Story — LuxeAura'
  },
  {
    path: 'contact',
    component: ContactComponent,
    title: 'Customer Concierge & Salons — LuxeAura'
  },
  {
    path: 'faq',
    component: FaqComponent,
    title: 'Frequently Answered Questions & Hallmarking — LuxeAura'
  },
  {
    path: 'privacy-policy',
    component: PrivacyPolicyComponent,
    title: 'Privacy Policy & Confidentiality Charter — LuxeAura'
  },
  {
    path: 'privacy',
    redirectTo: 'privacy-policy',
    pathMatch: 'full'
  },
  {
    path: 'terms-and-conditions',
    component: TermsComponent,
    title: 'Terms and Conditions of Sale — LuxeAura'
  },
  {
    path: 'terms',
    redirectTo: 'terms-and-conditions',
    pathMatch: 'full'
  },
  {
    path: 'shipping-and-returns',
    component: ShippingPolicyComponent,
    title: 'Insured Shipping & Return Policy — LuxeAura'
  },
  {
    path: 'shipping-policy',
    redirectTo: 'shipping-and-returns',
    pathMatch: 'full'
  },

  // ==========================================
  // LUXEAURA ATELIER ADMIN PORTAL ROUTES
  // ==========================================
  {
    path: 'admin/login',
    component: AdminLoginComponent,
    canActivate: [adminLoginGuard],
    title: 'Maison LuxeAura — Atelier Sign In'
  },
  {
    path: 'admin',
    component: AdminLayoutComponent,
    canActivate: [adminAuthGuard],
    children: [
      {
        path: '',
        redirectTo: 'dashboard',
        pathMatch: 'full'
      },
      {
        path: 'dashboard',
        component: AdminDashboardComponent,
        data: { title: 'Atelier Dashboard' },
        title: 'Atelier Dashboard · LuxeAura Haute Joaillerie'
      },
      {
        path: 'products',
        component: AdminProductListComponent,
        data: { title: 'Masterpiece Archive' },
        title: 'Masterpieces Management · LuxeAura Atelier'
      },
      {
        path: 'products/add',
        component: AdminProductFormComponent,
        data: { title: 'Add New Creation' },
        title: 'Add New Creation · LuxeAura Atelier'
      },
      {
        path: 'products/edit/:id',
        component: AdminProductFormComponent,
        data: { title: 'Edit Masterpiece' },
        title: 'Edit Masterpiece · LuxeAura Atelier'
      },
      {
        path: 'categories',
        component: AdminCategoryListComponent,
        data: { title: 'Category Curation' },
        title: 'Categories Management · LuxeAura Atelier'
      },
      {
        path: 'categories/add',
        component: AdminCategoryFormComponent,
        data: { title: 'Add Category' },
        title: 'Add Category · LuxeAura Atelier'
      },
      {
        path: 'categories/edit/:id',
        component: AdminCategoryFormComponent,
        data: { title: 'Edit Category' },
        title: 'Edit Category · LuxeAura Atelier'
      },
      {
        path: 'orders',
        component: AdminOrdersComponent,
        data: { title: 'Orders & Commissions' },
        title: 'Orders & Commissions · LuxeAura Atelier'
      },
      {
        path: 'orders/:id',
        component: AdminOrderDetailComponent,
        data: { title: 'Order Dossier' },
        title: 'Order Dossier · LuxeAura Atelier'
      },
      {
        path: 'customers',
        component: AdminCustomersComponent,
        data: { title: 'Clientele Archive' },
        title: 'Clientele Archive · LuxeAura Atelier'
      }
    ]
  },

  {
    path: '**',
    redirectTo: ''
  }
];
