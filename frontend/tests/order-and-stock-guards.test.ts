import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampCartQuantity,
  getProductStock,
  isOutOfStock,
  isProductAvailableForCart,
  reconcileItemsWithCatalog,
  syncBagItemsWithCatalog,
  type CartBagItem
} from '../src/app/services/cart-storage.utils.ts';
import {
  DEFAULT_ADMIN_CHECKOUT_STATE,
  filterAdminOrdersByCheckoutState,
  getAllowedQuickTrackStatuses,
  getOrderDisplayStatus,
  getOrderRefundDisplayInfo,
  getTrackingDisplayLabel,
  hasRealCourierAssigned,
  isCustomerVisibleOrder,
  isOrderCancellable,
  isOrderShippingLocked,
  isUnpaidOnlineCheckoutOrder,
  sanitizeCustomerMessage
} from '../src/app/models/order.model.ts';
import type { Product } from '../src/app/models/jewellery.model.ts';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __testsDir = path.dirname(fileURLToPath(import.meta.url));

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod-1',
    title: 'Solitaire Ring',
    category: 'Rings',
    priceINR: 45000,
    formattedPrice: '₹45,000',
    material: '18K Gold',
    gemstone: 'Diamond',
    karat: '18K',
    image: 'https://example.com/ring.jpg',
    description: 'Solitaire diamond ring',
    availability: 'In Stock',
    stockQuantity: 5,
    isActive: true,
    ...overrides
  };
}

