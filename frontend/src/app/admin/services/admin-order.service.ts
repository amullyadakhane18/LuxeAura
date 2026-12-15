import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_ENDPOINTS } from '../../core/config/api.config';
import {
  AdminOrderQueryParams,
  AdminOrdersResponse,
  CreateRefundRequest,
  OrderDetailResponse,
  OrderHistoryResponse,
  OrderStatus,
  RecordCodCollectionRequest,
  RecoverOrderRequest,
  UpdateOrderStatusResponse,
  UpdateOrderTrackingRequest,
  UpdateOrderTrackingResponse,
  UpdateRefundStatusRequest,
  UpdateReturnStatusRequest,
  UpdateReturnStatusResponse
} from '../../models/order.model';

@Injectable({
  providedIn: 'root'
})
export class AdminOrderService {
  private readonly http = inject(HttpClient);
  private readonly ORDERS_BASE = API_ENDPOINTS.orders;
  private readonly API_BASE = `${this.ORDERS_BASE}/admin`;

  getAllOrders(query: AdminOrderQueryParams = {}): Observable<AdminOrdersResponse> {
    let params = new HttpParams();

    if (query.page !== undefined && query.page !== null) {
      params = params.set('page', query.page.toString());
    }
    if (query.limit !== undefined && query.limit !== null) {
      params = params.set('limit', query.limit.toString());
    }
    if (query.checkoutState) {
      params = params.set('checkoutState', query.checkoutState);
    }
    if (query.status && query.status !== 'All') {
      params = params.set('status', query.status);
    }
    if (query.paymentStatus && query.paymentStatus !== 'All') {
      params = params.set('paymentStatus', query.paymentStatus);
    }
    if (query.paymentMethod && query.paymentMethod !== 'All') {
      params = params.set('paymentMethod', query.paymentMethod);
    }
    if (query.refundStatus && query.refundStatus !== 'All') {
      params = params.set('refundStatus', query.refundStatus);
    }
    if (query.latePaymentOnly) {
      params = params.set('latePaymentOnly', 'true');
    }
    if (query.startDate) {
      params = params.set('startDate', query.startDate);
    }
    if (query.endDate) {
      params = params.set('endDate', query.endDate);
    }
    if (query.search && query.search.trim()) {
      params = params.set('search', query.search.trim());
    }

    return this.http.get<AdminOrdersResponse>(`${this.API_BASE}/all`, { params });
  }

  getOrderById(id: string): Observable<OrderDetailResponse> {
    return this.http.get<OrderDetailResponse>(
      `${this.API_BASE}/${encodeURIComponent(id)}`
    );
  }

  getOrderHistory(id: string): Observable<OrderHistoryResponse> {
    return this.http.get<OrderHistoryResponse>(
      `${this.API_BASE}/${encodeURIComponent(id)}/history`
    );
  }

  updateOrderStatus(
    id: string,
    status: OrderStatus,
    reason = ''
  ): Observable<UpdateOrderStatusResponse> {
    return this.http.patch<UpdateOrderStatusResponse>(
      `${this.API_BASE}/${encodeURIComponent(id)}/status`,
      { status, reason }
    );
  }

  adminCancelOrder(id: string, reason: string): Observable<OrderDetailResponse & { message: string }> {
    return this.http.post<OrderDetailResponse & { message: string }>(
      `${this.API_BASE}/${encodeURIComponent(id)}/cancel`,
      { reason }
    );
  }

  recoverOrder(
    id: string,
    payload: RecoverOrderRequest
  ): Observable<OrderDetailResponse & { message: string }> {
    return this.http.post<OrderDetailResponse & { message: string }>(
      `${this.API_BASE}/${encodeURIComponent(id)}/recover`,
      payload
    );
  }

  recordCodCollection(
    id: string,
    payload: RecordCodCollectionRequest
  ): Observable<OrderDetailResponse & { message: string }> {
    return this.http.post<OrderDetailResponse & { message: string }>(
      `${this.API_BASE}/${encodeURIComponent(id)}/cod-collection`,
      payload
    );
  }

  createRefund(
    id: string,
    payload: CreateRefundRequest
  ): Observable<OrderDetailResponse & { message: string }> {
    return this.http.post<OrderDetailResponse & { message: string }>(
      `${this.API_BASE}/${encodeURIComponent(id)}/refunds`,
      payload
    );
  }

  updateRefundStatus(
    id: string,
    refundId: string,
    payload: UpdateRefundStatusRequest
  ): Observable<OrderDetailResponse & { message: string }> {
    return this.http.patch<OrderDetailResponse & { message: string }>(
      `${this.API_BASE}/${encodeURIComponent(id)}/refunds/${encodeURIComponent(refundId)}`,
      payload
    );
  }

  updateOrderTracking(
    id: string,
    payload: UpdateOrderTrackingRequest
  ): Observable<UpdateOrderTrackingResponse> {
    return this.http.patch<UpdateOrderTrackingResponse>(
      `${this.ORDERS_BASE}/${encodeURIComponent(id)}/tracking`,
      payload
    );
  }

  updateReturnStatus(
    id: string,
    payload: UpdateReturnStatusRequest
  ): Observable<UpdateReturnStatusResponse> {
    return this.http.patch<UpdateReturnStatusResponse>(
      `${this.API_BASE}/${encodeURIComponent(id)}/return`,
      payload
    );
  }

  extractErrorMessage(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return 'Unable to reach the LuxeAura server. Please verify the backend is running.';
      }
      if (typeof error.error?.message === 'string' && error.error.message.trim()) {
        return error.error.message.trim();
      }
      if (error.status === 401) {
        return 'Admin session expired. Please sign in again.';
      }
      if (error.status === 403) {
        return 'Administrator permission required for this action.';
      }
    }
    if (error instanceof Error && error.message.trim()) {
      return error.message.trim();
    }
    return fallback;
  }
}
