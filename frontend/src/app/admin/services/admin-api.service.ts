import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_ENDPOINTS } from '../../core/config/api.config';
import {
  AdminCategory,
  AdminProduct,
  CategoryListResponse,
  DashboardResponse,
  ImageUploadResponse,
  NextProductIdResponse,
  ProductListResponse
} from '../models/admin.model';

@Injectable({
  providedIn: 'root'
})
export class AdminApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = API_ENDPOINTS.base;

  // Dashboard API
  getDashboardStats(filters?: {
    range?: string;
    startDate?: string;
    endDate?: string;
  }): Observable<DashboardResponse> {
    let params = new HttpParams();
    if (filters?.range && filters.range !== 'all') {
      params = params.set('range', filters.range);
    }
    if (filters?.startDate) {
      params = params.set('startDate', filters.startDate);
    }
    if (filters?.endDate) {
      params = params.set('endDate', filters.endDate);
    }
    return this.http.get<DashboardResponse>(`${this.baseUrl}/admin/dashboard`, { params });
  }

  // Product APIs
  getProducts(filters: {
    page?: number;
    limit?: number;
    search?: string;
    category?: string;
    status?: string;
    sort?: string;
    isEditorial?: boolean;
  } = {}): Observable<ProductListResponse> {
    let params = new HttpParams();

    if (filters.page) params = params.set('page', filters.page.toString());
    if (filters.limit) params = params.set('limit', filters.limit.toString());
    if (filters.search) params = params.set('search', filters.search);
    if (filters.category) params = params.set('category', filters.category);
    if (filters.status) params = params.set('status', filters.status);
    if (filters.sort) params = params.set('sort', filters.sort);
    if (typeof filters.isEditorial === 'boolean') {
      params = params.set('isEditorial', String(filters.isEditorial));
    }

    return this.http.get<ProductListResponse>(`${this.baseUrl}/products`, { params });
  }

  getProductById(id: string): Observable<{ success: boolean; product: AdminProduct }> {
    return this.http.get<{ success: boolean; product: AdminProduct }>(
      `${this.baseUrl}/products/${encodeURIComponent(id)}?includeInactive=true`
    );
  }

  getNextProductId(category: string): Observable<NextProductIdResponse> {
    const params = new HttpParams().set('category', category);
    return this.http.get<NextProductIdResponse>(`${this.baseUrl}/products/next-id`, { params });
  }

  createProduct(product: Partial<AdminProduct>): Observable<{ success: boolean; message: string; productId?: string; product: AdminProduct }> {
    return this.http.post<{ success: boolean; message: string; productId?: string; product: AdminProduct }>(
      `${this.baseUrl}/products`,
      product
    );
  }

  updateProduct(id: string, product: Partial<AdminProduct>): Observable<{ success: boolean; message: string; product: AdminProduct }> {
    return this.http.put<{ success: boolean; message: string; product: AdminProduct }>(
      `${this.baseUrl}/products/${encodeURIComponent(id)}`,
      product
    );
  }

  deleteProduct(id: string): Observable<{ success: boolean; message: string }> {
    return this.http.delete<{ success: boolean; message: string }>(
      `${this.baseUrl}/products/${encodeURIComponent(id)}`
    );
  }

  restoreProduct(id: string): Observable<{ success: boolean; message: string; product: AdminProduct }> {
    return this.http.patch<{ success: boolean; message: string; product: AdminProduct }>(
      `${this.baseUrl}/products/${encodeURIComponent(id)}/restore`,
      {}
    );
  }

  updateProductInventory(
    id: string,
    payload: { stockQuantity: number; reason?: string }
  ): Observable<{ success: boolean; message: string; product: AdminProduct }> {
    return this.http.patch<{ success: boolean; message: string; product: AdminProduct }>(
      `${this.baseUrl}/products/${encodeURIComponent(id)}/inventory`,
      payload
    );
  }

  // Category APIs
  getCategories(all: boolean = true): Observable<CategoryListResponse> {
    const params = new HttpParams().set('all', all ? 'true' : 'false');
    return this.http.get<CategoryListResponse>(`${this.baseUrl}/categories`, { params });
  }

  getCategoryById(id: string): Observable<{ success: boolean; category: AdminCategory }> {
    return this.http.get<{ success: boolean; category: AdminCategory }>(
      `${this.baseUrl}/categories/${encodeURIComponent(id)}`
    );
  }

  createCategory(category: Partial<AdminCategory>): Observable<{ success: boolean; message: string; category: AdminCategory }> {
    return this.http.post<{ success: boolean; message: string; category: AdminCategory }>(
      `${this.baseUrl}/categories`,
      category
    );
  }

  updateCategory(id: string, category: Partial<AdminCategory>): Observable<{ success: boolean; message: string; category: AdminCategory }> {
    return this.http.put<{ success: boolean; message: string; category: AdminCategory }>(
      `${this.baseUrl}/categories/${encodeURIComponent(id)}`,
      category
    );
  }

  deleteCategory(id: string): Observable<{ success: boolean; message: string }> {
    return this.http.delete<{ success: boolean; message: string }>(
      `${this.baseUrl}/categories/${encodeURIComponent(id)}`
    );
  }

  // Cloudinary Upload API
  uploadImage(file: File): Observable<ImageUploadResponse> {
    const formData = new FormData();
    formData.append('image', file);

    return this.http.post<ImageUploadResponse>(`${this.baseUrl}/upload/image`, formData);
  }

  /**
   * Extract an actionable API/validation error message from HttpErrorResponse or Error.
   */
  extractErrorMessage(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return 'Unable to reach the LuxeAura server. Please verify the backend is running.';
      }
      if (typeof error.error?.message === 'string' && error.error.message.trim()) {
        return error.error.message.trim();
      }
      if (typeof error.error?.error === 'string' && error.error.error.trim()) {
        return error.error.error.trim();
      }
      if (typeof error.error === 'string' && error.error.trim()) {
        const rawText = error.error.trim();
        try {
          const parsed = JSON.parse(rawText) as { message?: unknown };
          if (typeof parsed?.message === 'string' && parsed.message.trim()) {
            return parsed.message.trim();
          }
        } catch {
          // Not JSON; check for Express HTML error summary (e.g. <pre>Cannot PATCH ...</pre>)
        }
        const preMatch = /<pre>([\s\S]*?)<\/pre>/i.exec(rawText);
        if (preMatch && preMatch[1]?.trim()) {
          const cleanPre = preMatch[1].replace(/<[^>]+>/g, '').trim();
          return error.status ? `${cleanPre} (HTTP ${error.status})` : cleanPre;
        }
        if (!rawText.startsWith('<')) {
          return rawText;
        }
      }
      if (error.status === 401) {
        return 'Admin session expired. Please sign in again.';
      }
      if (error.status === 403) {
        return 'Administrator permission required for this action.';
      }
      if (error.status >= 400 && typeof error.message === 'string' && error.message.trim()) {
        return error.message.trim();
      }
    }
    if (error instanceof Error && error.message.trim()) {
      return error.message.trim();
    }
    return fallback;
  }
}
