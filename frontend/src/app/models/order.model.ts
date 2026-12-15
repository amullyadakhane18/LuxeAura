export type OrderStatus =
  | 'Pending'
  | 'Confirmed'
  | 'Processing'
  | 'Packed'
  | 'Shipped'
  | 'Out for Delivery'
  | 'Delivered'
  | 'Cancelled';

export type CanonicalTrackingStatus =
  | 'pending'
  | 'confirmed'
  | 'packed'
  | 'shipped'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled'
  | 'refund_initiated'
  | 'refunded';

export type HybridRefundStatus = 'none' | 'requested' | 'initiated' | 'completed' | 'failed';

export interface OrderRefundSummary {
  status: HybridRefundStatus;
  refundId?: string;
  amount?: number;
  reason?: string;
  initiatedAt?: string | null;
  completedAt?: string | null;
}

export type PaymentMethod = 'COD' | 'Online';

export type PaymentStatus = 'Pending' | 'Paid' | 'Failed' | 'Refunded';

export type RefundAggregateStatus =
  | 'Not Required'
  | 'Pending'
  | 'Processing'
  | 'Refunded'
  | 'Failed';

export type RefundRecordStatus = 'Pending' | 'Processing' | 'Refunded' | 'Failed';

export type ReturnStatus =
  | 'None'
  | 'Requested'
  | 'Approved'
  | 'Rejected'
  | 'Received'
  | 'Completed';

export interface ReturnItem {
  productId: string;
  productName?: string;
  selectedSize?: string;
  quantity: number;
}

export interface ReturnHistoryEntry {
  previousStatus?: string;
  newStatus: ReturnStatus | string;
  actorType: 'Admin' | 'Customer' | 'System';
  actorName?: string;
  reason?: string;
  notes?: string;
  timestamp: string;
}

export interface ReturnRestockedItem {
  productId: string;
  quantity: number;
  newStockQuantity?: number | null;
}

export interface ReturnRequestInfo {
  status: ReturnStatus;
  reason?: string;
  notes?: string;
  items?: ReturnItem[];
  requestedAt?: string | null;
  requestedByName?: string;
  reviewedAt?: string | null;
  reviewedByName?: string;
  receivedAt?: string | null;
  completedAt?: string | null;
  adminNotes?: string;
  restocked?: boolean;
  restockedAt?: string | null;
  restockedItems?: ReturnRestockedItem[];
  history?: ReturnHistoryEntry[];
}

export type RefundMethod =
  | 'Original Payment Mode'
  | 'Razorpay Manual'
  | 'Bank Transfer'
  | 'UPI'
  | 'Store Credit'
  | 'Other';

