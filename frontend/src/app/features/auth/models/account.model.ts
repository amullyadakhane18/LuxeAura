export type AccountSection =
  | 'overview'
  | 'profile'
  | 'addresses'
  | 'orders'
  | 'wishlist'
  | 'collection'
  | 'payments'
  | 'notifications'
  | 'security'
  | 'support';

export interface NotificationPreferences {
  orderUpdates: boolean;
  promotionalEmails: boolean;
  whatsappNotifications: boolean;
  salonInvitations: boolean;
  whatsappConsentGiven: boolean;
}

export type AddressType = 'Home' | 'Work' | 'Other';

export interface CustomerAddress {
  id: string;
  fullName: string;
  mobile: string;
  houseFlat: string;
  streetArea: string;
  landmark?: string;
  city: string;
  state: string;
  pinCode: string;
  addressType: AddressType;
  isDefault: boolean;
  createdAt: string;
}

export type OrderStatus =
  | 'Pending'
  | 'Confirmed'
  | 'Processing'
  | 'Packed'
  | 'Shipped'
  | 'Out for Delivery'
  | 'Delivered'
  | 'Cancelled'
  | 'Returned';

export interface CustomerOrderItem {
  productId: string;
  title: string;
  image: string;
  priceINR: number;
  quantity: number;
  category?: string;
  material?: string;
  certificateNumber?: string;
  warrantyInfo?: string;
}

export interface CustomerOrder {
  id: string;
  orderNumber: string;
  createdAt: string;
  items: CustomerOrderItem[];
  totalAmountINR: number;
  paymentStatus: 'Paid' | 'Pending' | 'Refunded';
  refundStatus?: 'None' | 'Requested' | 'Processing' | 'Completed';
  paymentMethod?: string;
  transactionId?: string;
  orderStatus: OrderStatus;
  trackingNumber?: string;
  courierName?: string;
  estimatedDelivery?: string;
  shippingAddress?: string;
}

export interface AccountActivityItem {
  id: string;
  title: string;
  detail: string;
  timestamp: string;
  section: AccountSection;
}

export interface ToastMessage {
  id: string;
  message: string;
  type: 'success' | 'error' | 'info';
}
