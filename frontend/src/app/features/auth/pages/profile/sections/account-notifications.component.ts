import { Component, Input, OnChanges, SimpleChanges, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { NotificationPreferences } from '../../../models/account.model';
import { CustomerAccountService } from '../../../services/customer-account.service';

@Component({
  selector: 'app-account-notifications',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './account-notifications.component.html',
  styleUrls: ['../account-sections.css', './account-notifications.component.css']
})
export class AccountNotificationsComponent implements OnChanges {
  private readonly fb = inject(FormBuilder);
  private readonly accountService = inject(CustomerAccountService);

  @Input() preferences!: NotificationPreferences;

  readonly savedNotice = signal<string | null>(null);

  readonly form = this.fb.nonNullable.group({
    orderUpdates: [true],
    promotionalEmails: [false],
    whatsappNotifications: [false],
    salonInvitations: [false],
    whatsappConsentGiven: [false]
  });

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['preferences'] && this.preferences) {
      this.form.reset({
        orderUpdates: this.preferences.orderUpdates,
        promotionalEmails: this.preferences.promotionalEmails,
        whatsappNotifications: this.preferences.whatsappNotifications,
        salonInvitations: this.preferences.salonInvitations,
        whatsappConsentGiven: this.preferences.whatsappConsentGiven
      });
    }
  }

  onWhatsappConsentChange(): void {
    const consent = this.form.get('whatsappConsentGiven')?.value;
    if (!consent) {
      this.form.patchValue({ whatsappNotifications: false });
    }
  }

  savePreferences(): void {
    const val = this.form.getRawValue();
    this.accountService.updateNotificationPreferences(val);
    this.savedNotice.set('Your communication preferences have been saved for this browser.');
    this.accountService.showToast('Notification preferences updated.', 'success');
  }
}
