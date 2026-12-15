import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { AuthService } from '../../../core/services/auth.service';
import {
  AccountActivityItem,
  AccountSection,
  AddressType,
  CustomerAddress,
  CustomerOrder,
  NotificationPreferences,
  ToastMessage
} from '../models/account.model';

const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  orderUpdates: true,
  promotionalEmails: false,
  whatsappNotifications: false,
  salonInvitations: false,
  whatsappConsentGiven: false
};

export interface AddressInput {
  fullName: string;
  mobile: string;
  houseFlat: string;
  streetArea: string;
  landmark?: string;
  city: string;
  state: string;
  pinCode: string;
  addressType: AddressType;
  isDefault?: boolean;
}

@Injectable({
  providedIn: 'root'
})
export class CustomerAccountService {
  private readonly authService = inject(AuthService);
  private readonly ADDRESS_STORAGE_PREFIX = 'luxeaura_customer_addresses_';
  private readonly NOTIF_STORAGE_PREFIX = 'luxeaura_customer_notifications_';
  private readonly ACTIVITY_STORAGE_PREFIX = 'luxeaura_customer_activity_';

  readonly addresses = signal<CustomerAddress[]>([]);
  readonly orders = signal<CustomerOrder[]>([]);
  readonly notificationPreferences = signal<NotificationPreferences>({ ...DEFAULT_NOTIFICATION_PREFS });
  readonly activities = signal<AccountActivityItem[]>([]);
  readonly toasts = signal<ToastMessage[]>([]);

  readonly defaultAddress = computed<CustomerAddress | null>(() => {
    const list = this.addresses();
    return list.find((a) => a.isDefault) || list[0] || null;
  });

  readonly addressCount = computed<number>(() => this.addresses().length);
  readonly orderCount = computed<number>(() => this.orders().length);

  private toastTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor() {
    effect(() => {
      const user = this.authService.currentUser();
      if (user) {
        const key = this.getUserKey(user);
        this.addresses.set(this.loadAddressesForUser(key));
        this.notificationPreferences.set(this.loadNotificationsForUser(key));
        this.activities.set(this.loadActivitiesForUser(key));
      } else {
        this.addresses.set([]);
        this.orders.set([]);
        this.notificationPreferences.set({ ...DEFAULT_NOTIFICATION_PREFS });
        this.activities.set([]);
      }
    });
  }

  addAddress(input: AddressInput): CustomerAddress {
    const current = this.addresses();
    const shouldBeDefault = current.length === 0 || !!input.isDefault;

    const newAddress: CustomerAddress = {
      id: this.generateId(),
      fullName: input.fullName.trim(),
      mobile: input.mobile.trim(),
      houseFlat: input.houseFlat.trim(),
      streetArea: input.streetArea.trim(),
      landmark: input.landmark?.trim() || undefined,
      city: input.city.trim(),
      state: input.state.trim(),
      pinCode: input.pinCode.trim(),
      addressType: input.addressType,
      isDefault: shouldBeDefault,
      createdAt: new Date().toISOString()
    };

    const updated = shouldBeDefault
      ? [newAddress, ...current.map((a) => ({ ...a, isDefault: false }))]
      : [...current, newAddress];

    this.saveAddresses(updated);
    this.recordActivity(
      'Address Added',
      `${newAddress.addressType} · ${newAddress.city}, ${newAddress.state}`,
      'addresses'
    );
    return newAddress;
  }

  updateAddress(id: string, input: AddressInput): CustomerAddress | null {
    const current = this.addresses();
    const existing = current.find((a) => a.id === id);
    if (!existing) return null;

    const makeDefault = !!input.isDefault || existing.isDefault;
    const updatedItem: CustomerAddress = {
      ...existing,
      fullName: input.fullName.trim(),
      mobile: input.mobile.trim(),
      houseFlat: input.houseFlat.trim(),
      streetArea: input.streetArea.trim(),
      landmark: input.landmark?.trim() || undefined,
      city: input.city.trim(),
      state: input.state.trim(),
      pinCode: input.pinCode.trim(),
      addressType: input.addressType,
      isDefault: makeDefault
    };

    const updated = current.map((a) => {
      if (a.id === id) return updatedItem;
      return makeDefault ? { ...a, isDefault: false } : a;
    });

    this.saveAddresses(updated);
    this.recordActivity(
      'Address Updated',
      `${updatedItem.addressType} · ${updatedItem.city}`,
      'addresses'
    );
    return updatedItem;
  }

