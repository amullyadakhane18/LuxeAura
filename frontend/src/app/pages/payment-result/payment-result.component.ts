import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { OrderService } from '../../services/order.service';
import { PaymentService, RazorpayCheckoutSuccessPayload } from '../../services/payment.service';
import { JewelleryService } from '../../services/jewellery.service';
import { AuthService } from '../../core/services/auth.service';
import { InrCurrencyPipe } from '../../shared/pipes/inr-currency.pipe';
import { OrderStatusBadgeComponent } from '../../shared/components/order-status-badge/order-status-badge.component';
import { Order } from '../../models/order.model';

type VerifiedPaymentView = 'paid' | 'failed' | 'pending' | 'refunded';

const REASON_MESSAGES: Record<string, string> = {
  missing_fields: 'The payment gateway callback was missing required verification fields.',
  invalid_order: 'The order reference returned by the payment gateway was invalid.',
  invalid_amount: 'The payment amount could not be validated.',
  invalid_key: 'Gateway merchant verification failed.',
  invalid_signature: 'Payment signature verification failed. Your order was not marked as paid.',
  order_not_found: 'The referenced order could not be found.',
  ineligible_order: 'This order is not eligible for online Razorpay payment.',
  txnid_mismatch: 'The Razorpay order reference did not match this order.',
  amount_mismatch: 'The payment amount did not match the verified order total.',
  refunded: 'This order has already been refunded.',
  invalid_status: 'The payment gateway returned an unrecognized or inconsistent status.',
  already_paid: 'This order has already been paid.',
  concurrency_conflict: 'Payment status changed concurrently. Please refresh to check the latest status.',
  late_payment_cancelled:
    'Your online payment was verified by Razorpay, however this order was already cancelled. A refund review has been automatically created.',
  callback_error: 'An error occurred while verifying the payment callback.'
};

