import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_ENDPOINTS } from '../core/config/api.config';
import {
  CancelOrderResponse,
  CreateOrderRequest,
  CreateOrderResponse,
  CreateReturnRequest,
  MyOrdersResponse,
  OrderDetailResponse,
  OrderHistoryResponse,
  OrderStatus,
  OrderTrackingResponse
} from '../models/order.model';

@Injectable({
  providedIn: 'root'
})
export class OrderService {
  private readonly http = inject(HttpClient);
  private readonly API_BASE = API_ENDPOINTS.orders;

  createOrder(
    payload: CreateOrderRequest,
    idempotencyKey?: string
  ): Observable<CreateOrderResponse> {
    const trimmedKey = idempotencyKey?.trim();
    const options = trimmedKey
      ? { headers: { 'Idempotency-Key': trimmedKey } }
      : undefined;
    return this.http.post<CreateOrderResponse>(this.API_BASE, payload, options);
  }

  getMyOrders(options?: {
    page?: number;
    limit?: number;
    status?: OrderStatus | 'All';
  }): Observable<MyOrdersResponse> {
    let params = new HttpParams();
    if (options?.page !== undefined) {
      params = params.set('page', options.page.toString());
    }
    if (options?.limit !== undefined) {
      params = params.set('limit', options.limit.toString());
    }
    if (options?.status && options.status !== 'All') {
      params = params.set('status', options.status);
    }
    return this.http.get<MyOrdersResponse>(`${this.API_BASE}/my-orders`, { params });
  }

  getOrderById(id: string): Observable<OrderDetailResponse> {
    return this.http.get<OrderDetailResponse>(
      `${this.API_BASE}/${encodeURIComponent(id)}`
    );
  }

  getOrderTracking(id: string): Observable<OrderTrackingResponse> {
    return this.http.get<OrderTrackingResponse>(
      `${this.API_BASE}/${encodeURIComponent(id)}/tracking`
    );
  }

  getOrderHistory(id: string): Observable<OrderHistoryResponse> {
    return this.http.get<OrderHistoryResponse>(
      `${this.API_BASE}/${encodeURIComponent(id)}/history`
    );
  }

  cancelOrder(id: string, reason = ''): Observable<CancelOrderResponse> {
    return this.http.post<CancelOrderResponse>(
      `${this.API_BASE}/${encodeURIComponent(id)}/cancel`,
      { reason }
    );
  }

  requestReturn(
    id: string,
    payload: CreateReturnRequest
  ): Observable<OrderDetailResponse & { message: string }> {
    return this.http.post<OrderDetailResponse & { message: string }>(
      `${this.API_BASE}/${encodeURIComponent(id)}/return`,
      payload
    );
  }

  extractErrorMessage(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return 'Unable to reach the LuxeAura server. Please check your connection and try again.';
      }
      if (typeof error.error?.message === 'string' && error.error.message.trim()) {
        return error.error.message.trim();
      }
      if (error.status === 401) {
        return 'Your session has expired. Please sign in again.';
      }
      if (error.status === 404) {
        return 'The requested order could not be found.';
      }
    }
    if (error instanceof Error && error.message.trim()) {
      return error.message.trim();
    }
    return fallback;
  }
}
