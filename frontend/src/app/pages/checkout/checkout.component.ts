import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterModule } from '@angular/router';
import {
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  Validators
} from '@angular/forms';
import { BagItem, JewelleryService } from '../../services/jewellery.service';
import { getProductStock, isOutOfStock as checkIsOutOfStock } from '../../services/cart-storage.utils';
import { Product } from '../../models/jewellery.model';
import { OrderService } from '../../services/order.service';
import { PaymentService } from '../../services/payment.service';
import { AuthService } from '../../core/services/auth.service';
import { CustomerAccountService } from '../../features/auth/services/customer-account.service';
import { CustomerAddress } from '../../features/auth/models/account.model';
import {
  CreateOrderItemPayload,
  PaymentMethod,
  ShippingAddress,
  formatINR
} from '../../models/order.model';

@Component({
  selector: 'app-checkout',
  standalone: true,
  imports: [CommonModule, RouterModule, ReactiveFormsModule],
  templateUrl: './checkout.component.html',
  styleUrl: './checkout.component.css'
})
export class CheckoutComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly jewelleryService = inject(JewelleryService);
  private readonly orderService = inject(OrderService);
  private readonly paymentService = inject(PaymentService);
  private readonly authService = inject(AuthService);
  private readonly accountService = inject(CustomerAccountService);
  private readonly router = inject(Router);

  readonly bagItems = this.jewelleryService.bagItems;
  readonly savedAddresses = this.accountService.addresses;

  readonly selectedPaymentMethod = signal<PaymentMethod>('COD');
  readonly selectedAddressId = signal<string | null>(null);
  readonly isSubmitting = signal<boolean>(false);
  readonly loadingMessage = signal<string>('Placing Your Order...');
  readonly pendingOnlineOrderId = signal<string | null>(null);
  private checkoutIdempotencyKey: string | null = null;
  private checkoutPayloadFingerprint: string | null = null;
  readonly errorMessage = signal<string | null>(null);

  readonly itemCount = computed<number>(() =>
    this.bagItems().reduce((sum, item) => sum + item.quantity, 0)
  );

  readonly subtotalINR = computed<number>(() =>
    this.bagItems().reduce((sum, item) => sum + item.product.priceINR * item.quantity, 0)
  );

  readonly shippingChargeINR = 0;

  readonly totalPayableINR = computed<number>(
    () => this.subtotalINR() + this.shippingChargeINR
  );

  readonly outOfStockTitles = computed<string[]>(() => {
    const titles: string[] = [];
    for (const item of this.bagItems()) {
      const prod = this.getLiveProduct(item);
      if (this.isItemOutOfStock(item) && !titles.includes(prod.title)) {
        titles.push(prod.title);
      }
    }
    return titles;
  });

  readonly hasOutOfStockItems = computed<boolean>(() => this.outOfStockTitles().length > 0);

  readonly hasStockExceededItems = computed<boolean>(() => {
    const requested = new Map<string, { qty: number; stock: number | null }>();
    for (const item of this.bagItems()) {
      const prod = this.getLiveProduct(item);
      const stock = getProductStock(prod);
      const entry = requested.get(prod.id) || { qty: 0, stock };
      entry.qty += item.quantity;
      requested.set(prod.id, entry);
    }
    for (const entry of requested.values()) {
      if (typeof entry.stock === 'number' && entry.stock > 0 && entry.qty > entry.stock) {
        return true;
      }
    }
    return false;
  });

  readonly shippingForm: FormGroup = this.fb.group({
    recipientName: ['', [Validators.required, Validators.maxLength(100)]],
    mobile: ['', [Validators.required, Validators.pattern(/^\d{10}$/)]],
    address: ['', [Validators.required, Validators.maxLength(300)]],
    city: ['', [Validators.required, Validators.maxLength(100)]],
    state: ['', [Validators.required, Validators.maxLength(100)]],
    pincode: ['', [Validators.required, Validators.pattern(/^[A-Za-z0-9\-\s]{4,10}$/)]],
    country: ['India', [Validators.required, Validators.maxLength(100)]]
  });

  ngOnInit(): void {
    this.jewelleryService.refreshProducts();

    const defaultAddr = this.accountService.defaultAddress();
    if (defaultAddr) {
      this.applySavedAddress(defaultAddr);
      return;
    }

    const user = this.authService.currentUser();
    if (user) {
      this.shippingForm.patchValue({
        recipientName: user.name || '',
        mobile: user.mobile || ''
      });
    }
  }

  getLiveProduct(item: BagItem): Product {
    return this.jewelleryService.getProductById(item.product.id) || item.product;
  }

  isItemOutOfStock(item: BagItem): boolean {
    const prod = this.getLiveProduct(item);
    return (
      checkIsOutOfStock(prod) ||
      (!!prod.availability && prod.availability !== 'In Stock') ||
      !!prod.inventorySetupRequired
    );
  }

  isItemStockExceeded(item: BagItem): boolean {
    const prod = this.getLiveProduct(item);
    const stock = getProductStock(prod);
    if (typeof stock !== 'number' || stock <= 0) return false;
    const totalQty = this.bagItems()
      .filter(i => i.product.id === prod.id)
      .reduce((sum, i) => sum + i.quantity, 0);
    return totalQty > stock;
  }

  getLiveStock(item: BagItem): number | null {
    return getProductStock(this.getLiveProduct(item));
  }

  applySavedAddress(addr: CustomerAddress): void {
    this.selectedAddressId.set(addr.id);
    const fullAddress = [addr.houseFlat, addr.streetArea, addr.landmark]
      .filter((part) => typeof part === 'string' && part.trim().length > 0)
      .join(', ');

    this.shippingForm.patchValue({
      recipientName: addr.fullName,
      mobile: addr.mobile,
      address: fullAddress,
      city: addr.city,
      state: addr.state,
      pincode: addr.pinCode,
      country: 'India'
    });
    this.errorMessage.set(null);
  }

  selectPaymentMethod(method: PaymentMethod): void {
    if (this.isSubmitting()) return;
    this.selectedPaymentMethod.set(method);
  }

  formatPrice(amount: number): string {
    return formatINR(amount);
  }

  getLineSubtotal(item: BagItem): number {
    return item.product.priceINR * item.quantity;
  }

  hasFieldError(controlName: string): boolean {
    const control = this.shippingForm.get(controlName);
    return !!control && control.invalid && (control.dirty || control.touched);
  }

  getFieldError(controlName: string): string {
    const control = this.shippingForm.get(controlName);
    if (!control || !control.errors) return '';

    if (control.errors['required']) {
      const labels: Record<string, string> = {
        recipientName: 'Recipient name',
        mobile: 'Mobile number',
        address: 'Street address',
        city: 'City',
        state: 'State',
        pincode: 'Pincode',
        country: 'Country'
      };
      return `${labels[controlName] || 'This field'} is required.`;
    }
    if (control.errors['pattern']) {
      if (controlName === 'mobile') {
        return 'Enter a valid 10-digit mobile number.';
      }
      if (controlName === 'pincode') {
        return 'Enter a valid postal / PIN code (4–10 characters).';
      }
    }
    if (control.errors['maxlength']) {
      return 'Value exceeds maximum allowed length.';
    }
    return 'Invalid value.';
  }

  placeOrder(): void {
    if (this.isSubmitting()) {
      return;
    }

    if (this.bagItems().length === 0) {
      this.errorMessage.set('Your shopping bag is empty. Add a creation before placing an order.');
      return;
    }

    const totalRequestedByProduct = new Map<string, { title: string; qty: number; stock: number | null }>();

    for (const item of this.bagItems()) {
      const freshProduct = this.getLiveProduct(item);
      const liveStock = getProductStock(freshProduct);
      if (freshProduct.isActive === false) {
        this.errorMessage.set(
          `"${freshProduct.title}" is no longer available and cannot be ordered.`
        );
        return;
      }
      if (freshProduct.availability && freshProduct.availability !== 'In Stock') {
        this.errorMessage.set(
          `"${freshProduct.title}" is ${freshProduct.availability} and cannot be ordered online.`
        );
        return;
      }
      if (freshProduct.inventorySetupRequired) {
        this.errorMessage.set(
          `Inventory setup is required for "${freshProduct.title}" before it can be ordered.`
        );
        return;
      }
      if (checkIsOutOfStock(freshProduct)) {
        this.errorMessage.set(
          `"${freshProduct.title}" is currently out of stock. Please remove it from your bag to proceed.`
        );
        return;
      }
      if (typeof liveStock === 'number' && item.quantity > liveStock) {
        this.errorMessage.set(
          `Only ${liveStock} unit(s) of "${freshProduct.title}" are currently available.`
        );
        return;
      }

      const skuEntry = totalRequestedByProduct.get(freshProduct.id) || {
        title: freshProduct.title,
        qty: 0,
        stock: liveStock
      };
      skuEntry.qty += item.quantity;
      totalRequestedByProduct.set(freshProduct.id, skuEntry);

      if (
        Array.isArray(item.product.availableSizes) &&
        item.product.availableSizes.length > 1 &&
        !item.selectedSize
      ) {
        this.errorMessage.set(
          `Please select a size for "${item.product.title}" on the product page before ordering.`
        );
        return;
      }
    }

    for (const entry of totalRequestedByProduct.values()) {
      if (typeof entry.stock === 'number' && entry.qty > entry.stock) {
        this.errorMessage.set(
          `Only ${entry.stock} unit(s) of "${entry.title}" are available in total (you have ${entry.qty} across sizes).`
        );
        return;
      }
    }

    if (this.shippingForm.invalid) {
      this.shippingForm.markAllAsTouched();
      this.errorMessage.set('Please complete all required shipping address fields accurately.');
      return;
    }

    const aggregatedItems = this.buildOrderItemsPayload();
    if (aggregatedItems.length > 20) {
      this.errorMessage.set('A maximum of 20 distinct creations is allowed per order.');
      return;
    }

    const overQuantityItem = aggregatedItems.find((i) => i.quantity > 20 || i.quantity < 1);
    if (overQuantityItem) {
      this.errorMessage.set('Quantity per creation must be between 1 and 20.');
      return;
    }

    const raw = this.shippingForm.value;
    const payload = {
      items: aggregatedItems,
      shippingAddress: {
        recipientName: String(raw.recipientName).trim(),
        mobile: String(raw.mobile).trim(),
        address: String(raw.address).trim(),
        city: String(raw.city).trim(),
        state: String(raw.state).trim(),
        pincode: String(raw.pincode).trim(),
        country: String(raw.country).trim()
      },
      paymentMethod: this.selectedPaymentMethod()
    };

    this.errorMessage.set(null);
    this.isSubmitting.set(true);

    const idempotencyKey = this.resolveCheckoutIdempotencyKey(payload);

    if (this.selectedPaymentMethod() === 'Online') {
      this.startRazorpayCheckout(payload, idempotencyKey);
      return;
    }

    this.loadingMessage.set('Placing Your Order...');

    this.orderService.createOrder(payload, idempotencyKey).subscribe({
      next: (res) => {
        if (res.success && res.order) {
          // Clear purchased items ONLY after successful backend COD order creation
          this.isSubmitting.set(false);
          this.jewelleryService.clearPurchasedItems(res.order._id, res.order.items);
          this.jewelleryService.loadProducts();
          this.router.navigate(['/order-confirmation', res.order._id], {
            state: { order: res.order }
          });
        } else {
          this.isSubmitting.set(false);
          this.errorMessage.set(res.message || 'Unable to place your order. Please try again.');
        }
      },
      error: (err) => {
        this.isSubmitting.set(false);
        this.errorMessage.set(
          this.formatBackendStockOrOrderError(
            err,
            'Unable to place your order. Please review your details and try again.'
          )
        );
        if (err?.status === 400 || err?.status === 409) {
          this.jewelleryService.loadProducts();
        }
      }
    });
  }

  private startRazorpayCheckout(
    payload: {
      items: CreateOrderItemPayload[];
      shippingAddress: ShippingAddress;
      paymentMethod: PaymentMethod;
    },
    idempotencyKey: string
  ): void {
    const existingOrderId = this.pendingOnlineOrderId();
    this.loadingMessage.set('Creating Razorpay Payment Order...');

    const createRequest = existingOrderId
      ? { orderId: existingOrderId }
      : { items: payload.items, shippingAddress: payload.shippingAddress };

    this.paymentService
      .createRazorpayOrder(createRequest, existingOrderId ? undefined : idempotencyKey)
      .subscribe({
        next: (payRes) => {
          if (!payRes.success || !payRes.razorpayOrderId || !payRes.keyId) {
            this.isSubmitting.set(false);
            this.errorMessage.set(
              payRes.message || 'Unable to create Razorpay payment order. Please try again.'
            );
            return;
          }

          this.pendingOnlineOrderId.set(payRes.orderId);

          if (payRes.mockMode === true) {
            this.verifyAndCompletePayment(
              payRes.orderId,
              this.paymentService.createMockPaymentPayload(payRes.razorpayOrderId)
            );
            return;
          }

          this.loadingMessage.set('Opening Razorpay Secure Checkout...');

          const user = this.authService.currentUser();
          this.paymentService
            .openRazorpayCheckout(
              {
                key: payRes.keyId,
                amount: payRes.amount,
                currency: payRes.currency || 'INR',
                name: 'Maison LuxeAura',
                description: payRes.orderNumber
                  ? `Order #${payRes.orderNumber}`
                  : 'LuxeAura Acquisition',
                order_id: payRes.razorpayOrderId,
                prefill: {
                  name: user?.name || payload.shippingAddress.recipientName,
                  email: user?.email || '',
                  contact: payload.shippingAddress.mobile || user?.mobile || ''
                },
                theme: {
                  color: '#1A1715'
                },
                handler: (rzpResponse) => {
                  this.verifyAndCompletePayment(payRes.orderId, rzpResponse);
                },
                modal: {
                  ondismiss: () => {
                    this.isSubmitting.set(false);
                    this.errorMessage.set(
                      'Payment window was closed before completion. You can click Pay Now to retry.'
                    );
                  }
                }
              },
              (failureEvent) => {
                const desc =
                  failureEvent?.error?.description ||
                  failureEvent?.error?.reason ||
                  'Your Razorpay payment could not be completed. Please try again.';
                this.paymentService
                  .reportRazorpayFailure({
                    orderId: payRes.orderId,
                    razorpay_order_id:
                      failureEvent?.error?.metadata?.order_id || payRes.razorpayOrderId,
                    razorpay_payment_id: failureEvent?.error?.metadata?.payment_id || '',
                    code: failureEvent?.error?.code || 'payment_failed',
                    reason: failureEvent?.error?.reason || '',
                    description: desc
                  })
                  .subscribe({
                    next: () => this.jewelleryService.loadProducts(),
                    error: () => this.jewelleryService.loadProducts()
                  });
                this.isSubmitting.set(false);
                this.errorMessage.set(desc);
              }
            )
            .catch((sdkErr) => {
              this.isSubmitting.set(false);
              this.errorMessage.set(
                this.paymentService.extractErrorMessage(
                  sdkErr,
                  'Unable to open Razorpay Checkout. Please try again.'
                )
              );
            });
        },
        error: (err) => {
          this.isSubmitting.set(false);
          this.errorMessage.set(
            this.formatBackendStockOrOrderError(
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

  private verifyAndCompletePayment(
    orderId: string,
    rzpResponse: {
      razorpay_order_id: string;
      razorpay_payment_id: string;
      razorpay_signature: string;
    }
  ): void {
    this.isSubmitting.set(true);
    this.loadingMessage.set('Verifying Payment with Maison LuxeAura...');
    this.errorMessage.set(null);

    this.paymentService
      .verifyRazorpayPayment({
        orderId,
        razorpay_order_id: rzpResponse.razorpay_order_id,
        razorpay_payment_id: rzpResponse.razorpay_payment_id,
        razorpay_signature: rzpResponse.razorpay_signature
      })
      .subscribe({
        next: (verifyRes) => {
          this.isSubmitting.set(false);
          if (verifyRes.success && verifyRes.order) {
            this.jewelleryService.clearPurchasedItems(verifyRes.order._id, verifyRes.order.items);
            this.jewelleryService.loadProducts();
            if (verifyRes.latePayment) {
              this.router.navigate(['/payment/failure'], {
                queryParams: { orderId: verifyRes.order._id, reason: 'late_payment_cancelled' }
              });
              return;
            }
            this.router.navigate(['/order-confirmation', verifyRes.order._id], {
              state: { order: verifyRes.order }
            });
          } else {
            this.errorMessage.set(
              verifyRes.message || 'Unable to verify payment. Please check My Orders.'
            );
          }
        },
        error: (err) => {
          this.isSubmitting.set(false);
          this.errorMessage.set(
            this.formatBackendStockOrOrderError(
              err,
              'Payment signature verification failed. Please contact support if amount was debited.'
            )
          );
          if (err?.status === 400 || err?.status === 409) {
            this.jewelleryService.loadProducts();
          }
        }
      });
  }

  private buildOrderItemsPayload(): CreateOrderItemPayload[] {
    const grouped = new Map<string, CreateOrderItemPayload>();

    for (const item of this.bagItems()) {
      const productId = String(item.product.id).trim();
      const selectedSize = item.selectedSize?.trim() || undefined;
      const key = `${productId}::${selectedSize || ''}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.quantity += item.quantity;
      } else {
        grouped.set(key, {
          productId,
          quantity: item.quantity,
          ...(selectedSize ? { selectedSize } : {})
        });
      }
    }

    return Array.from(grouped.values());
  }

  private formatBackendStockOrOrderError(err: unknown, fallback: string): string {
    const httpErr = err as { error?: { message?: string; outOfStockItems?: Array<{ message?: string; productName?: string }> } } | null;
    const stockItems = httpErr?.error?.outOfStockItems;
    if (Array.isArray(stockItems) && stockItems.length > 0) {
      const itemLines = stockItems
        .map((item) => item?.message || item?.productName)
        .filter((msg): msg is string => typeof msg === 'string' && msg.trim().length > 0);
      if (itemLines.length > 0) {
        return `Stock / Availability issue: ${itemLines.join('; ')}.`;
      }
    }
    return this.orderService.extractErrorMessage(err, fallback);
  }

  private resolveCheckoutIdempotencyKey(payload: unknown): string {
    const fingerprint = JSON.stringify(payload);
    if (!this.checkoutIdempotencyKey || this.checkoutPayloadFingerprint !== fingerprint) {
      this.checkoutPayloadFingerprint = fingerprint;
      this.pendingOnlineOrderId.set(null);
      this.checkoutIdempotencyKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `la_idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }
    return this.checkoutIdempotencyKey;
  }
}