export interface OrderItem {
  product: string;
  productId: string;
  productName: string;
  productImage: string;
  selectedSize?: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface ShippingAddress {
  recipientName: string;
  mobile: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  country: string;
}

export interface TrackingHistoryEntry {
  courierName: string;
  trackingNumber: string;
  trackingUrl: string;
  dispatchedAt?: string | null;
  shippingNotes?: string;
  reason?: string;
  updatedByName?: string;
  updatedAt: string;
}

export interface OrderTracking {
  trackingId?: string;
  courierName: string;
  trackingNumber: string;
  trackingUrl: string;
  estimatedDelivery?: string | null;
  dispatchedAt?: string | null;
  shippingNotes?: string;
  updatedAt?: string | null;
  updatedByName?: string;
  history?: TrackingHistoryEntry[];
}

export interface PaymentAttempt {
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  txnid?: string;
  amount: number;
  amountPaise?: number;
  currency?: string;
  status: 'Initiated' | 'Success' | 'Failed';
  mode?: string;
  bankRefNum?: string;
  gatewayStatus?: string;
  gatewayResponse?: string;
  failureReason?: string;
  initiatedAt: string;
  completedAt?: string | null;
}

export interface OrderPaymentDetails {
  gateway?: 'Razorpay' | null;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  txnid?: string;
  amountPaise?: number;
  currency?: string;
  mode?: string;
  bankRefNum?: string;
  lastInitiatedAt?: string | null;
  paidAt?: string | null;
  lastVerifiedAt?: string | null;
  failureReason?: string;
  lastDiagnostic?: string;
  attempts?: PaymentAttempt[];
}

export interface CodCollectionInfo {
  collected: boolean;
  collectedAmount: number;
  collectedAt?: string | null;
  collectedBy?: string | null;
  collectedByName?: string;
  notes?: string;
}

export interface CancellationInfo {
  reason?: string;
  cancelledAt?: string | null;
  cancelledBy?: string;
  initiatorType?: 'Customer' | 'Admin' | 'System' | null;
  initiatorName?: string;
}

export interface LatePaymentReview {
  flagged: boolean;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  txnid?: string;
  amount?: number;
  mode?: string;
  bankRefNum?: string;
  receivedAt?: string | null;
  note?: string;
  resolved?: boolean;
}

export interface RefundRecord {
  refundId: string;
  amount: number;
  reason: string;
  method: RefundMethod;
  status: RefundRecordStatus;
  transactionRef?: string;
  failureReason?: string;
  notes?: string;
  createdByName?: string;
  createdAt: string;
  processedAt?: string | null;
  updatedByName?: string;
}

export interface StatusHistoryEntry {
  status?: CanonicalTrackingStatus | string;
  message?: string;
  location?: string;
  updatedBy?: string;
  previousStatus: string;
  newStatus: OrderStatus | string;
  actorType: 'Admin' | 'Customer' | 'System';
  actorName?: string;
  reason?: string;
  timestamp: string;
}

export interface OrderAuditLogEntry {
  eventType: string;
  actorType: 'Admin' | 'Customer' | 'System';
  actorName?: string;
  summary: string;
  reason?: string;
  metadata?: Record<string, unknown>;
  timestamp: string;
}

export interface OrderTimelineEvent {
  id?: string;
  source: 'audit' | 'status' | 'legacy';
  eventType: string;
  actorType: 'Admin' | 'Customer' | 'System';
  actorName: string;
  summary: string;
  reason?: string;
  metadata?: Record<string, unknown>;
  timestamp: string;
}

export interface OrderUserSummary {
  _id: string;
  name: string;
  email: string;
  mobile?: string;
}

export interface Order {
  _id: string;
  user: string | OrderUserSummary;
  orderNumber: string;
  items: OrderItem[];
  shippingAddress: ShippingAddress;
  subtotal: number;
  discount?: number;
  shippingCharge: number;
  totalAmount: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  status?: CanonicalTrackingStatus;
  deliveredAt?: string | null;
  tracking: OrderTracking;
  payment?: OrderPaymentDetails;
  codCollection?: CodCollectionInfo;
  cancellation?: CancellationInfo;
  latePaymentReview?: LatePaymentReview;
  refundStatus?: RefundAggregateStatus;
  refund?: OrderRefundSummary;
  refunds?: RefundRecord[];
  returnRequest?: ReturnRequestInfo;
  statusHistory?: StatusHistoryEntry[];
  auditLogs?: OrderAuditLogEntry[];
  inventoryDeducted?: boolean;
  inventoryRestored?: boolean;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateOrderItemPayload {
  productId: string;
  quantity: number;
  selectedSize?: string;
}

export interface CreateOrderRequest {
  items: CreateOrderItemPayload[];
  shippingAddress: ShippingAddress;
  paymentMethod: PaymentMethod;
  notes?: string;
}

export interface CreateOrderResponse {
  success: boolean;
  message: string;
  order: Order;
}

export interface MyOrdersResponse {
  success: boolean;
  count: number;
  total?: number;
  page?: number;
  limit?: number;
  totalPages?: number;
  orders: Order[];
}

export interface OrderDetailResponse {
  success: boolean;
  order: Order;
  status?: CanonicalTrackingStatus;
  paymentStatus?: PaymentStatus;
  tracking?: OrderTracking;
  cancellation?: CancellationInfo;
  refund?: OrderRefundSummary;
  statusHistory?: StatusHistoryEntry[];
}

export interface OrderTrackingResponse {
  success: boolean;
  orderId: string;
  orderNumber: string;
  status: CanonicalTrackingStatus;
  orderStatus: OrderStatus;
  paymentStatus?: PaymentStatus;
  tracking: OrderTracking;
  cancellation?: CancellationInfo;
  refund?: OrderRefundSummary;
  statusHistory: StatusHistoryEntry[];
}

export interface OrderHistoryResponse {
  success: boolean;
  orderId: string;
  orderNumber: string;
  timeline: OrderTimelineEvent[];
}

export interface CancelOrderResponse {
  success: boolean;
  message: string;
  status?: CanonicalTrackingStatus;
  paymentStatus?: PaymentStatus;
  tracking?: OrderTracking;
  cancellation?: CancellationInfo;
  refund?: OrderRefundSummary;
  statusHistory?: StatusHistoryEntry[];
  order: Order;
}

export interface CreateReturnRequest {
  reason: string;
  notes?: string;
  items?: ReturnItem[];
}

export interface UpdateReturnStatusRequest {
  status: Exclude<ReturnStatus, 'None' | 'Requested'>;
  adminNotes?: string;
  restock?: boolean;
}

export interface UpdateReturnStatusResponse {
  success: boolean;
  message: string;
  previousReturnStatus: ReturnStatus;
  currentReturnStatus: ReturnStatus;
  restockResult?: {
    restocked: boolean;
    items: ReturnRestockedItem[];
  };
  order: Order;
}

export type PaymentStatusFilter = PaymentStatus | 'Pending,Failed';
export type AdminCheckoutStateFilter = 'confirmed' | 'unpaid_online' | 'all';
export const DEFAULT_ADMIN_CHECKOUT_STATE: AdminCheckoutStateFilter = 'confirmed';

export interface AdminOrdersSummary {
  confirmedCount: number;
  unpaidOnlineCount: number;
  totalAll: number;
}

export interface AdminOrderQueryParams {
  page?: number;
  limit?: number;
  checkoutState?: AdminCheckoutStateFilter;
  status?: OrderStatus | 'All' | '';
  paymentStatus?: PaymentStatusFilter | 'All' | '';
  paymentMethod?: PaymentMethod | 'All' | '';
  refundStatus?: RefundAggregateStatus | 'All' | '';
  latePaymentOnly?: boolean;
  startDate?: string;
  endDate?: string;
  search?: string;
}

export interface AdminOrdersResponse {
  success: boolean;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary?: AdminOrdersSummary;
  orders: Order[];
}

export interface UpdateOrderStatusResponse {
  success: boolean;
  message: string;
  previousStatus: OrderStatus;
  currentStatus: OrderStatus;
  order: Order;
}

export interface UpdateOrderTrackingRequest {
  status?: CanonicalTrackingStatus | OrderStatus;
  refundStatus?: 'completed';
  transactionRef?: string;
  courierName?: string;
  trackingId?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  location?: string;
  message?: string;
  estimatedDelivery?: string;
  dispatchedAt?: string;
  shippingNotes?: string;
  reason?: string;
  authorizeCompletedEdit?: boolean;
}

export interface UpdateOrderTrackingResponse {
  success: boolean;
  message: string;
  status?: CanonicalTrackingStatus;
  paymentStatus?: PaymentStatus;
  tracking?: OrderTracking;
  cancellation?: CancellationInfo;
  refund?: OrderRefundSummary;
  statusHistory?: StatusHistoryEntry[];
  order: Order;
}

export interface RecordCodCollectionRequest {
  collectedAmount: number;
  collectedAt?: string;
  notes?: string;
}

export interface CreateRefundRequest {
  amount: number;
  reason: string;
  method: RefundMethod;
  status?: 'Pending' | 'Processing' | 'Refunded';
  transactionRef?: string;
  notes?: string;
}

export interface UpdateRefundStatusRequest {
  status: RefundRecordStatus;
  transactionRef?: string;
  failureReason?: string;
  notes?: string;
}

export interface RecoverOrderRequest {
  reason: string;
  targetStatus: 'Pending' | 'Confirmed';
}

export const ORDER_TIMELINE_STEPS: OrderStatus[] = [
  'Pending',
  'Confirmed',
  'Packed',
  'Shipped',
  'Out for Delivery',
  'Delivered'
];

export const TRACKING_TIMELINE_STAGES: ReadonlyArray<{
  key: Exclude<CanonicalTrackingStatus, 'pending' | 'cancelled'>;
  label: string;
}> = [
  { key: 'confirmed', label: 'Order Confirmed' },
  { key: 'packed', label: 'Packed' },
  { key: 'shipped', label: 'Shipped' },
  { key: 'out_for_delivery', label: 'Out for Delivery' },
  { key: 'delivered', label: 'Delivered' }
];

export function normalizeOrderTrackingStatus(raw?: string | null): CanonicalTrackingStatus {
  const key = String(raw || 'pending').trim().toLowerCase().replace(/\s+/g, ' ');
  switch (key) {
    case 'confirmed':
      return 'confirmed';
    case 'packed':
    case 'processing':
      return 'packed';
    case 'shipped':
      return 'shipped';
    case 'out for delivery':
    case 'out_for_delivery':
    case 'out-for-delivery':
      return 'out_for_delivery';
    case 'delivered':
      return 'delivered';
    case 'cancelled':
    case 'canceled':
      return 'cancelled';
    case 'refund_initiated':
    case 'refund initiated':
    case 'refund-initiated':
      return 'refund_initiated';
    case 'refunded':
      return 'refunded';
    default:
      return 'pending';
  }
}

export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  Pending: ['Confirmed', 'Cancelled'],
  Confirmed: ['Processing', 'Packed', 'Cancelled'],
  Processing: ['Packed', 'Shipped'],
  Packed: ['Shipped', 'Cancelled'],
  Shipped: ['Out for Delivery', 'Delivered'],
  'Out for Delivery': ['Delivered'],
  Delivered: [],
  Cancelled: []
};

export const RETURN_STATUS_TRANSITIONS: Record<ReturnStatus, Array<Exclude<ReturnStatus, 'None' | 'Requested'>>> = {
  None: [],
  Requested: ['Approved', 'Rejected'],
  Approved: ['Received'],
  Received: ['Completed'],
  Rejected: [],
  Completed: []
};

export const CANCELLABLE_ORDER_STATUSES: ReadonlyArray<OrderStatus> = [
  'Pending',
  'Confirmed',
  'Processing',
  'Packed',
  'Shipped',
  'Out for Delivery'
];

export const ADMIN_CANCELLABLE_ORDER_STATUSES: ReadonlyArray<OrderStatus> = [
  'Pending',
  'Confirmed',
  'Processing',
  'Packed',
  'Shipped',
  'Out for Delivery'
];

export const LOCKED_NON_SHIPPING_STATUSES: ReadonlyArray<CanonicalTrackingStatus> = [
  'cancelled',
  'refund_initiated',
  'refunded'
];

export const SHIPPING_PROGRESSION_STATUSES: ReadonlyArray<CanonicalTrackingStatus> = [
  'confirmed',
  'packed',
  'shipped',
  'out_for_delivery',
  'delivered'
];

export function isOrderShippingLocked(
  order?: Partial<
    Pick<Order, 'status' | 'orderStatus' | 'paymentStatus' | 'refundStatus' | 'refund' | 'refunds'>
  > | null
): boolean {
  if (!order) return false;
  const canonical = normalizeOrderTrackingStatus(order.status || order.orderStatus);
  const orderStatusCanonical = order.orderStatus
    ? normalizeOrderTrackingStatus(order.orderStatus)
    : canonical;
  if (
    LOCKED_NON_SHIPPING_STATUSES.includes(canonical) ||
    LOCKED_NON_SHIPPING_STATUSES.includes(orderStatusCanonical)
  ) {
    return true;
  }
  const refundStatus = String(order.refund?.status || '').trim().toLowerCase();
  if (refundStatus === 'initiated' || refundStatus === 'completed') {
    return true;
  }
  if (
    order.orderStatus === 'Cancelled' &&
    (order.paymentStatus === 'Refunded' ||
      order.refundStatus === 'Refunded' ||
      (Array.isArray(order.refunds) &&
        order.refunds.some(
          (r) => r.status === 'Pending' || r.status === 'Processing' || r.status === 'Refunded'
        )))
  ) {
    return true;
  }
  return false;
}

export interface OrderRefundDisplayInfo {
  state: 'none' | 'initiated' | 'completed' | 'failed';
  label: string;
  refundId: string;
  amount: number;
}

export function getOrderRefundDisplayInfo(
  order?: Partial<
    Pick<Order, 'status' | 'orderStatus' | 'paymentStatus' | 'refundStatus' | 'refund' | 'refunds' | 'totalAmount'>
  > | null
): OrderRefundDisplayInfo {
  if (!order) {
    return { state: 'none', label: '', refundId: '', amount: 0 };
  }
  const canonical = normalizeOrderTrackingStatus(order.status || order.orderStatus);
  const refundsList = Array.isArray(order.refunds) ? order.refunds : [];
  const latestRefund = refundsList.length > 0 ? refundsList[refundsList.length - 1] : null;
  const refundId = String(order.refund?.refundId || latestRefund?.refundId || '').trim();
  const amount = Number(order.refund?.amount || latestRefund?.amount || order.totalAmount || 0);
  const rawRefundStatus = String(order.refund?.status || '').trim().toLowerCase();

  if (
    canonical === 'refunded' ||
    rawRefundStatus === 'completed' ||
    order.paymentStatus === 'Refunded' ||
    order.refundStatus === 'Refunded'
  ) {
    return { state: 'completed', label: 'Refund Credited', refundId, amount };
  }
  if (
    canonical === 'refund_initiated' ||
    rawRefundStatus === 'initiated' ||
    rawRefundStatus === 'requested' ||
    order.refundStatus === 'Pending' ||
    order.refundStatus === 'Processing' ||
    refundsList.some((r) => r.status === 'Pending' || r.status === 'Processing')
  ) {
    return { state: 'initiated', label: 'Refund Initiated', refundId, amount };
  }
  if (rawRefundStatus === 'failed' || order.refundStatus === 'Failed') {
    return { state: 'failed', label: 'Refund Failed', refundId, amount };
  }
  return { state: 'none', label: '', refundId: '', amount: 0 };
}

export function getOrderDisplayStatus(
  order?: Partial<
    Pick<Order, 'status' | 'orderStatus' | 'paymentStatus' | 'refundStatus' | 'refund' | 'refunds' | 'totalAmount'>
  > | null
): string {
  if (!order) return 'Pending';
  const canonical = normalizeOrderTrackingStatus(order.status || order.orderStatus);
  if (order.orderStatus !== 'Delivered') {
    const refundInfo = getOrderRefundDisplayInfo(order);
    if (canonical === 'refunded' || refundInfo.state === 'completed') {
      return 'Refund Credited';
    }
    if (canonical === 'refund_initiated' || refundInfo.state === 'initiated') {
      return 'Refund Initiated';
    }
  }
  if (canonical === 'cancelled' || order.orderStatus === 'Cancelled') {
    return 'Cancelled';
  }
  return order.orderStatus || 'Pending';
}

export function getAllowedQuickTrackStatuses(
  order?: Partial<
    Pick<Order, 'status' | 'orderStatus' | 'paymentStatus' | 'refundStatus' | 'refund' | 'refunds'>
  > | null
): ReadonlyArray<{ value: CanonicalTrackingStatus; label: string }> {
  if (!order || isOrderShippingLocked(order)) return [];
  const current = normalizeOrderTrackingStatus(order.status || order.orderStatus);
  const nextStepMap: Partial<Record<CanonicalTrackingStatus, { value: CanonicalTrackingStatus; label: string }>> = {
    pending: { value: 'confirmed', label: 'Order Confirmed' },
    confirmed: { value: 'packed', label: 'Packed' },
    packed: { value: 'shipped', label: 'Shipped' },
    shipped: { value: 'out_for_delivery', label: 'Out for Delivery' },
    out_for_delivery: { value: 'delivered', label: 'Delivered' }
  };
  const options: Array<{ value: CanonicalTrackingStatus; label: string }> = [];
  const next = nextStepMap[current];
  if (next) options.push(next);
  if (current !== 'delivered') {
    options.push({ value: 'cancelled', label: 'Cancelled' });
  }
  return options;
}

export function isOrderCancellable(
  status: OrderStatus,
  canonicalStatus?: CanonicalTrackingStatus | string | null,
  order?: Partial<
    Pick<Order, 'status' | 'orderStatus' | 'paymentStatus' | 'refundStatus' | 'refund' | 'refunds'>
  > | null
): boolean {
  if (order && isOrderShippingLocked(order)) {
    return false;
  }
  if (status === 'Cancelled' || status === 'Delivered') {
    return false;
  }
  if (canonicalStatus) {
    const normalized = normalizeOrderTrackingStatus(canonicalStatus);
    return ['pending', 'confirmed', 'packed', 'shipped', 'out_for_delivery'].includes(normalized);
  }
  return CANCELLABLE_ORDER_STATUSES.includes(status);
}

export function isCustomerVisibleOrder(
  order: Pick<Order, 'paymentMethod' | 'paymentStatus'>
): boolean {
  if (order.paymentMethod === 'COD') {
    return true;
  }
  return (
    order.paymentMethod === 'Online' &&
    (order.paymentStatus === 'Paid' || order.paymentStatus === 'Refunded')
  );
}

export function isUnpaidOnlineCheckoutOrder(
  order: Pick<Order, 'paymentMethod' | 'paymentStatus'>
): boolean {
  return (
    order.paymentMethod === 'Online' &&
    (order.paymentStatus === 'Pending' || order.paymentStatus === 'Failed')
  );
}

export function getUnpaidOnlineCheckoutLabel(
  order: Pick<Order, 'paymentMethod' | 'paymentStatus' | 'orderStatus'>
): string | null {
  if (!isUnpaidOnlineCheckoutOrder(order)) {
    return null;
  }
  if (order.paymentStatus === 'Failed') {
    return order.orderStatus === 'Cancelled' ? 'Abandoned · Cancelled' : 'Abandoned · Payment Failed';
  }
  return order.orderStatus === 'Cancelled' ? 'Cancelled · Unpaid' : 'Pending Payment';
}

export function filterAdminOrdersByCheckoutState<
  T extends Pick<Order, 'paymentMethod' | 'paymentStatus'>
>(
  orders: ReadonlyArray<T>,
  checkoutState: AdminCheckoutStateFilter = DEFAULT_ADMIN_CHECKOUT_STATE
): T[] {
  if (checkoutState === 'confirmed') {
    return orders.filter((order) => isCustomerVisibleOrder(order));
  }
  if (checkoutState === 'unpaid_online') {
    return orders.filter((order) => isUnpaidOnlineCheckoutOrder(order));
  }
  return [...orders];
}

export function formatINR(amount: number): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  return '₹' + safeAmount.toLocaleString('en-IN');
}

