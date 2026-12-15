import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_ENDPOINTS } from '../../core/config/api.config';
import {
  CustomerDetailResponse,
  CustomerListResponse,
  CustomerQueryParams,
  CustomerStatsResponse,
  UpdateCustomerStatusRequest,
  UpdateCustomerStatusResponse
} from '../models/customer.model';

@Injectable({
  providedIn: 'root'
})
export class CustomerApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = API_ENDPOINTS.adminCustomers;

  /**
   * Fetch aggregate customer statistics (total, active, inactive, verified, unverified).
   * Admin JWT Bearer token is automatically attached by adminAuthInterceptor.
   */
  getCustomerStats(): Observable<CustomerStatsResponse> {
    return this.http.get<CustomerStatsResponse>(`${this.baseUrl}/stats`);
  }

  /**
   * Fetch paginated, filtered, and searched customer records.
   */
  getCustomers(query: CustomerQueryParams = {}): Observable<CustomerListResponse> {
    let params = new HttpParams();

    if (query.page !== undefined && query.page !== null) {
      params = params.set('page', query.page.toString());
    }
    if (query.limit !== undefined && query.limit !== null) {
      params = params.set('limit', query.limit.toString());
    }
    if (query.search && query.search.trim()) {
      params = params.set('search', query.search.trim());
    }
    if (query.status && query.status !== 'all') {
      params = params.set('status', query.status);
    }
    if (query.verification && query.verification !== 'all') {
      params = params.set('verification', query.verification);
    }

    return this.http.get<CustomerListResponse>(this.baseUrl, { params });
  }

  /**
   * Fetch full profile details for a single customer by MongoDB ObjectId.
   */
  getCustomerById(id: string): Observable<CustomerDetailResponse> {
    return this.http.get<CustomerDetailResponse>(
      `${this.baseUrl}/${encodeURIComponent(id)}`
    );
  }

  /**
   * Activate or deactivate a customer account.
   */
  updateCustomerStatus(
    id: string,
    isActive: boolean
  ): Observable<UpdateCustomerStatusResponse> {
    const body: UpdateCustomerStatusRequest = { isActive };
    return this.http.patch<UpdateCustomerStatusResponse>(
      `${this.baseUrl}/${encodeURIComponent(id)}/status`,
      body
    );
  }
}