  deleteAddress(id: string): void {
    const current = this.addresses();
    const removed = current.find((a) => a.id === id);
    const filtered = current.filter((a) => a.id !== id);
    if (filtered.length > 0 && !filtered.some((a) => a.isDefault)) {
      filtered[0] = { ...filtered[0], isDefault: true };
    }
    this.saveAddresses(filtered);
    if (removed) {
      this.recordActivity('Address Removed', `${removed.addressType} · ${removed.city}`, 'addresses');
    }
  }

  setDefaultAddress(id: string): void {
    const current = this.addresses();
    if (!current.some((a) => a.id === id)) return;
    const updated = current.map((a) => ({
      ...a,
      isDefault: a.id === id
    }));
    this.saveAddresses(updated);
  }

  showToast(message: string, type: 'success' | 'error' | 'info' = 'info'): void {
    const id = this.generateId();
    const next: ToastMessage = { id, message, type };
    this.toasts.update((list) => [...list.slice(-3), next]);

    const timer = setTimeout(() => {
      this.dismissToast(id);
    }, 4500);
    this.toastTimers.set(id, timer);
  }

  dismissToast(id: string): void {
    const timer = this.toastTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      this.toastTimers.delete(id);
    }
    this.toasts.update((list) => list.filter((t) => t.id !== id));
  }

  updateNotificationPreferences(prefs: NotificationPreferences): void {
    const normalized: NotificationPreferences = {
      orderUpdates: !!prefs.orderUpdates,
      promotionalEmails: !!prefs.promotionalEmails,
      whatsappNotifications: !!prefs.whatsappNotifications && !!prefs.whatsappConsentGiven,
      salonInvitations: !!prefs.salonInvitations,
      whatsappConsentGiven: !!prefs.whatsappConsentGiven
    };
    this.notificationPreferences.set(normalized);
    this.recordActivity(
      'Preferences Saved',
      'Updated communication & concierge notification settings',
      'notifications'
    );
    const user = this.authService.currentUser();
    if (!user) return;
    try {
      localStorage.setItem(
        `${this.NOTIF_STORAGE_PREFIX}${this.getUserKey(user)}`,
        JSON.stringify(normalized)
      );
    } catch {
      // Ignore storage quota or private mode errors
    }
  }

  recordActivity(title: string, detail: string, section: AccountSection): void {
    const user = this.authService.currentUser();
    if (!user) return;
    const entry: AccountActivityItem = {
      id: this.generateId(),
      title,
      detail,
      timestamp: new Date().toISOString(),
      section
    };
    const next = [entry, ...this.activities()].slice(0, 12);
    this.activities.set(next);
    try {
      localStorage.setItem(
        `${this.ACTIVITY_STORAGE_PREFIX}${this.getUserKey(user)}`,
        JSON.stringify(next)
      );
    } catch {
      // Ignore storage quota or private mode errors
    }
  }

  private loadActivitiesForUser(userKey: string): AccountActivityItem[] {
    try {
      const raw = localStorage.getItem(`${this.ACTIVITY_STORAGE_PREFIX}${userKey}`);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as AccountActivityItem[]) : [];
    } catch {
      return [];
    }
  }

  private loadNotificationsForUser(userKey: string): NotificationPreferences {
    try {
      const raw = localStorage.getItem(`${this.NOTIF_STORAGE_PREFIX}${userKey}`);
      if (!raw) return { ...DEFAULT_NOTIFICATION_PREFS };
      const parsed = JSON.parse(raw) as Partial<NotificationPreferences>;
      return {
        ...DEFAULT_NOTIFICATION_PREFS,
        ...parsed
      };
    } catch {
      return { ...DEFAULT_NOTIFICATION_PREFS };
    }
  }

  private saveAddresses(list: CustomerAddress[]): void {
    this.addresses.set(list);
    const user = this.authService.currentUser();
    if (!user) return;
    try {
      localStorage.setItem(
        `${this.ADDRESS_STORAGE_PREFIX}${this.getUserKey(user)}`,
        JSON.stringify(list)
      );
    } catch {
      // Ignore storage quota or private mode errors
    }
  }

  private loadAddressesForUser(userKey: string): CustomerAddress[] {
    try {
      const raw = localStorage.getItem(`${this.ADDRESS_STORAGE_PREFIX}${userKey}`);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as CustomerAddress[]) : [];
    } catch {
      return [];
    }
  }

  private getUserKey(user: { id?: string; _id?: string; email: string }): string {
    return (user.id || user._id || user.email).toLowerCase();
  }

  private generateId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `la_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }
}