@Component({
  selector: 'app-payment-result',
  standalone: true,
  imports: [CommonModule, RouterModule, InrCurrencyPipe, OrderStatusBadgeComponent],
  templateUrl: './payment-result.component.html',
  styleUrl: './payment-result.component.css'
})
export class PaymentResultComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly orderService = inject(OrderService);
  private readonly paymentService = inject(PaymentService);
  private readonly jewelleryService = inject(JewelleryService);
  private readonly authService = inject(AuthService);

  readonly order = signal<Order | null>(null);
  readonly orderId = signal<string | null>(null);
  readonly reasonCode = signal<string | null>(null);
  readonly isLoading = signal<boolean>(true);
  readonly isRetrying = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly retryError = signal<string | null>(null);

  /**
   * Display state is derived strictly from the backend's verified order.paymentStatus,
   * never from the route URL (/payment/success vs /payment/failure).
   */
  readonly verifiedView = computed<VerifiedPaymentView | null>(() => {
    const ord = this.order();
    if (!ord) return null;

    if (ord.orderStatus === 'Cancelled' && ord.latePaymentReview?.flagged) {
      return 'failed';
    }

    switch (ord.paymentStatus) {
      case 'Paid':
        return 'paid';
      case 'Failed':
        return 'failed';
      case 'Refunded':
        return 'refunded';
      default:
        return 'pending';
    }
  });

  readonly canRetryPayment = computed<boolean>(() => {
    const ord = this.order();
    if (!ord) return false;
    return (
      ord.paymentMethod === 'Online' &&
      (ord.paymentStatus === 'Pending' || ord.paymentStatus === 'Failed') &&
      (ord.orderStatus === 'Pending' || ord.orderStatus === 'Confirmed')
    );
  });

  readonly reasonDescription = computed<string | null>(() => {
    const code = this.reasonCode();
    if (!code) return null;
    return REASON_MESSAGES[code] || 'Payment could not be verified.';
  });

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    const id = params.get('orderId')?.trim() || null;
    const reason = params.get('reason')?.trim().toLowerCase() || null;

    this.orderId.set(id);
    this.reasonCode.set(reason);

    if (!id) {
      this.isLoading.set(false);
      this.errorMessage.set(
        this.reasonDescription() || 'Order reference is missing. Please check My Orders for your payment status.'
      );
      return;
    }

    this.verifyOrderStatus(id);
  }

  verifyOrderStatus(id: string): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    this.orderService.getOrderById(id).subscribe({
      next: (res) => {
        this.isLoading.set(false);
        if (res.success && res.order) {
          this.order.set(res.order);
          if (res.order.paymentStatus === 'Paid') {
            this.jewelleryService.clearPurchasedItems(res.order._id, res.order.items);
          }
        } else {
          this.errorMessage.set('Unable to verify order payment status.');
        }
      },
      error: (err) => {
        this.isLoading.set(false);
        this.errorMessage.set(
          this.orderService.extractErrorMessage(
            err,
            'Unable to verify your order payment status.'
          )
        );
      }
    });
  }

  refreshStatus(): void {
    const id = this.orderId();
    if (id && !this.isLoading()) {
      this.verifyOrderStatus(id);
    }
  }

  retryPayment(): void {
    const ord = this.order();
    if (!ord || !this.canRetryPayment() || this.isRetrying()) {
      return;
    }

    this.isRetrying.set(true);
    this.retryError.set(null);

    this.paymentService.createRazorpayOrder({ orderId: ord._id }).subscribe({
      next: (res) => {
        if (res.success && res.razorpayOrderId && res.keyId) {
          if (res.mockMode === true) {
            this.verifyRetriedPayment(
              ord._id,
              this.paymentService.createMockPaymentPayload(res.razorpayOrderId)
            );
            return;
          }

          const user = this.authService.currentUser();
          this.paymentService
            .openRazorpayCheckout(
              {
                key: res.keyId,
                amount: res.amount,
                currency: res.currency || 'INR',
                name: 'Maison LuxeAura',
                description: `Order #${ord.orderNumber}`,
                order_id: res.razorpayOrderId,
                prefill: {
                  name: user?.name || ord.shippingAddress?.recipientName || '',
                  email: user?.email || '',
                  contact: ord.shippingAddress?.mobile || user?.mobile || ''
                },
                theme: { color: '#1A1715' },
                handler: (rzpResponse) => {
                  this.verifyRetriedPayment(ord._id, rzpResponse);
                },
                modal: {
                  ondismiss: () => {
                    this.isRetrying.set(false);
                  }
                }
              },
              (failureEvent) => {
                const desc =
                  failureEvent?.error?.description ||
                  failureEvent?.error?.reason ||
                  'Razorpay payment failed. Please try again.';
                this.paymentService
                  .reportRazorpayFailure({
                    orderId: ord._id,
                    razorpay_order_id:
                      failureEvent?.error?.metadata?.order_id || res.razorpayOrderId,
                    razorpay_payment_id: failureEvent?.error?.metadata?.payment_id || '',
                    code: failureEvent?.error?.code || 'payment_failed',
                    reason: failureEvent?.error?.reason || '',
                    description: desc
                  })
                  .subscribe({
                    next: (failRes) => {
                      if (failRes.order) this.order.set(failRes.order);
                      this.jewelleryService.loadProducts();
                    },
                    error: () => this.jewelleryService.loadProducts()
                  });
                this.isRetrying.set(false);
                this.retryError.set(desc);
              }
            )
            .catch((err) => {
              this.isRetrying.set(false);
              this.retryError.set(
                this.paymentService.extractErrorMessage(
                  err,
                  'Unable to open Razorpay checkout.'
                )
              );
            });
        } else {
          this.isRetrying.set(false);
          this.retryError.set(res.message || 'Unable to initiate Razorpay payment.');
        }
      },
      error: (err) => {
        this.isRetrying.set(false);
        this.retryError.set(
          this.paymentService.extractErrorMessage(
            err,
            'Unable to initiate Razorpay payment. Please try again.'
          )
        );
        if (err?.status === 400 || err?.status === 409) {
          this.jewelleryService.loadProducts();
        }
      }
    });
  }

  private verifyRetriedPayment(
    orderId: string,
    rzpResponse: RazorpayCheckoutSuccessPayload
  ): void {
    this.paymentService
      .verifyRazorpayPayment({
        orderId,
        razorpay_order_id: rzpResponse.razorpay_order_id,
        razorpay_payment_id: rzpResponse.razorpay_payment_id,
        razorpay_signature: rzpResponse.razorpay_signature
      })
      .subscribe({
        next: (verifyRes) => {
          this.isRetrying.set(false);
          if (verifyRes.success && verifyRes.order) {
            this.order.set(verifyRes.order);
            this.jewelleryService.clearPurchasedItems(
              verifyRes.order._id,
              verifyRes.order.items
            );
            this.jewelleryService.loadProducts();
            if (!verifyRes.latePayment) {
              this.router.navigate(['/order-confirmation', verifyRes.order._id], {
                state: { order: verifyRes.order }
              });
            }
          } else {
            this.retryError.set(
              verifyRes.message || 'Unable to verify Razorpay payment.'
            );
          }
        },
        error: (verifyErr) => {
          this.isRetrying.set(false);
          this.retryError.set(
            this.paymentService.extractErrorMessage(
              verifyErr,
              'Payment verification failed.'
            )
          );
          if (verifyErr?.status === 400 || verifyErr?.status === 409) {
            this.jewelleryService.loadProducts();
          }
        }
      });
  }
}
