import {
  Component,
  DestroyRef,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { Subscription, interval, switchMap } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { OrderService } from '../../services/order.service';
import { PaymentService, RazorpayCheckoutSuccessPayload } from '../../services/payment.service';
import { JewelleryService } from '../../services/jewellery.service';
import { AuthService } from '../../core/services/auth.service';
import { InrCurrencyPipe } from '../../shared/pipes/inr-currency.pipe';
import { OrderStatusBadgeComponent } from '../../shared/components/order-status-badge/order-status-badge.component';
import {
  CanonicalTrackingStatus,
  ORDER_TIMELINE_STEPS,
  Order,
  OrderStatus,
  OrderTimelineEvent,
  StatusHistoryEntry,
  TRACKING_TIMELINE_STAGES,
  getTrackingDisplayLabel,
  hasRealCourierAssigned,
  isOrderCancellable,
  isOrderShippingLocked,
  normalizeOrderTrackingStatus,
  sanitizeCustomerMessage
} from '../../models/order.model';

export interface ProgressMilestone {
  key: string;
  label: string;
  state: 'completed' | 'active' | 'upcoming' | 'cancelled' | 'refund-active' | 'refund-completed';
  timestamp?: string | null;
  location?: string;
  note?: string;
  courierName?: string;
  trackingId?: string;
  trackingUrl?: string | null;
  refundAmount?: number;
}

@Component({
  selector: 'app-order-detail',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, InrCurrencyPipe, OrderStatusBadgeComponent],
  templateUrl: './order-detail.component.html',
  styleUrl: './order-detail.component.css'
})
export class OrderDetailComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly orderService = inject(OrderService);
  private readonly paymentService = inject(PaymentService);
  private readonly jewelleryService = inject(JewelleryService);
  private readonly authService = inject(AuthService);

  @ViewChild('cancelDialog') cancelDialogRef?: ElementRef<HTMLDialogElement>;
  @ViewChild('returnDialog') returnDialogRef?: ElementRef<HTMLDialogElement>;

  readonly timelineSteps = ORDER_TIMELINE_STEPS;
  readonly trackingStages = TRACKING_TIMELINE_STAGES;
  private readonly returnWindowDays = 7;
  private readonly pollingIntervalMs = 10000;
  private pollingSubscription: Subscription | null = null;
  private copyResetTimer: ReturnType<typeof setTimeout> | null = null;
  private lastCopyAnnouncement = '';

  readonly order = signal<Order | null>(null);
  readonly timelineEvents = signal<OrderTimelineEvent[]>([]);
  readonly isLoading = signal<boolean>(true);
  readonly errorMessage = signal<string | null>(null);

  readonly isCancelling = signal<boolean>(false);
  readonly isRetryingPayment = signal<boolean>(false);
  readonly isSubmittingReturn = signal<boolean>(false);
  readonly cancelReasonPreset = signal<string>('');
  readonly cancelReason = signal<string>('');
  readonly cancelDialogError = signal<string | null>(null);
  readonly cancelPresetOptions: ReadonlyArray<string> = [
    'Need to change ring / jewellery size',
    'Ordered by mistake',
    'Delivery timeline does not suit',
    'Found a different design',
    'Change in payment method',
    'Other'
  ];
  readonly returnReason = signal<string>('');
  readonly returnNotes = signal<string>('');
  readonly returnDialogError = signal<string | null>(null);
  readonly actionSuccess = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);
  readonly copyFeedback = signal<'idle' | 'copied' | 'failed'>('idle');
  readonly copyStatusMessage = signal<string>('');

  readonly currentTrackingStatus = computed<CanonicalTrackingStatus>(() => {
    const ord = this.order();
    return normalizeOrderTrackingStatus(ord?.status || ord?.orderStatus);
  });

  readonly isLivePollingActive = computed<boolean>(() => {
    const ord = this.order();
    if (!ord) return false;
    const status = this.currentTrackingStatus();
    return (
      status === 'confirmed' ||
      status === 'packed' ||
      status === 'shipped' ||
      status === 'out_for_delivery' ||
      status === 'refund_initiated'
    );
  });

  readonly isOrderPaidForRefundNotice = computed<boolean>(() => {
    const ord = this.order();
    if (!ord) return false;
    return ord.paymentStatus === 'Paid' || !!ord.codCollection?.collected;
  });

  readonly effectiveTrackingId = computed<string>(() => {
    const t = this.order()?.tracking;
    if (!hasRealCourierAssigned(t)) return '';
    return String(t?.trackingId || t?.trackingNumber || '').trim();
  });

  readonly hasRealCourier = computed<boolean>(() => {
    return hasRealCourierAssigned(this.order()?.tracking);
  });

  readonly chronologicalStatusHistory = computed<StatusHistoryEntry[]>(() => {
    const raw = this.order()?.statusHistory;
    if (!Array.isArray(raw)) return [];
    return [...raw].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
  });

  readonly isCancelledOrRefunded = computed<boolean>(() => {
    return isOrderShippingLocked(this.order());
  });

  readonly canCancel = computed<boolean>(() => {
    const ord = this.order();
    if (!ord) return false;
    return isOrderCancellable(ord.orderStatus, ord.status || ord.orderStatus, ord);
  });

  readonly progressMilestones = computed<ProgressMilestone[]>(() => {
    const ord = this.order();
    if (!ord) return [];

    const current = this.currentTrackingStatus();
    const isCancelledFlow =
      ord.orderStatus === 'Cancelled' ||
      current === 'cancelled' ||
      current === 'refund_initiated' ||
      (current === 'refunded' && ord.orderStatus !== 'Delivered') ||
      (ord.orderStatus !== 'Delivered' &&
        (ord.refund?.status === 'initiated' || ord.refund?.status === 'completed'));

    if (!isCancelledFlow) {
      const realCourier = hasRealCourierAssigned(ord.tracking);
      return this.trackingStages.map((stage) => {
        const entry = this.getStageHistoryEntry(stage.key);
        const state = this.getStageState(stage.key);
        const isShippedStage = stage.key === 'shipped';
        return {
          key: stage.key,
          label: stage.label,
          state,
          timestamp: entry?.timestamp || null,
          location: entry?.location || '',
          note: entry
            ? sanitizeCustomerMessage(entry.message || entry.reason, stage.key, ord.totalAmount)
            : '',
          ...(isShippedStage && realCourier && (state === 'completed' || state === 'active')
            ? {
                courierName: ord.tracking?.courierName || '',
                trackingId: this.effectiveTrackingId(),
                trackingUrl: this.safeTrackingUrl()
              }
            : {})
        };
      });
    }

    // Cancelled (unpaid or paid refund flow)
    const milestones: ProgressMilestone[] = [];
    const realCourier = hasRealCourierAssigned(ord.tracking);
    const reachedBeforeCancel = this.trackingStages
      .filter((stage) => stage.key !== 'delivered')
      .map((stage) => ({ stage, entry: this.getStageHistoryEntry(stage.key) }))
      .filter((item) => !!item.entry);

    if (reachedBeforeCancel.length > 0) {
      for (const { stage, entry } of reachedBeforeCancel) {
        milestones.push({
          key: stage.key,
          label: stage.label,
          state: 'completed',
          timestamp: entry!.timestamp,
          location: entry!.location || '',
          note: sanitizeCustomerMessage(entry!.message || entry!.reason, stage.key, ord.totalAmount),
          ...(stage.key === 'shipped' && realCourier
            ? {
                courierName: ord.tracking?.courierName || '',
                trackingId: this.effectiveTrackingId(),
                trackingUrl: this.safeTrackingUrl()
              }
            : {})
        });
      }
    } else {
      const placedEntry = this.getStageHistoryEntry('pending');
      milestones.push({
        key: 'pending',
        label: 'Order Placed',
        state: 'completed',
        timestamp: placedEntry?.timestamp || ord.createdAt,
        location: placedEntry?.location || '',
        note: placedEntry
          ? sanitizeCustomerMessage(placedEntry.message || placedEntry.reason, 'pending', ord.totalAmount)
          : `Placed via ${ord.paymentMethod}`
      });
    }

    const cancelEntry = this.getStageHistoryEntry('cancelled');
    milestones.push({
      key: 'cancelled',
      label: 'Order Cancelled',
      state: 'cancelled',
      timestamp: ord.cancellation?.cancelledAt || cancelEntry?.timestamp || ord.updatedAt,
      note: sanitizeCustomerMessage(
        ord.cancellation?.reason || cancelEntry?.message || cancelEntry?.reason,
        'cancelled',
        ord.totalAmount
      )
    });

    const hasRefundFlow =
      current === 'refund_initiated' ||
      current === 'refunded' ||
      ord.paymentStatus === 'Paid' ||
      ord.paymentStatus === 'Refunded' ||
      (!!ord.refund?.status && ord.refund.status !== 'none') ||
      (!!ord.refunds && ord.refunds.length > 0);

    if (hasRefundFlow) {
      const refundInitEntry = this.getStageHistoryEntry('refund_initiated');
      const refundDoneEntry = this.getStageHistoryEntry('refunded');
      const latestRefundRec =
        ord.refunds && ord.refunds.length > 0 ? ord.refunds[ord.refunds.length - 1] : null;
      const refundAmount = ord.refund?.amount || latestRefundRec?.amount || ord.totalAmount;
      const isRefundCompleted =
        current === 'refunded' ||
        ord.refund?.status === 'completed' ||
        ord.paymentStatus === 'Refunded' ||
        ord.refundStatus === 'Refunded';

      milestones.push({
        key: 'refund_initiated',
        label: 'Refund Initiated',
        state: isRefundCompleted ? 'completed' : 'refund-active',
        timestamp:
          ord.refund?.initiatedAt ||
          refundInitEntry?.timestamp ||
          latestRefundRec?.createdAt ||
          ord.updatedAt,
        refundAmount,
        note: sanitizeCustomerMessage(
          ord.refund?.reason || refundInitEntry?.message || refundInitEntry?.reason,
          'refund_initiated',
          refundAmount
        )
      });

      milestones.push({
        key: 'refunded',
        label: 'Refund Credited',
        state: isRefundCompleted ? 'refund-completed' : 'upcoming',
        timestamp: isRefundCompleted
          ? ord.refund?.completedAt ||
            refundDoneEntry?.timestamp ||
            latestRefundRec?.processedAt ||
            ord.updatedAt
          : null,
        refundAmount,
        note: isRefundCompleted
          ? sanitizeCustomerMessage(refundDoneEntry?.message, 'refunded', refundAmount)
          : 'Awaiting settlement to your original payment method'
      });
    }

    return milestones;
  });

  readonly isReturnWindowExpired = computed<boolean>(() => {
    const ord = this.order();
    if (!ord || ord.orderStatus !== 'Delivered' || ord.paymentStatus === 'Refunded') {
      return false;
    }
    if (ord.returnRequest?.status && ord.returnRequest.status !== 'None') {
      return false;
    }
    const deliveredAt = this.resolveOrderDeliveredAt(ord);
    if (!deliveredAt) return false;
    const deadlineMs = deliveredAt.getTime() + this.returnWindowDays * 24 * 60 * 60 * 1000;
    return Date.now() > deadlineMs;
  });

  readonly canRequestReturn = computed<boolean>(() => {
    const ord = this.order();
    if (!ord) return false;
    return (
      ord.orderStatus === 'Delivered' &&
      ord.paymentStatus !== 'Refunded' &&
      (!ord.returnRequest?.status || ord.returnRequest.status === 'None') &&
      !this.isReturnWindowExpired()
    );
  });

  readonly canRetryPayment = computed<boolean>(() => {
    const ord = this.order();
    if (!ord || this.isCancelledOrRefunded()) return false;
    return (
      ord.paymentMethod === 'Online' &&
      ord.paymentStatus !== 'Paid' &&
      ord.paymentStatus !== 'Refunded' &&
      (ord.orderStatus === 'Pending' || ord.orderStatus === 'Confirmed')
    );
  });

  readonly hasTracking = computed<boolean>(() => {
    const t = this.order()?.tracking;
    return Boolean(
      t &&
        (hasRealCourierAssigned(t) ||
          t.estimatedDelivery ||
          t.dispatchedAt)
    );
  });

  readonly safeTrackingUrl = computed<string | null>(() => {
    const t = this.order()?.tracking;
    if (!hasRealCourierAssigned(t)) return null;
    const raw = t?.trackingUrl?.trim();
    if (!raw) return null;
    try {
      const parsed = new URL(raw);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null;
    } catch {
      return null;
    }
  });

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.isLoading.set(false);
      this.errorMessage.set('Order ID is missing.');
      return;
    }
    this.loadOrder(id);
  }

  ngOnDestroy(): void {
    this.stopPolling();
    if (this.copyResetTimer) {
      clearTimeout(this.copyResetTimer);
      this.copyResetTimer = null;
    }
  }

  loadOrder(id: string): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    this.orderService.getOrderById(id).subscribe({
      next: (res) => {
        this.isLoading.set(false);
        if (res.success && res.order) {
          this.order.set(res.order);
          this.loadHistory(res.order._id);
          this.startPollingIfActive(res.order._id);
        } else {
          this.errorMessage.set('Unable to load order details.');
        }
      },
      error: (err) => {
        this.isLoading.set(false);
        this.errorMessage.set(
          this.orderService.extractErrorMessage(
            err,
            'Unable to fetch order details.'
          )
        );
      }
    });
  }

  private startPollingIfActive(orderId: string): void {
    this.stopPolling();
    if (!this.isLivePollingActive()) {
      return;
    }

    this.pollingSubscription = interval(this.pollingIntervalMs)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        switchMap(() => this.orderService.getOrderById(orderId))
      )
      .subscribe({
        next: (res) => {
          if (!res.success || !res.order) return;
          const prevStatus = this.currentTrackingStatus();
          this.order.set(res.order);
          const nextStatus = normalizeOrderTrackingStatus(
            res.status || res.order.status || res.order.orderStatus
          );
          if (nextStatus !== prevStatus) {
            this.loadHistory(orderId);
          }
          if (!this.isLivePollingActive()) {
            this.stopPolling();
          }
        },
        error: (err) => {
          if (err?.status === 401 || err?.status === 403 || err?.status === 404) {
            this.stopPolling();
          }
        }
      });
  }

  private stopPolling(): void {
    if (this.pollingSubscription) {
      this.pollingSubscription.unsubscribe();
      this.pollingSubscription = null;
    }
  }

  loadHistory(id: string): void {
    this.orderService.getOrderHistory(id).subscribe({
      next: (res) => {
        if (res.success && Array.isArray(res.timeline)) {
          this.timelineEvents.set(res.timeline);
        }
      },
      error: () => {
        // Non-fatal
      }
    });
  }

  retryLoad(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      this.loadOrder(id);
    }
  }

  isStepReached(step: OrderStatus): boolean {
    const ord = this.order();
    if (!ord || ord.orderStatus === 'Cancelled') return false;
    const currentIdx = this.timelineSteps.indexOf(ord.orderStatus);
    const stepIdx = this.timelineSteps.indexOf(step);
    return currentIdx >= 0 && stepIdx >= 0 && stepIdx <= currentIdx;
  }

  isStepCurrent(step: OrderStatus): boolean {
    return this.order()?.orderStatus === step;
  }

  getStageState(stageKey: CanonicalTrackingStatus): 'completed' | 'active' | 'upcoming' {
    const current = this.currentTrackingStatus();
    if (current === 'pending' || current === 'cancelled') {
      return 'upcoming';
    }
    const orderKeys = this.trackingStages.map((s) => s.key);
    const currentIdx = orderKeys.indexOf(current as (typeof orderKeys)[number]);
    const stageIdx = orderKeys.indexOf(stageKey as (typeof orderKeys)[number]);
    if (currentIdx === -1 || stageIdx === -1) return 'upcoming';
    if (current === 'delivered') {
      return 'completed';
    }
    if (stageIdx < currentIdx) return 'completed';
    if (stageIdx === currentIdx) return 'active';
    return 'upcoming';
  }

  getStageHistoryEntry(stageKey: CanonicalTrackingStatus): StatusHistoryEntry | null {
    const history = this.chronologicalStatusHistory();
    for (let i = history.length - 1; i >= 0; i--) {
      const entry = history[i];
      if (normalizeOrderTrackingStatus(entry.status || entry.newStatus) === stageKey) {
        return entry;
      }
    }
    return null;
  }

  async copyTrackingId(): Promise<void> {
    const text = this.effectiveTrackingId();
    if (!text) return;

    let copied = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied && typeof document !== 'undefined') {
      const previousFocus = document.activeElement as HTMLElement | null;
      const field = document.createElement('textarea');
      field.value = text;
      field.setAttribute('readonly', '');
      field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
      document.body.append(field);
      field.select();
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      } finally {
        field.remove();
        previousFocus?.focus?.({ preventScroll: true });
      }
    }

    if (this.copyResetTimer) {
      clearTimeout(this.copyResetTimer);
    }

    let message = copied ? 'Copied' : 'Copy failed';
    if (message === this.lastCopyAnnouncement) {
      message += '\u00A0';
    }
    this.lastCopyAnnouncement = message;

    this.copyFeedback.set(copied ? 'copied' : 'failed');
    this.copyStatusMessage.set(message);

    this.copyResetTimer = setTimeout(() => {
      this.copyFeedback.set('idle');
      this.copyStatusMessage.set('');
      this.copyResetTimer = null;
    }, 2000);
  }

  openCancelDialog(): void {
    if (!this.canCancel() || this.isCancelling()) return;
    this.actionError.set(null);
    this.actionSuccess.set(null);
    this.cancelReasonPreset.set('');
    this.cancelReason.set('');
    this.cancelDialogError.set(null);
    this.cancelDialogRef?.nativeElement.showModal();
  }

  closeCancelDialog(): void {
    this.cancelDialogRef?.nativeElement.close();
  }

  onCancelPresetChange(preset: string): void {
    this.cancelReasonPreset.set(preset);
    this.cancelDialogError.set(null);
    if (preset && preset !== 'Other') {
      this.cancelReason.set(preset);
    } else if (preset === 'Other') {
      this.cancelReason.set('');
    }
  }

  confirmCancelOrder(): void {
    const ord = this.order();
    if (!ord || !isOrderCancellable(ord.orderStatus, ord.status || ord.orderStatus, ord) || this.isCancelling()) {
      return;
    }

    const custom = this.cancelReason().trim();
    const preset = this.cancelReasonPreset().trim();
    const reason = custom || (preset && preset !== 'Other' ? preset : '');
    if (!reason) {
      this.cancelDialogError.set('Please select or enter a reason for cancelling this order.');
      return;
    }

    this.closeCancelDialog();
    this.isCancelling.set(true);
    this.actionError.set(null);
    this.actionSuccess.set(null);

    this.orderService.cancelOrder(ord._id, reason).subscribe({
      next: (res) => {
        this.isCancelling.set(false);
        if (res.success && res.order) {
          this.order.set(res.order);
          this.loadHistory(res.order._id);
          this.startPollingIfActive(res.order._id);
          this.jewelleryService.refreshProducts();
          this.actionSuccess.set(res.message || 'Order cancelled successfully.');
        } else {
          this.actionError.set(res.message || 'Unable to cancel this order.');
        }
      },
      error: (err) => {
        this.isCancelling.set(false);
        this.actionError.set(
          this.orderService.extractErrorMessage(
            err,
            'Unable to cancel this order.'
          )
        );
      }
    });
  }

  retryPayment(): void {
    const ord = this.order();
    if (!ord || !this.canRetryPayment() || this.isRetryingPayment() || this.isCancelling()) {
      return;
    }

    this.isRetryingPayment.set(true);
    this.actionError.set(null);
    this.actionSuccess.set(null);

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
                    this.isRetryingPayment.set(false);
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
                this.isRetryingPayment.set(false);
                this.actionError.set(desc);
              }
            )
            .catch((err) => {
              this.isRetryingPayment.set(false);
              this.actionError.set(
                this.paymentService.extractErrorMessage(
                  err,
                  'Unable to open Razorpay checkout.'
                )
              );
            });
        } else {
          this.isRetryingPayment.set(false);
          this.actionError.set(res.message || 'Unable to initiate Razorpay payment.');
        }
      },
      error: (err) => {
        this.isRetryingPayment.set(false);
        this.actionError.set(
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
          this.isRetryingPayment.set(false);
          if (verifyRes.success && verifyRes.order) {
            this.order.set(verifyRes.order);
            this.loadHistory(verifyRes.order._id);
            this.startPollingIfActive(verifyRes.order._id);
            this.jewelleryService.clearPurchasedItems(
              verifyRes.order._id,
              verifyRes.order.items
            );
            this.jewelleryService.loadProducts();
            this.actionSuccess.set(
              verifyRes.message || 'Payment verified and order confirmed.'
            );
          } else {
            this.actionError.set(
              verifyRes.message || 'Unable to verify payment.'
            );
          }
        },
        error: (verifyErr) => {
          this.isRetryingPayment.set(false);
          this.actionError.set(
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

  openReturnDialog(): void {
    if (!this.canRequestReturn() || this.isSubmittingReturn()) return;
    this.actionError.set(null);
    this.actionSuccess.set(null);
    this.returnReason.set('');
    this.returnNotes.set('');
    this.returnDialogError.set(null);
    this.returnDialogRef?.nativeElement.showModal();
  }

  closeReturnDialog(): void {
    this.returnDialogRef?.nativeElement.close();
  }

  submitReturnRequest(): void {
    const ord = this.order();
    if (!ord || !this.canRequestReturn() || this.isSubmittingReturn()) {
      return;
    }

    const reason = this.returnReason().trim();
    const notes = this.returnNotes().trim();

    if (!reason) {
      this.returnDialogError.set('Please provide a reason for requesting a return.');
      return;
    }

    this.closeReturnDialog();
    this.isSubmittingReturn.set(true);
    this.actionError.set(null);
    this.actionSuccess.set(null);

    this.orderService
      .requestReturn(ord._id, {
        reason,
        ...(notes ? { notes } : {})
      })
      .subscribe({
        next: (res) => {
          this.isSubmittingReturn.set(false);
          if (res.success && res.order) {
            this.order.set(res.order);
            this.loadHistory(res.order._id);
            this.actionSuccess.set(res.message || 'Return request submitted successfully.');
          } else {
            this.actionError.set(res.message || 'Unable to submit return request.');
          }
        },
        error: (err) => {
          this.isSubmittingReturn.set(false);
          this.actionError.set(
            this.orderService.extractErrorMessage(
              err,
              'Unable to submit return request.'
            )
          );
        }
      });
  }

  private resolveOrderDeliveredAt(ord: Order): Date | null {
    if (ord.deliveredAt) {
      const dt = new Date(ord.deliveredAt);
      if (!Number.isNaN(dt.getTime())) return dt;
    }
    if (Array.isArray(ord.statusHistory)) {
      const deliveredEntries = ord.statusHistory
        .filter((entry) => entry.newStatus === 'Delivered' && entry.timestamp)
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      if (deliveredEntries.length > 0) {
        const dt = new Date(deliveredEntries[0].timestamp);
        if (!Number.isNaN(dt.getTime())) return dt;
      }
    }
    const fallback = new Date(ord.updatedAt || ord.createdAt);
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }

  formatStatusLabel(raw?: string | null): string {
    return getTrackingDisplayLabel(raw);
  }

  formatTimelineText(rawText?: string | null, statusHint?: string | null): string {
    return sanitizeCustomerMessage(rawText, statusHint, this.order()?.totalAmount || 0);
  }
}
