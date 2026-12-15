export interface CustomerRecord {
  _id: string;
  name: string;
  email: string;
  mobile: string;
  isEmailVerified: boolean;
  isMobileVerified: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerStats {
  totalCustomers: number;
  activeCustomers: number;
  inactiveCustomers: number;
  verifiedCustomers: number;
  unverifiedCustomers: number;
}

export interface CustomerStatsResponse {
  success: boolean;
  stats: CustomerStats;
  message?: string;
}

export interface CustomerPagination {
  currentPage: number;
  limit: number;
  totalCustomers: number;
  totalPages: number;
}

export type CustomerStatusFilter = 'all' | 'active' | 'inactive';
export type CustomerVerificationFilter = 'all' | 'verified' | 'unverified';

export interface CustomerQueryParams {
  page?: number;
  limit?: number;
  search?: string;
  status?: CustomerStatusFilter;
  verification?: CustomerVerificationFilter;
}

export interface CustomerListResponse {
  success: boolean;
  customers: CustomerRecord[];
  pagination: CustomerPagination;
  message?: string;
}

export interface CustomerDetailResponse {
  success: boolean;
  customer: CustomerRecord;
  message?: string;
}

export interface UpdateCustomerStatusRequest {
  isActive: boolean;
}

export interface UpdateCustomerStatusResponse {
  success: boolean;
  message: string;
  customer: CustomerRecord;
}