describe('Customer Order Visibility & Stock Guard Helpers', () => {
  it('1. isCustomerVisibleOrder hides unpaid/failed Online orders and shows COD & Paid/Refunded Online orders', () => {
    assert.equal(isCustomerVisibleOrder({ paymentMethod: 'COD', paymentStatus: 'Pending' }), true);
    assert.equal(isCustomerVisibleOrder({ paymentMethod: 'COD', paymentStatus: 'Paid' }), true);
    assert.equal(isCustomerVisibleOrder({ paymentMethod: 'Online', paymentStatus: 'Paid' }), true);
    assert.equal(isCustomerVisibleOrder({ paymentMethod: 'Online', paymentStatus: 'Refunded' }), true);
    assert.equal(isCustomerVisibleOrder({ paymentMethod: 'Online', paymentStatus: 'Pending' }), false);
    assert.equal(isCustomerVisibleOrder({ paymentMethod: 'Online', paymentStatus: 'Failed' }), false);
  });

  it('2. isProductAvailableForCart blocks stockQuantity <= 0, inactive, or inventory-setup-pending items', () => {
    assert.equal(isProductAvailableForCart(makeProduct({ stockQuantity: 3, isActive: true })), true);
    assert.equal(isProductAvailableForCart(makeProduct({ stockQuantity: 0 })), false);
    assert.equal(isProductAvailableForCart(makeProduct({ isActive: false, stockQuantity: 10 })), false);
    assert.equal(isProductAvailableForCart(makeProduct({ inventorySetupRequired: true })), false);
    assert.equal(isProductAvailableForCart(makeProduct({ availability: 'Available in Salon' })), false);
  });

  it('3. clampCartQuantity & reconcileItemsWithCatalog cap quantities at available stockQuantity and remove out-of-stock items', () => {
    assert.equal(clampCartQuantity(8, 3), 3);
    assert.equal(clampCartQuantity(0, 3), 1);

    const bag: CartBagItem[] = [
      { product: makeProduct({ id: 'ring-1', stockQuantity: 5 }), quantity: 4 },
      { product: makeProduct({ id: 'ear-oos', title: 'OOS Earrings', stockQuantity: 2 }), quantity: 1 }
    ];

    const catalog: Product[] = [
      makeProduct({ id: 'ring-1', stockQuantity: 2 }),
      makeProduct({ id: 'ear-oos', title: 'OOS Earrings', stockQuantity: 0 })
    ];

    const result = reconcileItemsWithCatalog(bag, catalog, catalog.length);
    assert.equal(result.changed, true);
    assert.equal(result.validBag.length, 1);
    assert.equal(result.validBag[0].product.id, 'ring-1');
    assert.equal(result.validBag[0].quantity, 2);
    assert.deepEqual(result.removedTitles, ['OOS Earrings']);
  });

  it('4. Default Admin orders scope excludes unpaid/pending/failed Online orders while keeping Confirmed & COD orders', () => {
    assert.equal(DEFAULT_ADMIN_CHECKOUT_STATE, 'confirmed');

    const sampleOrders = [
      { _id: 'cod-pending', paymentMethod: 'COD' as const, paymentStatus: 'Pending' as const, orderStatus: 'Pending' as const },
      { _id: 'online-paid', paymentMethod: 'Online' as const, paymentStatus: 'Paid' as const, orderStatus: 'Confirmed' as const },
      { _id: 'online-refunded', paymentMethod: 'Online' as const, paymentStatus: 'Refunded' as const, orderStatus: 'Cancelled' as const },
      { _id: 'online-pending', paymentMethod: 'Online' as const, paymentStatus: 'Pending' as const, orderStatus: 'Pending' as const },
      { _id: 'online-failed', paymentMethod: 'Online' as const, paymentStatus: 'Failed' as const, orderStatus: 'Pending' as const }
    ];

    const defaultAdminList = filterAdminOrdersByCheckoutState(sampleOrders);
    assert.deepEqual(
      defaultAdminList.map((o) => o._id),
      ['cod-pending', 'online-paid', 'online-refunded']
    );
    assert.equal(defaultAdminList.some((o) => isUnpaidOnlineCheckoutOrder(o)), false);

    const unpaidList = filterAdminOrdersByCheckoutState(sampleOrders, 'unpaid_online');
    assert.deepEqual(
      unpaidList.map((o) => o._id),
      ['online-pending', 'online-failed']
    );

    const allList = filterAdminOrdersByCheckoutState(sampleOrders, 'all');
    assert.equal(allList.length, 5);
  });

  it('5. Razorpay checkout visibility & retry guards permit retry only on unpaid Online orders and expose Confirmed+Paid orders', () => {
    const unpaidRazorpayOrder = {
      paymentMethod: 'Online' as const,
      paymentStatus: 'Pending' as const,
      orderStatus: 'Pending' as const,
      payment: { gateway: 'Razorpay' as const, razorpayOrderId: 'order_rzp_1' }
    };
    const failedRazorpayOrder = {
      paymentMethod: 'Online' as const,
      paymentStatus: 'Failed' as const,
      orderStatus: 'Pending' as const,
      payment: { gateway: 'Razorpay' as const, razorpayOrderId: 'order_rzp_2' }
    };
    const confirmedRazorpayOrder = {
      paymentMethod: 'Online' as const,
      paymentStatus: 'Paid' as const,
      orderStatus: 'Confirmed' as const,
      payment: { gateway: 'Razorpay' as const, razorpayOrderId: 'order_rzp_3', razorpayPaymentId: 'pay_rzp_3' }
    };

    assert.equal(isCustomerVisibleOrder(unpaidRazorpayOrder), false);
    assert.equal(isCustomerVisibleOrder(failedRazorpayOrder), false);
    assert.equal(isCustomerVisibleOrder(confirmedRazorpayOrder), true);

    assert.equal(isUnpaidOnlineCheckoutOrder(unpaidRazorpayOrder), true);
    assert.equal(isUnpaidOnlineCheckoutOrder(failedRazorpayOrder), true);
    assert.equal(isUnpaidOnlineCheckoutOrder(confirmedRazorpayOrder), false);

    const adminConfirmed = filterAdminOrdersByCheckoutState([
      unpaidRazorpayOrder,
      failedRazorpayOrder,
      confirmedRazorpayOrder
    ]);
    assert.deepEqual(adminConfirmed, [confirmedRazorpayOrder]);
  });

  it('6. Customer & Admin OMS UI guards: cancellation eligibility, refund display badges, and strict quick-track lock', () => {
    // Delivered and cancelled/refunding/refunded orders hide Cancel button
    assert.equal(isOrderCancellable('Pending', 'pending'), true);
    assert.equal(isOrderCancellable('Shipped', 'shipped'), true);
    assert.equal(isOrderCancellable('Out for Delivery', 'out_for_delivery'), true);
    assert.equal(isOrderCancellable('Delivered', 'delivered'), false);
    assert.equal(
      isOrderCancellable('Cancelled', 'refund_initiated', {
        orderStatus: 'Cancelled',
        status: 'refund_initiated',
        refund: { status: 'initiated', refundId: 'rfnd_1', amount: 50000 }
      }),
      false
    );
    assert.equal(
      isOrderCancellable('Cancelled', 'refunded', {
        orderStatus: 'Cancelled',
        status: 'refunded',
        paymentStatus: 'Refunded',
        refund: { status: 'completed', refundId: 'rfnd_1', amount: 50000 }
      }),
      false
    );

    // My Orders / Order Detail display helpers for Cancelled, Refund Initiated, Refund Credited
    const unpaidCancelled = {
      orderStatus: 'Cancelled' as const,
      status: 'cancelled' as const,
      paymentStatus: 'Pending' as const,
      totalAmount: 25000
    };
    assert.equal(getOrderDisplayStatus(unpaidCancelled), 'Cancelled');
    assert.equal(getOrderRefundDisplayInfo(unpaidCancelled).state, 'none');

    const refundInitiatedOrder = {
      orderStatus: 'Cancelled' as const,
      status: 'refund_initiated' as const,
      paymentStatus: 'Paid' as const,
      refundStatus: 'Pending' as const,
      totalAmount: 75000,
      refund: { status: 'initiated' as const, refundId: 'rfnd_mock_101', amount: 75000 }
    };
    assert.equal(getOrderDisplayStatus(refundInitiatedOrder), 'Refund Initiated');
    assert.deepEqual(getOrderRefundDisplayInfo(refundInitiatedOrder), {
      state: 'initiated',
      label: 'Refund Initiated',
      refundId: 'rfnd_mock_101',
      amount: 75000
    });
    assert.equal(isOrderShippingLocked(refundInitiatedOrder), true);
    assert.deepEqual(getAllowedQuickTrackStatuses(refundInitiatedOrder), []);

    const refundedOrder = {
      orderStatus: 'Cancelled' as const,
      status: 'refunded' as const,
      paymentStatus: 'Refunded' as const,
      refundStatus: 'Refunded' as const,
      totalAmount: 75000,
      refund: { status: 'completed' as const, refundId: 'rfnd_mock_101', amount: 75000 }
    };
    assert.equal(getOrderDisplayStatus(refundedOrder), 'Refund Credited');
    assert.equal(getOrderRefundDisplayInfo(refundedOrder).label, 'Refund Credited');
    assert.equal(isOrderShippingLocked(refundedOrder), true);
    assert.deepEqual(getAllowedQuickTrackStatuses(refundedOrder), []);

    // Active order strict next quick-track options
    assert.deepEqual(
      getAllowedQuickTrackStatuses({ orderStatus: 'Pending', status: 'pending' }).map((o) => o.value),
      ['confirmed', 'cancelled']
    );
    assert.deepEqual(
      getAllowedQuickTrackStatuses({ orderStatus: 'Packed', status: 'packed' }).map((o) => o.value),
      ['shipped', 'cancelled']
    );
  });

  it('7. isOutOfStock and getProductStock handle stock === 0, negative stock, and stockQuantity consistently', () => {
    assert.equal(isOutOfStock(makeProduct({ stock: 0, stockQuantity: 0 })), true);
    assert.equal(isOutOfStock(makeProduct({ stock: -1, stockQuantity: -1 })), true);
    assert.equal(isOutOfStock(makeProduct({ stock: 0, stockQuantity: undefined })), true);
    assert.equal(isOutOfStock(makeProduct({ stock: undefined, stockQuantity: 0 })), true);
    assert.equal(isOutOfStock(makeProduct({ stock: 3, stockQuantity: undefined })), false);
    assert.equal(isOutOfStock(makeProduct({ inStock: false, stock: undefined, stockQuantity: 2 })), true);
    assert.equal(isOutOfStock(makeProduct({ isActive: false, stock: 5 })), true);
    assert.equal(getProductStock(makeProduct({ stock: 4, stockQuantity: 2 })), 4);
    assert.equal(getProductStock(makeProduct({ stock: undefined, stockQuantity: 6 })), 6);

    assert.equal(isProductAvailableForCart(makeProduct({ stock: 0, stockQuantity: undefined })), false);
    assert.equal(isProductAvailableForCart(makeProduct({ stock: -2, stockQuantity: undefined })), false);
    assert.equal(isProductAvailableForCart(makeProduct({ inStock: false })), false);
  });

  it('8. syncBagItemsWithCatalog preserves stock === 0 items with fresh live stock for Out of Stock cart/checkout warnings while capping positive stock', () => {
    const bag: CartBagItem[] = [
      { product: makeProduct({ id: 'ring-1', stock: 5, stockQuantity: 5 }), quantity: 4 },
      { product: makeProduct({ id: 'ear-last', title: 'Last Pair Jhumkas', stock: 1, stockQuantity: 1 }), quantity: 1 }
    ];

    const catalogAfterOrder: Product[] = [
      makeProduct({ id: 'ring-1', stock: 2, stockQuantity: 2, inStock: true }),
      makeProduct({ id: 'ear-last', title: 'Last Pair Jhumkas', stock: 0, stockQuantity: 0, inStock: false })
    ];

    const synced = syncBagItemsWithCatalog(bag, catalogAfterOrder, catalogAfterOrder.length);
    assert.equal(synced.changed, true);
    assert.equal(synced.syncedBag.length, 2);
    assert.equal(synced.syncedBag[0].quantity, 2);
    assert.equal(synced.syncedBag[1].product.stock, 0);
    assert.equal(isOutOfStock(synced.syncedBag[1].product), true);
    assert.deepEqual(synced.outOfStockTitles, ['Last Pair Jhumkas']);

    // Once cancelled order restores stock back to 1, re-syncing flips isOutOfStock back to false
    const catalogAfterCancel: Product[] = [
      makeProduct({ id: 'ring-1', stock: 2, stockQuantity: 2, inStock: true }),
      makeProduct({ id: 'ear-last', title: 'Last Pair Jhumkas', stock: 1, stockQuantity: 1, inStock: true })
    ];
    const restoredSync = syncBagItemsWithCatalog(synced.syncedBag, catalogAfterCancel, catalogAfterCancel.length);
    assert.equal(isOutOfStock(restoredSync.syncedBag[1].product), false);
    assert.deepEqual(restoredSync.outOfStockTitles, []);
  });

  it('9. Customer Order UI templates and helpers map snake_case statuses cleanly and hide internal IDs/metadata', () => {
    assert.equal(getTrackingDisplayLabel('out_for_delivery'), 'Out for Delivery');
    assert.equal(getTrackingDisplayLabel('refund_initiated'), 'Refund Initiated');
    assert.equal(getTrackingDisplayLabel('refunded'), 'Refund Credited');
    assert.equal(getTrackingDisplayLabel('Approved'), 'Approved');

    // Internal JST-TRK IDs without a real courier assigned must stay hidden on customer UI
    assert.equal(
      hasRealCourierAssigned({ trackingId: 'JST-TRK-123456', courierName: '' }),
      false
    );
    assert.equal(
      hasRealCourierAssigned({ trackingId: 'JST-TRK-123456', courierName: 'Sequel Logistics' }),
      true
    );

    assert.equal(
      sanitizeCustomerMessage('Refund rfnd_mock_12345 initiated for ₹75000', 'refund_initiated', 75000),
      'Refund initiated for ₹75,000'
    );
    assert.equal(
      sanitizeCustomerMessage('Courier update: OUT_FOR_DELIVERY', 'out_for_delivery'),
      'Out for delivery'
    );
    assert.equal(
      sanitizeCustomerMessage('Razorpay payment verified (pay_mock_999)', 'confirmed'),
      'Payment verified and order confirmed'
    );

    const customerTemplates = [
      '../src/app/pages/order-detail/order-detail.component.html',
      '../src/app/pages/orders/my-orders.component.html',
      '../src/app/pages/order-confirmation/order-confirmation.component.html',
      '../src/app/pages/payment-result/payment-result.component.html',
      '../src/app/components/navbar/navbar.component.html'
    ];

    for (const relPath of customerTemplates) {
      const content = fs.readFileSync(path.resolve(__testsDir, relPath), 'utf8');
      assert.ok(!/refundId|rfnd_mock|actorType|actorName|updatedBy|razorpayPaymentId|razorpayOrderId/i.test(content), `${relPath} must not render internal IDs or actor metadata`);
      assert.ok(!/not yet active|not yet enabled|Simulated OTP/i.test(content), `${relPath} must not contain dev/mock placeholder text`);
    }
  });
});