const CUSTOMER_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  processing: 'Packed',
  packed: 'Packed',
  shipped: 'Shipped',
  out_for_delivery: 'Out for Delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  refund_initiated: 'Refund Initiated',
  refunded: 'Refund Credited'
};

const CUSTOMER_DEFAULT_MESSAGES: Record<string, string> = {
  pending: 'Order placed and awaiting confirmation',
  confirmed: 'Order confirmed',
  packed: 'Packed and ready for dispatch',
  shipped: 'Order shipped via insured courier partner',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  cancelled: 'Order cancelled',
  refund_initiated: 'Refund initiated to your original payment method',
  refunded: 'Refund credited to your original payment method'
};

/**
 * Map any raw order/tracking/return status (including snake_case enums) to a clean UI label.
 */
export function getTrackingDisplayLabel(rawStatus?: string | null): string {
  const raw = String(rawStatus || '').trim();
  if (!raw) return 'Pending';
  const normalizedSnake = raw.toLowerCase().replace(/[\s-]+/g, '_');
  if (normalizedSnake in CUSTOMER_STATUS_LABELS) {
    return CUSTOMER_STATUS_LABELS[normalizedSnake];
  }
  if (raw.includes('_')) {
    return raw.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return raw;
}

/**
 * True only when a real courier partner has been assigned (prevents showing internal JST-TRK IDs alone).
 */
export function hasRealCourierAssigned(
  tracking?: {
    courierName?: string | null;
    trackingId?: string | null;
    trackingNumber?: string | null;
    trackingUrl?: string | null;
  } | null
): boolean {
  return Boolean(tracking && String(tracking.courierName || '').trim());
}

/**
 * Strip technical/internal backend notes, mock/gateway IDs, and snake_case enums from customer UI text.
 */
export function sanitizeCustomerMessage(
  rawText?: string | null,
  statusHint?: string | null,
  amount = 0
): string {
  const canonical = normalizeOrderTrackingStatus(statusHint || 'pending');
  const defaultMsg = CUSTOMER_DEFAULT_MESSAGES[canonical] || 'Order updated';
  const trimmed = String(rawText || '').trim();

  if (!trimmed) {
    return defaultMsg;
  }

  if (
    /\bPAYMENT_MOCK_MODE\b|\bauto-?simulation\b|Auto (?:Tracking|Refund) Simulator|Historical order record|Inventory Reservation|System Rollback|Refund Safety Guard|Razorpay Refund Guard|Courier webhook updated status/i.test(
      trimmed
    )
  ) {
    return defaultMsg;
  }

  if (
    /^(?:Order status changed from|Order moved to|Shipping status updated to|Order placed with status|Current order status:|Courier update:)\s*/i.test(
      trimmed
    )
  ) {
    return defaultMsg;
  }

  if (/^Razorpay payment verified/i.test(trimmed)) {
    return 'Payment verified and order confirmed';
  }

  if (/Late Razorpay payment\s*\([^)]+\)\s*verified after order cancellation/i.test(trimmed)) {
    return 'Payment received after cancellation — refund review initiated';
  }

  if (/Automatic refund on cancellation:/i.test(trimmed)) {
    const afterColon = trimmed.split(':').slice(1).join(':').trim();
    const formattedAmt = Number(amount) > 0 ? formatINR(Number(amount)) : '';
    if (afterColon && !/(?:rfnd|pay|order)_/i.test(afterColon)) {
      return formattedAmt ? `Refund initiated for ${formattedAmt} (${afterColon})` : `Refund initiated (${afterColon})`;
    }
    return formattedAmt ? `Refund initiated for ${formattedAmt}` : CUSTOMER_DEFAULT_MESSAGES['refund_initiated'];
  }

  if (/\brfnd_(?:mock|manual|rzp)?[a-z0-9_]*\b/i.test(trimmed) || (canonical === 'refund_initiated' && /\brefund\b/i.test(trimmed))) {
    if (canonical === 'refunded' || /\b(?:completed|credited)\b/i.test(trimmed)) {
      return CUSTOMER_DEFAULT_MESSAGES['refunded'];
    }
    const amtMatch = trimmed.match(/₹\s*([\d,]+(?:\.\d+)?)/);
    const numeric = amtMatch ? Number(amtMatch[1].replace(/,/g, '')) : Number(amount || 0);
    if (Number.isFinite(numeric) && numeric > 0) {
      return `Refund initiated for ${formatINR(numeric)}`;
    }
    return CUSTOMER_DEFAULT_MESSAGES['refund_initiated'];
  }

  const cleaned = trimmed
    .replace(/\s*\(\s*(?:pay|order|rfnd|rzp)_[a-z0-9_]+\s*\)/gi, '')
    .replace(/\b(?:pay|order|rfnd)_(?:mock|manual|rzp)?[a-z0-9_]+\b/gi, '')
    .replace(/\bout_for_delivery\b/gi, 'out for delivery')
    .replace(/\brefund_initiated\b/gi, 'refund initiated')
    .replace(/\breturn_restock\b/gi, 'returned item restocked')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return cleaned || defaultMsg;
}
