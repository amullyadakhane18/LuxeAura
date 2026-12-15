import { environment } from '../../../environments/environment';

export const API_BASE_URL = environment.apiUrl.replace(/\/+$/, '');

export const API_ENDPOINTS = {
  base: API_BASE_URL,
  admin: `${API_BASE_URL}/admin`,
  adminCustomers: `${API_BASE_URL}/admin/customers`,
  categories: `${API_BASE_URL}/categories`,
  orders: `${API_BASE_URL}/orders`,
  payments: `${API_BASE_URL}/payments`,
  products: `${API_BASE_URL}/products`,
  users: `${API_BASE_URL}/users`,
} as const;
