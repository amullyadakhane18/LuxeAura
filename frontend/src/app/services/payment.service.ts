import { Injectable, NgZone, inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_ENDPOINTS } from '../core/config/api.config';
import {
  CreateOrderItemPayload,
  Order,
  ShippingAddress
} from '../models/order.model';

export interface RazorpayCreateOrderRequest {
  orderId?: string;
  items?: CreateOrderItemPayload[];
  shippingAddress?: ShippingAddress;
  notes?: string;
}

export interface RazorpayCreateOrderResponse {
  success: boolean;
  message?: string;
  idempotent?: boolean;
  mockMode?: boolean;
  keyId: string;
  razorpayOrderId: string;
  amount: number; // paise
  currency: string;
  orderId: string;
  orderNumber?: string;
  amountINR?: number;
}

export interface RazorpayVerifyRequest {
  orderId: string;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface RazorpayVerifyResponse {
  success: boolean;
  message: string;
  idempotent?: boolean;
  latePayment?: boolean;
  order: Order;
}

export interface RazorpayFailureReportRequest {
  orderId: string;
  razorpay_order_id?: string;
  razorpay_payment_id?: string;
  reason?: string;
  code?: string;
  description?: string;
}

export interface RazorpayCheckoutSuccessPayload {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface RazorpayCheckoutFailurePayload {
  error?: {
    code?: string;
    description?: string;
    source?: string;
    step?: string;
    reason?: string;
    metadata?: {
      order_id?: string;
      payment_id?: string;
    };
  };
}

export interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description?: string;
  order_id: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  notes?: Record<string, string>;
  theme?: {
    color?: string;
  };
  handler: (response: RazorpayCheckoutSuccessPayload) => void;
  modal?: {
    ondismiss?: () => void;
    escape?: boolean;
    backdropclose?: boolean;
  };
}

interface RazorpayInstance {
  open(): void;
  on(event: 'payment.failed', handler: (response: RazorpayCheckoutFailurePayload) => void): void;
}

type RazorpayConstructor = new (options: RazorpayCheckoutOptions) => RazorpayInstance;

@Injectable({
  providedIn: 'root'
})
export class PaymentService {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);
  private readonly ngZone = inject(NgZone);
  private readonly API_BASE = API_ENDPOINTS.payments;
  private readonly CHECKOUT_SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';

  /**
   * Create a Razorpay order on the backend for an existing order or new online checkout items.
   * Amounts and totals are computed strictly by the backend.
   */
  createRazorpayOrder(
    payload: RazorpayCreateOrderRequest | string,
    idempotencyKey?: string
  ): Observable<RazorpayCreateOrderResponse> {
    const body: RazorpayCreateOrderRequest =
      typeof payload === 'string' ? { orderId: payload } : payload;
    const trimmedKey = idempotencyKey?.trim();
    const options = trimmedKey
      ? { headers: { 'Idempotency-Key': trimmedKey } }
      : undefined;
    return this.http.post<RazorpayCreateOrderResponse>(
      `${this.API_BASE}/razorpay/create-order`,
      body,
      options
    );
  }

  /**
   * Build mock Razorpay payment verification details when backend responds with mockMode: true.
   */
  createMockPaymentPayload(razorpayOrderId: string): RazorpayCheckoutSuccessPayload {
    return {
      razorpay_order_id: razorpayOrderId,
      razorpay_payment_id: `pay_mock_${Date.now()}`,
      razorpay_signature: 'mock_signature'
    };
  }

  /**
   * Verify Razorpay Checkout payment signature on the backend.
   */
  verifyRazorpayPayment(
    payload: RazorpayVerifyRequest
  ): Observable<RazorpayVerifyResponse> {
    return this.http.post<RazorpayVerifyResponse>(
      `${this.API_BASE}/razorpay/verify`,
      payload
    );
  }

  /**
   * Report a failed Razorpay Checkout attempt so reserved stock can be released once.
   */
  reportRazorpayFailure(
    payload: RazorpayFailureReportRequest
  ): Observable<{ success: boolean; message: string; order?: Order }> {
    return this.http.post<{ success: boolean; message: string; order?: Order }>(
      `${this.API_BASE}/razorpay/failure`,
      payload
    );
  }

  /**
   * Open the Razorpay Checkout modal using the global Razorpay script.
   * Runs callbacks inside NgZone so Angular state updates seamlessly.
   */
  async openRazorpayCheckout(
    options: RazorpayCheckoutOptions,
    onPaymentFailed?: (response: RazorpayCheckoutFailurePayload) => void
  ): Promise<void> {
    const RazorpayCtor = await this.ensureRazorpayLoaded();

    const zonedOptions: RazorpayCheckoutOptions = {
      ...options,
      handler: (response: RazorpayCheckoutSuccessPayload) => {
        this.ngZone.run(() => options.handler(response));
      },
      modal: options.modal
        ? {
            ...options.modal,
            ondismiss: options.modal.ondismiss
              ? () => {
                  this.ngZone.run(() => options.modal?.ondismiss?.());
                }
              : undefined
          }
        : undefined
    };

    const instance = new RazorpayCtor(zonedOptions);
    if (onPaymentFailed) {
      instance.on('payment.failed', (failureResponse: RazorpayCheckoutFailurePayload) => {
        this.ngZone.run(() => onPaymentFailed(failureResponse));
      });
    }
    instance.open();
  }

  private ensureRazorpayLoaded(): Promise<RazorpayConstructor> {
    const win = this.document.defaultView as (Window & { Razorpay?: RazorpayConstructor }) | null;
    if (win && typeof win.Razorpay === 'function') {
      return Promise.resolve(win.Razorpay);
    }

    return new Promise((resolve, reject) => {
      if (!win) {
        reject(new Error('Razorpay Checkout is only available in a browser environment.'));
        return;
      }

      const existingScript = this.document.querySelector(
        `script[src="${this.CHECKOUT_SCRIPT_URL}"]`
      ) as HTMLScriptElement | null;

      if (existingScript) {
        const handleLoad = () => {
          if (typeof win.Razorpay === 'function') {
            resolve(win.Razorpay);
          } else {
            reject(new Error('Unable to initialize Razorpay Checkout SDK.'));
          }
        };
        const handleError = () => {
          reject(new Error('Failed to load Razorpay Checkout script. Please check your connection.'));
        };
        existingScript.addEventListener('load', handleLoad, { once: true });
        existingScript.addEventListener('error', handleError, { once: true });
        setTimeout(() => {
          if (typeof win.Razorpay === 'function') {
            resolve(win.Razorpay);
          }
        }, 1500);
        return;
      }

      const script = this.document.createElement('script');
      script.src = this.CHECKOUT_SCRIPT_URL;
      script.async = true;
      script.onload = () => {
        if (typeof win.Razorpay === 'function') {
          resolve(win.Razorpay);
        } else {
          reject(new Error('Unable to initialize Razorpay Checkout SDK.'));
        }
      };
      script.onerror = () => {
        reject(new Error('Failed to load Razorpay Checkout script. Please check your connection.'));
      };
      this.document.head.appendChild(script);
    });
  }

  extractErrorMessage(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return 'Unable to reach the LuxeAura payment server. Please check your connection and try again.';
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
      if (error.status === 409) {
        return 'This order is no longer eligible for online payment.';
      }
    }
    if (error instanceof Error && error.message.trim()) {
      return error.message.trim();
    }
    return fallback;
  }
}
