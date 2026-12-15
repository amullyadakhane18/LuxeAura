import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterModule } from '@angular/router';
import {
  AbstractControl,
  FormBuilder,
  FormGroup,
  FormsModule,
  ReactiveFormsModule,
  ValidationErrors,
  Validators
} from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { AdminOrderService } from '../services/admin-order.service';
import {
  ADMIN_CANCELLABLE_ORDER_STATUSES,
  CanonicalTrackingStatus,
  ORDER_STATUS_TRANSITIONS,
  ORDER_TIMELINE_STEPS,
  RETURN_STATUS_TRANSITIONS,
  Order,
  OrderStatus,
  OrderTimelineEvent,
  OrderUserSummary,
  PaymentStatus,
  RefundMethod,
  RefundRecord,
  RefundRecordStatus,
  ReturnStatus,
  SHIPPING_PROGRESSION_STATUSES,
  formatINR,
  getUnpaidOnlineCheckoutLabel,
  isOrderShippingLocked,
  isUnpaidOnlineCheckoutOrder,
  normalizeOrderTrackingStatus
} from '../../models/order.model';

function httpUrlValidator(control: AbstractControl): ValidationErrors | null {
  const raw = typeof control.value === 'string' ? control.value.trim() : '';
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return null;
    }
    return { invalidTrackingUrl: true };
  } catch {
    return { invalidTrackingUrl: true };
  }
}

