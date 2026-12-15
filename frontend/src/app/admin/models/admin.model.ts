export interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface AdminLoginRequest {
  email: string;
  password: string;
}

export interface AdminLoginResponse {
  success: boolean;
  message: string;
  token: string;
  admin: AdminUser;
}

export interface DashboardStats {
  totalProducts: number;
  activeProducts: number;
  inactiveProducts: number;
  totalCategories: number;
  unconfiguredInventoryProducts?: number;
  outOfStockProducts?: number;
  lowStockProducts?: number;
}

export interface DashboardOrderStats {
  totalOrders: number;
  pendingOrders: number;
  confirmedOrders: number;
  processingOrders: number;
  shippedOrders: number;
  deliveredOrders: number;
  cancelledOrders: number;
  pendingPayments: number;
  paidOnlineOrders: number;
  codCollections: number;
  pendingRefunds: number;
  completedRefunds: number;
  latePaymentReviews: number;
}

export interface DashboardRevenueStats {
  orderValue: number;
  paidOnlineRevenue: number;
  codCollectedRevenue: number;
  paidRevenue: number;
  completedRefundsAmount: number;
  nonCancelledRefundedAmount: number;
  pendingRefundsAmount: number;
  netRevenue: number;
}

export interface DashboardDailyTrendPoint {
  date: string;
  orderCount: number;
  orderValue: number;
  paidRevenue: number;
  netRevenue: number;
}

export interface DashboardCharts {
  dailyTrend: DashboardDailyTrendPoint[];
  statusBreakdown: Array<{ status: string; count: number }>;
  paymentBreakdown: Array<{ method: string; count: number; amount: number }>;
}

export interface RecentProduct {
  _id: string;
  id: string;
  title: string;
  category: string;
  priceINR: number;
  formattedPrice?: string;
  image: string;
  isActive: boolean;
  stockQuantity?: number | null;
  inventoryConfigured?: boolean;
  inventorySetupRequired?: boolean;
  createdAt: string;
}

export interface DashboardResponse {
  success: boolean;
  message: string;
  stats: DashboardStats;
  orderStats?: DashboardOrderStats;
  revenueStats?: DashboardRevenueStats;
  charts?: DashboardCharts;
  recentProducts: RecentProduct[];
}

export interface InventoryLogEntry {
  action: 'initial_setup' | 'admin_adjustment' | 'order_deduction' | 'order_restoration' | 'return_restock';
  previousQuantity: number | null;
  newQuantity: number;
  delta: number;
  orderNumber?: string;
  actorType?: 'Admin' | 'Customer' | 'System';
  actorName?: string;
  reason?: string;
  timestamp: string;
}

export interface ProductSpecification {
  label: string;
  value: string;
}

export interface AdminProduct {
  _id?: string;
  id: string;
  title: string;
  category: string;
  categorySlug?: 'earrings' | 'necklaces' | 'rings' | 'bracelets' | 'bangles' | 'pendants' | string;
  materialCategory?: 'gold' | 'silver' | 'diamond' | string;
  subCategory?: string;
  priceINR: number;
  formattedPrice?: string;
  material?: string;
  gemstone?: string;
  karat?: string;
  image: string;
  secondaryImage?: string;
  gallery?: string[];
  description: string;
  longDescription?: string;
  specifications?: ProductSpecification[];
  availableSizes?: string[];
  careInstructions?: string[];
  isEditorial?: boolean;
  editorialTag?: string;
  isEditorialChoice?: boolean;
  layoutVariant?: 'featured-wide' | 'tall-editorial' | 'compact-offset' | 'panoramic' | string;
  badge?: 'New Arrival' | 'Bestseller' | 'Pièce Unique' | 'Limited Edition' | string;
  availability?: 'In Stock' | 'Available in Salon' | 'Made to Order' | string;
  stockQuantity?: number | null;
  inventoryConfigured?: boolean;
  inventorySetupRequired?: boolean;
  inventoryUpdatedAt?: string | null;
  inventoryLogs?: InventoryLogEntry[];
  relatedProductIds?: string[];
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProductListResponse {
  success: boolean;
  count: number;
  totalProducts: number;
  currentPage: number;
  totalPages: number;
  products: AdminProduct[];
}

export interface CategoryShortcut {
  id: string;
  name: string;
  filterType: string;
  image: string;
  tagline: string;
}

export interface CategoryHero {
  title: string;
  subtitle: string;
  kicker: string;
  description: string;
  image: string;
  badgeText: string;
  curationLabel: string;
}

export interface CategoryEditorialSection {
  title: string;
  subtitle: string;
  description: string;
  quote?: string;
  image: string;
  badge: string;
}

export interface AdminCategory {
  _id: string;
  name: string;
  slug: string;
  hero?: CategoryHero;
  shortcuts?: CategoryShortcut[];
  editorialSection?: CategoryEditorialSection;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface CategoryListResponse {
  success: boolean;
  count: number;
  categories: AdminCategory[];
}

export interface ImageUploadResponse {
  success: boolean;
  message: string;
  imageUrl: string;
  publicId?: string;
}

export interface NextProductIdResponse {
  success: boolean;
  category: string;
  prefix: string;
  nextId: string;
}