@Component({
  selector: 'app-admin-order-detail',
  standalone: true,
  imports: [CommonModule, RouterModule, ReactiveFormsModule, FormsModule],
  templateUrl: './admin-order-detail.component.html',
  styleUrl: './admin-order-detail.component.css'
})
export class AdminOrderDetailComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly fb = inject(FormBuilder);
  private readonly adminOrderService = inject(AdminOrderService);

  readonly timelineSteps = ORDER_TIMELINE_STEPS;
  readonly refundMethods: ReadonlyArray<RefundMethod> = [
    'Original Payment Mode',
    'Razorpay Manual',
    'Bank Transfer',
    'UPI',
    'Store Credit',
    'Other'
  ];

  readonly order = signal<Order | null>(null);
  readonly timelineEvents = signal<OrderTimelineEvent[]>([]);
  readonly isLoading = signal<boolean>(true);
  readonly errorMessage = signal<string | null>(null);

  // Status transition & confirmation dialog state
  readonly isUpdatingStatus = signal<boolean>(false);
  readonly statusSuccess = signal<string | null>(null);
  readonly statusError = signal<string | null>(null);
  readonly pendingStatusTarget = signal<OrderStatus | null>(null);
  readonly statusReasonInput = signal<string>('');

  // Admin Cancel dialog state (e.g., for Processing orders)
  readonly showCancelModal = signal<boolean>(false);
  readonly cancelReasonInput = signal<string>('');
  readonly isCancelling = signal<boolean>(false);

  // Order Recovery modal state
  readonly showRecoverModal = signal<boolean>(false);
  readonly recoverTargetStatus = signal<'Pending' | 'Confirmed'>('Pending');
  readonly recoverReasonInput = signal<string>('');
  readonly isRecovering = signal<boolean>(false);
  readonly recoverError = signal<string | null>(null);

  // COD collection state
  readonly codAmountInput = signal<number>(0);
  readonly codCollectedAtInput = signal<string>('');
  readonly codNotesInput = signal<string>('');
  readonly showCodConfirmModal = signal<boolean>(false);
  readonly isRecordingCod = signal<boolean>(false);
  readonly codSuccess = signal<string | null>(null);
  readonly codError = signal<string | null>(null);

  // Refund management state
  readonly refundAmountInput = signal<number>(0);
  readonly refundMethodInput = signal<RefundMethod>('Original Payment Mode');
  readonly refundInitialStatusInput = signal<'Pending' | 'Processing' | 'Refunded'>('Pending');
  readonly refundReasonInput = signal<string>('');
  readonly refundTxRefInput = signal<string>('');
  readonly refundNotesInput = signal<string>('');
  readonly isCreatingRefund = signal<boolean>(false);
  readonly refundSuccess = signal<string | null>(null);
  readonly refundError = signal<string | null>(null);

  readonly editingRefund = signal<RefundRecord | null>(null);
  readonly editingRefundStatus = signal<RefundRecordStatus>('Processing');
  readonly editingRefundTxRef = signal<string>('');
  readonly editingRefundFailureReason = signal<string>('');
  readonly editingRefundNotes = signal<string>('');
  readonly isUpdatingRefund = signal<boolean>(false);

  // Tracking state
  readonly isUpdatingTracking = signal<boolean>(false);
  readonly trackingSuccess = signal<string | null>(null);
  readonly trackingError = signal<string | null>(null);
  readonly rtoNotesInput = signal<string>('');
  readonly rtoReasonInput = signal<string>('');

  // Return request workflow state
  readonly returnAdminNotesInput = signal<string>('');
  readonly returnRestockInput = signal<boolean>(false);
  readonly isUpdatingReturn = signal<boolean>(false);
  readonly returnSuccess = signal<string | null>(null);
  readonly returnError = signal<string | null>(null);

  readonly trackingForm: FormGroup = this.fb.group({
    status: [''],
    courierName: ['', [Validators.maxLength(100)]],
    trackingNumber: ['', [Validators.maxLength(100)]],
    trackingUrl: ['', [Validators.maxLength(1000), httpUrlValidator]],
    location: ['', [Validators.maxLength(200)]],
    message: ['', [Validators.maxLength(500)]],
    dispatchedAt: [''],
    shippingNotes: ['', [Validators.maxLength(500)]],
    authorizeCompletedEdit: [false],
    reason: ['', [Validators.maxLength(500)]]
  });

  readonly isShippingLocked = computed<boolean>(() => {
    return isOrderShippingLocked(this.order());
  });

  readonly allowedNextStatuses = computed<OrderStatus[]>(() => {
    const ord = this.order();
    if (!ord || this.isShippingLocked()) return [];
    return ORDER_STATUS_TRANSITIONS[ord.orderStatus] || [];
  });

  readonly canAdminCancelSeparately = computed<boolean>(() => {
    const ord = this.order();
    if (!ord || this.isShippingLocked()) return false;
    return (
      ADMIN_CANCELLABLE_ORDER_STATUSES.includes(ord.orderStatus) &&
      !this.allowedNextStatuses().includes('Cancelled')
    );
  });

  readonly canRecoverOrder = computed<boolean>(() => {
    const ord = this.order();
    if (!ord || ord.orderStatus !== 'Cancelled') return false;
    const canonical = this.canonicalStatus();
    if (canonical === 'refund_initiated' || canonical === 'refunded') return false;
    const refundState = String(ord.refund?.status || '').toLowerCase();
    if (refundState === 'initiated' || refundState === 'completed') return false;
    if (['Pending', 'Processing', 'Refunded'].includes(ord.refundStatus || '')) return false;
    if (ord.paymentStatus === 'Refunded') return false;
    const refunds = ord.refunds || [];
    return !refunds.some((r) => ['Pending', 'Processing', 'Refunded'].includes(r.status));
  });

  readonly isOnlinePaymentBlocked = computed<boolean>(() => {
    const ord = this.order();
    if (!ord) return false;
    return ord.paymentMethod === 'Online' && ord.paymentStatus !== 'Paid';
  });

  readonly isUnpaidOnlineCheckout = computed<boolean>(() => {
    const ord = this.order();
    return !!ord && isUnpaidOnlineCheckoutOrder(ord);
  });

  readonly unpaidOnlineCheckoutLabel = computed<string | null>(() => {
    const ord = this.order();
    return ord ? getUnpaidOnlineCheckoutLabel(ord) : null;
  });

  readonly isTrackingLocked = computed<boolean>(() => {
    const ord = this.order();
    return !!ord && (this.isShippingLocked() || ord.orderStatus === 'Delivered');
  });

  readonly canonicalStatus = computed<CanonicalTrackingStatus>(() => {
    const ord = this.order();
    return normalizeOrderTrackingStatus(ord?.status || ord?.orderStatus);
  });

  readonly activeRefundId = computed<string>(() => {
    const ord = this.order();
    if (!ord) return '';
    const latest = ord.refunds && ord.refunds.length > 0 ? ord.refunds[ord.refunds.length - 1] : null;
    return String(ord.refund?.refundId || latest?.refundId || '').trim();
  });

  readonly activeRefundAmount = computed<number>(() => {
    const ord = this.order();
    if (!ord) return 0;
    const latest = ord.refunds && ord.refunds.length > 0 ? ord.refunds[ord.refunds.length - 1] : null;
    return Number(ord.refund?.amount || latest?.amount || ord.totalAmount || 0);
  });

  readonly canCompleteRefund = computed<boolean>(() => {
    const ord = this.order();
    if (!ord) return false;
    const status = this.canonicalStatus();
    if (
      status === 'refunded' ||
      ord.refund?.status === 'completed' ||
      ord.paymentStatus === 'Refunded'
    ) {
      return false;
    }
    return (
      status === 'refund_initiated' ||
      ord.refund?.status === 'initiated' ||
      ord.refund?.status === 'requested' ||
      ord.refundStatus === 'Pending' ||
      ord.refundStatus === 'Processing'
    );
  });

  readonly customerInfo = computed<OrderUserSummary | null>(() => {
    const user = this.order()?.user;
    if (user && typeof user === 'object') {
      return user as OrderUserSummary;
    }
    return null;
  });

  readonly paidAmount = computed<number>(() => {
    const ord = this.order();
    if (!ord) return 0;
    if (ord.paymentMethod === 'Online') {
      if (ord.paymentStatus === 'Paid' || ord.paymentStatus === 'Refunded') {
        return ord.totalAmount;
      }
      if (ord.latePaymentReview?.flagged && ord.latePaymentReview.amount) {
        return ord.latePaymentReview.amount;
      }
      return 0;
    }
    if (ord.codCollection?.collected && ord.codCollection.collectedAmount > 0) {
      return ord.codCollection.collectedAmount;
    }
    if (ord.paymentStatus === 'Paid' || ord.paymentStatus === 'Refunded') {
      return ord.totalAmount;
    }
    return 0;
  });

  readonly activeRefundsTotal = computed<number>(() => {
    const refunds = this.order()?.refunds || [];
    return refunds
      .filter((r) => r.status !== 'Failed')
      .reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  });

  readonly completedRefundsTotal = computed<number>(() => {
    const refunds = this.order()?.refunds || [];
    return refunds
      .filter((r) => r.status === 'Refunded')
      .reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  });

  readonly remainingRefundable = computed<number>(() => {
    return Math.max(0, Math.round((this.paidAmount() - this.activeRefundsTotal()) * 100) / 100);
  });

  readonly allowedNextReturnStatuses = computed<Array<Exclude<ReturnStatus, 'None' | 'Requested'>>>(() => {
    const status = this.order()?.returnRequest?.status || 'None';
    return RETURN_STATUS_TRANSITIONS[status] || [];
  });

  readonly canShowRestockOption = computed<boolean>(() => {
    const ord = this.order();
    if (!ord || ord.returnRequest?.restocked) return false;
    return this.allowedNextReturnStatuses().some(
      (s) => s === 'Received' || s === 'Completed'
    );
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

  loadOrder(id: string): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);

    this.adminOrderService.getOrderById(id).subscribe({
      next: (res) => {
        this.isLoading.set(false);
        if (res.success && res.order) {
          this.setOrder(res.order);
          this.fetchHistory(res.order._id);
        } else {
          this.errorMessage.set('Unable to load order details.');
        }
      },
      error: (err) => {
        this.isLoading.set(false);
        this.errorMessage.set(
          this.adminOrderService.extractErrorMessage(
            err,
            'Unable to fetch order details.'
          )
        );
      }
    });
  }

  fetchHistory(id: string): void {
    this.adminOrderService.getOrderHistory(id).subscribe({
      next: (res) => {
        if (res.success && Array.isArray(res.timeline)) {
          this.timelineEvents.set(res.timeline);
        }
      },
      error: () => {
        // Fallback silently if history fetch fails
      }
    });
  }

  retryLoad(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      this.loadOrder(id);
    }
  }

  promptStatusChange(nextStatus: OrderStatus): void {
    const ord = this.order();
    if (!ord || this.isUpdatingStatus()) return;

    const allowed = ORDER_STATUS_TRANSITIONS[ord.orderStatus] || [];
    if (!allowed.includes(nextStatus)) {
      this.statusError.set(`Invalid transition from ${ord.orderStatus} to ${nextStatus}.`);
      return;
    }

    if (this.isTransitionBlocked(nextStatus)) {
      this.statusError.set('Payment not received. This order cannot be confirmed or dispatched.');
      return;
    }

    this.statusError.set(null);
    this.statusSuccess.set(null);
    this.statusReasonInput.set('');
    this.pendingStatusTarget.set(nextStatus);
  }

  cancelStatusPrompt(): void {
    if (this.isUpdatingStatus()) return;
    this.pendingStatusTarget.set(null);
  }

  confirmStatusUpdate(): void {
    const ord = this.order();
    const nextStatus = this.pendingStatusTarget();
    if (!ord || !nextStatus || this.isUpdatingStatus()) return;

    this.isUpdatingStatus.set(true);
    this.statusSuccess.set(null);
    this.statusError.set(null);

    this.adminOrderService
      .updateOrderStatus(ord._id, nextStatus, this.statusReasonInput().trim())
      .subscribe({
        next: (res) => {
          this.isUpdatingStatus.set(false);
          this.pendingStatusTarget.set(null);
          if (res.success && res.order) {
            this.setOrder(res.order);
            this.fetchHistory(res.order._id);
            this.statusSuccess.set(
              res.message || `Order status updated to ${res.order.orderStatus}.`
            );
          } else {
            this.statusError.set(res.message || 'Unable to update order status.');
          }
        },
        error: (err) => {
          this.isUpdatingStatus.set(false);
          this.pendingStatusTarget.set(null);
          this.statusError.set(
            this.adminOrderService.extractErrorMessage(
              err,
              'Unable to update order status.'
            )
          );
          if (err instanceof HttpErrorResponse && err.status === 409) {
            this.refreshOrderSilently(ord._id);
          }
        }
      });
  }

  openAdminCancelModal(): void {
    this.cancelReasonInput.set('');
    this.statusError.set(null);
    this.showCancelModal.set(true);
  }

  closeAdminCancelModal(): void {
    if (this.isCancelling()) return;
    this.showCancelModal.set(false);
  }

  submitAdminCancel(): void {
    const ord = this.order();
    const reason = this.cancelReasonInput().trim();
    if (!ord || !reason || this.isCancelling()) {
      if (!reason) this.statusError.set('Cancellation reason is required.');
      return;
    }

    this.isCancelling.set(true);
    this.statusError.set(null);
    this.statusSuccess.set(null);

    this.adminOrderService.adminCancelOrder(ord._id, reason).subscribe({
      next: (res) => {
        this.isCancelling.set(false);
        this.showCancelModal.set(false);
        if (res.success && res.order) {
          this.setOrder(res.order);
          this.fetchHistory(res.order._id);
          this.statusSuccess.set(res.message || 'Order cancelled successfully.');
        }
      },
      error: (err) => {
        this.isCancelling.set(false);
        this.statusError.set(
          this.adminOrderService.extractErrorMessage(err, 'Unable to cancel order.')
        );
      }
    });
  }

  openRecoverModal(): void {
    this.recoverReasonInput.set('');
    this.recoverTargetStatus.set('Pending');
    this.recoverError.set(null);
    this.showRecoverModal.set(true);
  }

  closeRecoverModal(): void {
    if (this.isRecovering()) return;
    this.showRecoverModal.set(false);
  }

  submitRecoverOrder(): void {
    const ord = this.order();
    const reason = this.recoverReasonInput().trim();
    if (!ord || this.isRecovering()) return;
    if (!reason) {
      this.recoverError.set('Authorization reason is required to recover a cancelled order.');
      return;
    }

    this.isRecovering.set(true);
    this.recoverError.set(null);

    this.adminOrderService
      .recoverOrder(ord._id, {
        reason,
        targetStatus: this.recoverTargetStatus()
      })
      .subscribe({
        next: (res) => {
          this.isRecovering.set(false);
          this.showRecoverModal.set(false);
          if (res.success && res.order) {
            this.setOrder(res.order);
            this.fetchHistory(res.order._id);
            this.statusSuccess.set(res.message || 'Order recovered successfully.');
          }
        },
        error: (err) => {
          this.isRecovering.set(false);
          this.recoverError.set(
            this.adminOrderService.extractErrorMessage(err, 'Unable to recover order.')
          );
        }
      });
  }

  openCodConfirmModal(): void {
    const ord = this.order();
    if (!ord) return;
    this.codError.set(null);
    this.codSuccess.set(null);

    const amt = Number(this.codAmountInput());
    if (!Number.isFinite(amt) || amt <= 0) {
      this.codError.set('Enter a valid collected amount greater than zero.');
      return;
    }
    if (amt > ord.totalAmount) {
      this.codError.set(`Collected amount cannot exceed payable total (${formatINR(ord.totalAmount)}).`);
      return;
    }

    this.showCodConfirmModal.set(true);
  }

  closeCodConfirmModal(): void {
    if (this.isRecordingCod()) return;
    this.showCodConfirmModal.set(false);
  }

  confirmCodCollection(): void {
    const ord = this.order();
    if (!ord || this.isRecordingCod()) return;

    this.isRecordingCod.set(true);
    this.codError.set(null);
    this.codSuccess.set(null);

    this.adminOrderService
      .recordCodCollection(ord._id, {
        collectedAmount: Number(this.codAmountInput()),
        collectedAt: this.codCollectedAtInput()
          ? new Date(this.codCollectedAtInput()).toISOString()
          : undefined,
        notes: this.codNotesInput().trim() || undefined
      })
      .subscribe({
        next: (res) => {
          this.isRecordingCod.set(false);
          this.showCodConfirmModal.set(false);
          if (res.success && res.order) {
            this.setOrder(res.order);
            this.fetchHistory(res.order._id);
            this.codSuccess.set(res.message || 'COD collection recorded.');
          }
        },
        error: (err) => {
          this.isRecordingCod.set(false);
          this.showCodConfirmModal.set(false);
          this.codError.set(
            this.adminOrderService.extractErrorMessage(err, 'Unable to record COD collection.')
          );
        }
      });
  }

  submitCreateRefund(): void {
    const ord = this.order();
    if (!ord || this.isCreatingRefund()) return;

    this.refundError.set(null);
    this.refundSuccess.set(null);

    const amount = Number(this.refundAmountInput());
    const reason = this.refundReasonInput().trim();
    const initialStatus = this.refundInitialStatusInput();
    const txRef = this.refundTxRefInput().trim();

    if (!Number.isFinite(amount) || amount <= 0) {
      this.refundError.set('Enter a valid refund amount greater than zero.');
      return;
    }
    if (amount > this.remainingRefundable()) {
      this.refundError.set(
        `Refund amount exceeds remaining refundable balance (${formatINR(this.remainingRefundable())}).`
      );
      return;
    }
    if (!reason) {
      this.refundError.set('Refund reason is required.');
      return;
    }
    if (initialStatus === 'Refunded' && !txRef) {
      this.refundError.set('Transaction/reference ID is required to mark a refund as Refunded.');
      return;
    }

    this.isCreatingRefund.set(true);
    this.adminOrderService
      .createRefund(ord._id, {
        amount,
        reason,
        method: this.refundMethodInput(),
        status: initialStatus,
        transactionRef: txRef || undefined,
        notes: this.refundNotesInput().trim() || undefined
      })
      .subscribe({
        next: (res) => {
          this.isCreatingRefund.set(false);
          if (res.success && res.order) {
            this.setOrder(res.order);
            this.fetchHistory(res.order._id);
            this.refundSuccess.set(res.message || 'Refund record created.');
            this.refundReasonInput.set('');
            this.refundTxRefInput.set('');
            this.refundNotesInput.set('');
          }
        },
        error: (err) => {
          this.isCreatingRefund.set(false);
          this.refundError.set(
            this.adminOrderService.extractErrorMessage(err, 'Unable to create refund record.')
          );
        }
      });
  }

  openRefundEdit(refund: RefundRecord, nextStatus: RefundRecordStatus): void {
    this.editingRefund.set(refund);
    this.editingRefundStatus.set(nextStatus);
    this.editingRefundTxRef.set(refund.transactionRef || '');
    this.editingRefundFailureReason.set(refund.failureReason || '');
    this.editingRefundNotes.set(refund.notes || '');
    this.refundError.set(null);
    this.refundSuccess.set(null);
  }

  closeRefundEdit(): void {
    if (this.isUpdatingRefund()) return;
    this.editingRefund.set(null);
  }

  submitRefundStatusUpdate(): void {
    const ord = this.order();
    const refund = this.editingRefund();
    if (!ord || !refund || this.isUpdatingRefund()) return;

    const status = this.editingRefundStatus();
    const txRef = this.editingRefundTxRef().trim();
    const failReason = this.editingRefundFailureReason().trim();

    if (status === 'Refunded' && !txRef) {
      this.refundError.set('Transaction/reference ID is required to confirm refund completion.');
      return;
    }
    if (status === 'Failed' && !failReason) {
      this.refundError.set('Failure reason is required when marking a refund as Failed.');
      return;
    }

    this.isUpdatingRefund.set(true);
    this.refundError.set(null);

    this.adminOrderService
      .updateRefundStatus(ord._id, refund.refundId, {
        status,
        transactionRef: txRef || undefined,
        failureReason: failReason || undefined,
        notes: this.editingRefundNotes().trim() || undefined
      })
      .subscribe({
        next: (res) => {
          this.isUpdatingRefund.set(false);
          this.editingRefund.set(null);
          if (res.success && res.order) {
            this.setOrder(res.order);
            this.fetchHistory(res.order._id);
            this.refundSuccess.set(res.message || 'Refund status updated.');
          }
        },
        error: (err) => {
          this.isUpdatingRefund.set(false);
          this.refundError.set(
            this.adminOrderService.extractErrorMessage(err, 'Unable to update refund status.')
          );
        }
      });
  }

  isTransitionBlocked(nextStatus: OrderStatus): boolean {
    const ord = this.order();
    if (!ord) return true;
    const fulfillmentStatuses: ReadonlyArray<OrderStatus> = [
      'Confirmed',
      'Processing',
      'Packed',
      'Shipped',
      'Out for Delivery',
      'Delivered'
    ];
    return (
      ord.paymentMethod === 'Online' &&
      ord.paymentStatus !== 'Paid' &&
      fulfillmentStatuses.includes(nextStatus)
    );
  }

  getPaymentStatusClass(status: PaymentStatus): string {
    switch (status) {
      case 'Paid':
        return 'pay-paid';
      case 'Failed':
        return 'pay-failed';
      case 'Refunded':
        return 'pay-refunded';
      default:
        return 'pay-pending';
    }
  }

  saveTracking(): void {
    const ord = this.order();
    if (!ord || this.isUpdatingTracking()) return;

    if (this.trackingForm.invalid) {
      this.trackingForm.markAllAsTouched();
      this.trackingError.set('Please enter a valid tracking URL (starting with http:// or https://).');
      return;
    }

    const raw = this.trackingForm.value;
    const requestedStatus = String(raw.status || '').trim();
    if (
      this.isShippingLocked() &&
      requestedStatus &&
      SHIPPING_PROGRESSION_STATUSES.includes(normalizeOrderTrackingStatus(requestedStatus))
    ) {
      this.trackingError.set('Cannot update shipping status for a cancelled or refunded order.');
      return;
    }
    if (
      this.isTrackingLocked() &&
      requestedStatus !== 'refunded' &&
      (!raw.authorizeCompletedEdit || !String(raw.reason || '').trim())
    ) {
      this.trackingError.set(
        `Editing tracking on a ${ord.orderStatus} order requires checking explicit authorization and providing a reason.`
      );
      return;
    }

    const payload = {
      ...(requestedStatus ? { status: requestedStatus as CanonicalTrackingStatus | OrderStatus } : {}),
      courierName: String(raw.courierName || '').trim(),
      trackingId: String(raw.trackingNumber || '').trim(),
      trackingNumber: String(raw.trackingNumber || '').trim(),
      trackingUrl: String(raw.trackingUrl || '').trim(),
      location: String(raw.location || '').trim() || undefined,
      message: String(raw.message || '').trim() || undefined,
      dispatchedAt: raw.dispatchedAt ? new Date(raw.dispatchedAt).toISOString() : undefined,
      shippingNotes: String(raw.shippingNotes || '').trim() || undefined,
      authorizeCompletedEdit: !!raw.authorizeCompletedEdit,
      reason: String(raw.reason || '').trim() || undefined
    };

    this.isUpdatingTracking.set(true);
    this.trackingSuccess.set(null);
    this.trackingError.set(null);

    this.adminOrderService.updateOrderTracking(ord._id, payload).subscribe({
      next: (res) => {
        this.isUpdatingTracking.set(false);
        if (res.success && res.order) {
          this.setOrder(res.order);
          this.fetchHistory(res.order._id);
          this.trackingSuccess.set(
            res.message || 'Tracking details updated successfully.'
          );
        } else {
          this.trackingError.set(res.message || 'Unable to update tracking details.');
        }
      },
      error: (err) => {
        this.isUpdatingTracking.set(false);
        this.trackingError.set(
          this.adminOrderService.extractErrorMessage(
            err,
            'Unable to update tracking details.'
          )
        );
      }
    });
  }

  isStepReached(step: OrderStatus): boolean {
    const ord = this.order();
    if (!ord || ord.orderStatus === 'Cancelled') return false;
    const currentIdx = this.timelineSteps.indexOf(ord.orderStatus);
    const stepIdx = this.timelineSteps.indexOf(step);
    return currentIdx >= 0 && stepIdx >= 0 && stepIdx <= currentIdx;
  }

  formatPrice(amount: number): string {
    return formatINR(amount);
  }

  markRefundCompleted(): void {
    const ord = this.order();
    if (!ord || !this.canCompleteRefund() || this.isUpdatingRefund()) return;

    this.isUpdatingRefund.set(true);
    this.refundError.set(null);
    this.refundSuccess.set(null);

    this.adminOrderService
      .updateOrderTracking(ord._id, {
        status: 'refunded',
        refundStatus: 'completed',
        reason: 'Refund marked completed by administrator'
      })
      .subscribe({
        next: (res) => {
          this.isUpdatingRefund.set(false);
          if (res.success && res.order) {
            this.setOrder(res.order);
            this.fetchHistory(res.order._id);
            this.refundSuccess.set(res.message || 'Refund marked as completed (refunded).');
          } else {
            this.refundError.set(res.message || 'Unable to complete refund.');
          }
        },
        error: (err) => {
          this.isUpdatingRefund.set(false);
          this.refundError.set(
            this.adminOrderService.extractErrorMessage(err, 'Unable to mark refund completed.')
          );
        }
      });
  }

  saveRtoNotes(): void {
    const ord = this.order();
    if (!ord || this.isUpdatingTracking()) return;

    const notes = this.rtoNotesInput().trim();
    const reason = this.rtoReasonInput().trim();
    if (!notes && !reason) {
      this.trackingError.set('Please enter return / RTO notes before saving.');
      return;
    }

    this.isUpdatingTracking.set(true);
    this.trackingSuccess.set(null);
    this.trackingError.set(null);

    this.adminOrderService
      .updateOrderTracking(ord._id, {
        ...(notes ? { shippingNotes: notes, message: notes } : {}),
        reason: reason || notes,
        authorizeCompletedEdit: true
      })
      .subscribe({
        next: (res) => {
          this.isUpdatingTracking.set(false);
          if (res.success && res.order) {
            this.setOrder(res.order);
            this.fetchHistory(res.order._id);
            this.trackingSuccess.set('Return / RTO notes recorded.');
          } else {
            this.trackingError.set(res.message || 'Unable to save return / RTO notes.');
          }
        },
        error: (err) => {
          this.isUpdatingTracking.set(false);
          this.trackingError.set(
            this.adminOrderService.extractErrorMessage(
              err,
              'Unable to save return / RTO notes.'
            )
          );
        }
      });
  }

  hasTrackingUrlError(): boolean {
    const ctrl = this.trackingForm.get('trackingUrl');
    return !!ctrl && ctrl.invalid && (ctrl.dirty || ctrl.touched);
  }

  submitReturnStatus(nextStatus: Exclude<ReturnStatus, 'None' | 'Requested'>): void {
    const ord = this.order();
    if (!ord || this.isUpdatingReturn()) return;

    const adminNotes = this.returnAdminNotesInput().trim();
    if (nextStatus === 'Rejected' && !adminNotes) {
      this.returnError.set('Please enter admin notes explaining why the return request is rejected.');
      return;
    }

    const shouldRestock =
      (nextStatus === 'Received' || nextStatus === 'Completed') &&
      this.returnRestockInput() &&
      !ord.returnRequest?.restocked;

    this.isUpdatingReturn.set(true);
    this.returnSuccess.set(null);
    this.returnError.set(null);

    this.adminOrderService
      .updateReturnStatus(ord._id, {
        status: nextStatus,
        ...(adminNotes ? { adminNotes } : {}),
        ...(shouldRestock ? { restock: true } : {})
      })
      .subscribe({
        next: (res) => {
          this.isUpdatingReturn.set(false);
          if (res.success && res.order) {
            this.setOrder(res.order);
            this.fetchHistory(res.order._id);
            const restockedMsg = res.restockResult?.restocked
              ? ' Inspected jewellery restocked into inventory.'
              : '';
            this.returnSuccess.set(
              (res.message || `Return status updated to ${nextStatus}.`) + restockedMsg
            );
          } else {
            this.returnError.set(res.message || 'Unable to update return status.');
          }
        },
        error: (err) => {
          this.isUpdatingReturn.set(false);
          this.returnError.set(
            this.adminOrderService.extractErrorMessage(err, 'Unable to update return status.')
          );
        }
      });
  }

  private setOrder(ord: Order): void {
    this.order.set(ord);
    const dispatchedDateStr = ord.tracking?.dispatchedAt
      ? new Date(ord.tracking.dispatchedAt).toISOString().slice(0, 16)
      : '';
    this.trackingForm.patchValue({
      status: '',
      courierName: ord.tracking?.courierName || '',
      trackingNumber: ord.tracking?.trackingId || ord.tracking?.trackingNumber || '',
      trackingUrl: ord.tracking?.trackingUrl || '',
      location: '',
      message: '',
      dispatchedAt: dispatchedDateStr,
      shippingNotes: ord.tracking?.shippingNotes || '',
      authorizeCompletedEdit: false,
      reason: ''
    });

    this.codAmountInput.set(ord.totalAmount || 0);
    this.codCollectedAtInput.set(new Date().toISOString().slice(0, 16));
    this.refundAmountInput.set(this.remainingRefundable());
    this.returnAdminNotesInput.set(ord.returnRequest?.adminNotes || '');
    this.returnRestockInput.set(false);
    this.rtoNotesInput.set(ord.tracking?.shippingNotes || '');
    this.rtoReasonInput.set('');
  }

  private refreshOrderSilently(id: string): void {
    this.adminOrderService.getOrderById(id).subscribe({
      next: (res) => {
        if (res.success && res.order) {
          this.setOrder(res.order);
          this.fetchHistory(res.order._id);
        }
      }
    });
  }
}
